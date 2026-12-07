import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { IANAZone } from "luxon";
import { createFakeFirestore, type FakeFirestore } from "./helpers/fakeFirestore";

/**
 * The free daily horoscope is generated, cached and dated for the reader's local
 * calendar day, not the UTC day (BUG-004). The client sends its IANA time zone;
 * the server takes the instant from its own clock.
 */

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeFirestore,
  runTask: null as unknown as Mock,
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => h.fake.db,
  FieldValue: { serverTimestamp: () => ({ __ts: Date.now() }) },
}));

vi.mock("../services/chartResolver", () => ({
  resolveOwnedChart: async () => ({
    profile: { id: "p1" },
    chart: {
      meta: { houseSystem: "koch", zodiac: "tropical", timeUsed: "12:00", timezoneUsed: "UTC" },
      points: [{ body: "Sun", lon: 15, sign: "Aries", degreeInSign: 15, house: 1 }],
      houses: { system: "koch", cusps: [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330], asc: 0, mc: 270 },
      aspects: [],
    },
  }),
}));

vi.mock("../services/ai/run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/ai/run")>()),
  runTask: (...a: unknown[]) => h.runTask(...a),
}));

import { getForecast } from "../api/getForecast";
import { localDateIso } from "../services/directServices";
import { clearTaskSettingsCache } from "../services/ai/settings";

type Callable = { run: (req: unknown) => Promise<{ text: string; date: string; model: string }> };
const callForecast = (data: Record<string, unknown>) =>
  (getForecast as unknown as Callable).run({ auth: { uid: "u1" }, data: { profileId: "p1", ownerDeviceId: "dev1", language: "en", ...data } });

/** The "today" the forecast prompt was generated for, from the n-th runTask call. */
const promptToday = (n: number): string | undefined => {
  const prompt = h.runTask.mock.calls[n]?.[1] as { userPrompt: string } | undefined;
  return /Today is (\d{4}-\d{2}-\d{2})/.exec(prompt?.userPrompt ?? "")?.[1];
};

describe("localDateIso: the reader's calendar day from the server clock and the reader's zone", () => {
  it("is the previous calendar day west of UTC after UTC midnight", () => {
    // 2026-12-08T02:00Z is Monday 7 December, 20:00 in Chicago.
    expect(localDateIso(new Date("2026-12-08T02:00:00Z"), "America/Chicago")).toBe("2026-12-07");
  });

  it("is already the next calendar day east of UTC before UTC midnight", () => {
    // 2026-12-07T20:00Z is Tuesday 8 December, 09:00 in Auckland (NZDT, UTC+13).
    expect(localDateIso(new Date("2026-12-07T20:00:00Z"), "Pacific/Auckland")).toBe("2026-12-08");
  });

  it("rolls over exactly at local midnight", () => {
    expect(localDateIso(new Date("2026-12-08T05:59:59.999Z"), "America/Chicago")).toBe("2026-12-07");
    expect(localDateIso(new Date("2026-12-08T06:00:00.000Z"), "America/Chicago")).toBe("2026-12-08");
    expect(localDateIso(new Date("2026-12-07T10:59:59.999Z"), "Pacific/Auckland")).toBe("2026-12-07");
    expect(localDateIso(new Date("2026-12-07T11:00:00.000Z"), "Pacific/Auckland")).toBe("2026-12-08");
  });

  it("falls back to the UTC date for a missing, malformed or unknown zone", () => {
    const now = new Date("2026-12-08T02:00:00Z");
    for (const zone of [undefined, null, 42, {}, "", "Mars/Olympus", "local", "system", "America/Chicago; drop"]) {
      expect(localDateIso(now, zone)).toBe("2026-12-08");
    }
  });

  it("never yields a day that is not current somewhere on Earth, whatever offset the zone claims", () => {
    // Real UTC offsets span UTC-12..UTC+14; at 02:00Z that allows 7 and 8 December only.
    const now = new Date("2026-12-08T02:00:00Z");
    expect(localDateIso(now, "+23:59")).toBe("2026-12-08");
    expect(localDateIso(now, "-23:59")).toBe("2026-12-08");
    expect(localDateIso(now, "Etc/GMT+12")).toBe("2026-12-07");
    expect(localDateIso(now, "Etc/GMT-14")).toBe("2026-12-08");
  });

  it("reads a zone in any spelling as its canonical IANA name, the only name luxon's never-evicted caches see", () => {
    const create = vi.spyOn(IANAZone, "create");
    try {
      const now = new Date("2026-12-08T02:00:00Z");
      for (const zone of ["America/Chicago", "america/chicago", "AMERICA/CHICAGO", "aMeRiCa/cHiCaGo", "US/Central"]) {
        expect(localDateIso(now, zone)).toBe("2026-12-07");
      }
      expect(new Set(create.mock.calls.map(([name]) => name))).toEqual(new Set(["America/Chicago"]));
    } finally {
      create.mockRestore();
    }
  });

  it("refuses offset ids, which are not IANA zone names, in every spelling", () => {
    // 2026-12-08T02:00Z is 7 December, 21:00 at UTC-05:00.
    const now = new Date("2026-12-08T02:00:00Z");
    for (const zone of ["-05:00", "-0500", "-05", "+05:30"]) {
      expect(localDateIso(now, zone)).toBe("2026-12-08");
    }
  });
});

describe("getForecast uses the reader's local day for the prompt, the cache key and the returned date", () => {
  beforeEach(() => {
    h.fake = createFakeFirestore();
    clearTaskSettingsCache();
    h.runTask = vi.fn().mockImplementation(async () => ({
      text: `Forecast #${h.runTask.mock.calls.length}`,
      model: "claude-sonnet-4-6",
      provider: "anthropic",
      usage: { inputTokens: 1, outputTokens: 1, webSearches: 0 },
      costUsd: 0,
    }));
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("Chicago at 2026-12-08T02:00Z gets the forecast for 7 December", async () => {
    vi.setSystemTime(new Date("2026-12-08T02:00:00Z"));
    const res = await callForecast({ timeZone: "America/Chicago" });

    expect(res.date).toBe("2026-12-07");
    expect(promptToday(0)).toBe("2026-12-07");
    const docs = [...h.fake.all("forecastCache").values()];
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ profileId: "p1", date: "2026-12-07" });
  });

  it("Auckland at 2026-12-07T20:00Z gets the forecast for 8 December", async () => {
    vi.setSystemTime(new Date("2026-12-07T20:00:00Z"));
    const res = await callForecast({ timeZone: "Pacific/Auckland" });

    expect(res.date).toBe("2026-12-08");
    expect(promptToday(0)).toBe("2026-12-08");
    expect([...h.fake.all("forecastCache").values()][0]).toMatchObject({ date: "2026-12-08" });
  });

  it("a new local day after local midnight is a new forecast, not the cached previous day", async () => {
    vi.setSystemTime(new Date("2026-12-08T05:59:59Z")); // 23:59:59 on 7 December in Chicago
    const before = await callForecast({ timeZone: "America/Chicago" });
    const again = await callForecast({ timeZone: "America/Chicago" });
    vi.setSystemTime(new Date("2026-12-08T06:00:00Z")); // 00:00 on 8 December in Chicago
    const after = await callForecast({ timeZone: "America/Chicago" });

    expect(before).toMatchObject({ date: "2026-12-07", text: "Forecast #1" });
    expect(again).toMatchObject({ date: "2026-12-07", text: "Forecast #1" });
    expect(after).toMatchObject({ date: "2026-12-08", text: "Forecast #2" });
    expect(h.runTask).toHaveBeenCalledTimes(2);
    expect(promptToday(1)).toBe("2026-12-08");
  });

  it("readers of the same profile on the same local day share one cached forecast", async () => {
    vi.setSystemTime(new Date("2026-12-08T02:00:00Z"));
    const chicago = await callForecast({ timeZone: "America/Chicago" }); // 7 December, 20:00
    vi.setSystemTime(new Date("2026-12-08T04:30:00Z"));
    const denver = await callForecast({ timeZone: "America/Denver" }); // 7 December, 21:30

    expect(denver).toMatchObject({ date: "2026-12-07", text: chicago.text });
    expect(h.runTask).toHaveBeenCalledTimes(1);
  });

  it("an older client that sends no zone (or an invalid one) keeps getting the UTC day", async () => {
    vi.setSystemTime(new Date("2026-12-08T02:00:00Z"));
    expect((await callForecast({})).date).toBe("2026-12-08");
    expect((await callForecast({ timeZone: "Not/AZone" })).date).toBe("2026-12-08");
    expect((await callForecast({ timeZone: 5 })).date).toBe("2026-12-08");
    expect(h.runTask).toHaveBeenCalledTimes(1);
    expect(promptToday(0)).toBe("2026-12-08");
  });
});
