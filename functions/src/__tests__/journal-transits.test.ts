import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateTime } from "luxon";
import { createFakeFirestore, type FakeFirestore } from "./helpers/fakeFirestore";

const h = vi.hoisted(() => ({ fake: null as unknown as FakeFirestore, failChart: false }));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => h.fake.db,
  FieldValue: { serverTimestamp: () => "TS" },
}));

vi.mock("../services/chartResolver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/chartResolver")>();
  return {
    ...actual,
    resolveOwnedChart: async (params: Parameters<typeof actual.resolveOwnedChart>[0]) => {
      if (h.failChart) throw new Error("ephemeris unavailable");
      return actual.resolveOwnedChart(params);
    },
  };
});

import { computeNatalChart } from "../astro/chart";
import { computeJournalTransits, natalTargetsFromChart } from "../services/journalTransits";
import { getJournalTransits } from "../api/journalTransits";
import type { TransitOccurrence } from "../types/journal";
import type { ChartResult } from "../types";

type Callable = { run: (req: unknown) => Promise<any> };
const run = (data: Record<string, unknown>, uid: string | null) =>
  (getJournalTransits as unknown as Callable).run({ data, auth: uid ? { uid } : undefined });

const birth = {
  birthDate: "1990-06-15",
  birthTime: "14:30",
  timeUnknown: false,
  lat: 51.5074,
  lng: -0.1278,
  timezone: "Europe/London",
  birthPlace: "London, United Kingdom",
};
const profile = (over: Record<string, unknown>) => ({ ...birth, name: "A", createdAt: "x", updatedAt: "x", ...over });

const natalChart = (timeUnknown = false): ChartResult =>
  computeNatalChart({ ...birth, birthTime: timeUnknown ? null : birth.birthTime, timeUnknown, houseSystem: "koch" });

const luxonParts = (utc: string, zone: string) => {
  const dt = DateTime.fromISO(utc, { zone: "utc" }).setZone(zone);
  return { date: dt.toFormat("yyyy-MM-dd"), time: dt.toFormat("HH:mm") };
};
const shiftDate = (date: string, days: number) => DateTime.fromISO(date, { zone: "utc" }).plus({ days }).toFormat("yyyy-MM-dd");
const angleTargets = (list: TransitOccurrence[]) => list.filter((o) => o.target === "ASC" || o.target === "MC");

beforeEach(() => {
  h.fake = createFakeFirestore();
  h.failChart = false;
  h.fake.seed("profiles", "p1", profile({ ownerUid: "u1", ownerDeviceId: "d1" }));
  h.fake.seed("profiles", "p2", profile({ ownerDeviceId: "d2", name: "Unclaimed" }));
  h.fake.seed("profiles", "p3", profile({ ownerUid: "u2", ownerDeviceId: "d3", name: "Other" }));
  h.fake.seed("profiles", "p4", profile({ ownerUid: "u1", ownerDeviceId: "d1", birthTime: null, timeUnknown: true }));
});

describe("natalTargetsFromChart (DEC-015)", () => {
  it("gives Sun..Pluto, then ASC and MC only when the birth time is known", () => {
    const chart = natalChart();
    const known = natalTargetsFromChart(chart, true);
    expect(known.map((t) => t.id)).toEqual([
      "Sun", "Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune", "Pluto", "ASC", "MC",
    ]);
    expect(known[10].lon).toBe(chart.angles!.asc);
    expect(known[11].lon).toBe(chart.angles!.mc);
    expect(natalTargetsFromChart(chart, false).map((t) => t.id)).not.toContain("ASC");
    expect(natalTargetsFromChart(natalChart(true), true)).toHaveLength(10);
  });

  it("reads charts cached before calcVersion 2 from their points", () => {
    const chart = natalChart();
    const legacy: ChartResult = { meta: chart.meta, points: chart.points, houses: chart.houses, aspects: chart.aspects };
    expect(natalTargetsFromChart(legacy, true)).toEqual(natalTargetsFromChart(chart, false));
  });
});

describe("computeJournalTransits (DEC-014)", () => {
  const targets = natalTargetsFromChart(natalChart(), true);

  it("dates a pass near midnight by the given zone, so Tokyo and Los Angeles give it different dates", () => {
    const utcMonth = computeJournalTransits({ targets, timeZone: "UTC", start: "2026-03-01", end: "2026-03-31" });
    const nearMidnight = utcMonth.find((o) => {
      const dt = DateTime.fromISO(o.utc, { zone: "utc" }).setZone("Asia/Tokyo");
      const minutes = dt.hour * 60 + dt.minute;
      return (minutes < 30 || minutes >= 23 * 60 + 30) && o.date > "2026-03-03" && o.date < "2026-03-28";
    });
    expect(nearMidnight).toBeDefined();
    const pass = nearMidnight!;
    const inTokyo = luxonParts(pass.utc, "Asia/Tokyo");
    const inLa = luxonParts(pass.utc, "America/Los_Angeles");
    expect(inTokyo.date).not.toBe(inLa.date);

    const start = shiftDate(inTokyo.date, -2);
    const end = shiftDate(inTokyo.date, 2);
    for (const [zone, expected] of [["Asia/Tokyo", inTokyo], ["America/Los_Angeles", inLa]] as const) {
      const list = computeJournalTransits({ targets, timeZone: zone, start, end });
      const same = list.find((o) => o.id === pass.id);
      expect(same, zone).toBeDefined();
      expect({ date: same!.date, time: same!.time }).toEqual(expected);
      for (const o of list) {
        expect(luxonParts(o.utc, zone)).toEqual({ date: o.date, time: o.time });
        expect(o.date >= start && o.date <= end).toBe(true);
        expect(o.id).toBe(`${o.body}-${o.aspect}-${o.target}-${o.utc.slice(0, 16)}`);
      }
      expect(list.map((o) => o.utc)).toEqual([...list.map((o) => o.utc)].sort());
      // Every pass of the UTC month whose date in this zone is inside the window is listed.
      const expectedIds = utcMonth.filter((o) => {
        const d = luxonParts(o.utc, zone).date;
        return d >= start && d <= end;
      });
      expect(list.map((o) => o.id)).toEqual(expectedIds.map((o) => o.id));
    }
  });

  describe("with another process time zone", () => {
    const original = process.env.TZ;
    afterEach(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });

    it("gives the same dates whatever process.env.TZ is", () => {
      const compute = () => computeJournalTransits({ targets, timeZone: "Asia/Tokyo", start: "2026-03-01", end: "2026-03-14" });
      process.env.TZ = "Pacific/Kiritimati";
      const offsetA = new Date(Date.UTC(2026, 2, 5)).getTimezoneOffset();
      const a = compute();
      process.env.TZ = "America/Adak";
      const offsetB = new Date(Date.UTC(2026, 2, 5)).getTimezoneOffset();
      const b = compute();
      expect(offsetA).not.toBe(offsetB);
      expect(a.length).toBeGreaterThan(0);
      expect(b).toEqual(a);
    });
  });
});

describe("getJournalTransits (contract item 5)", () => {
  const range = { start: "2026-03-01", end: "2026-03-31" };

  it("refuses an unauthenticated caller, even with the device id", async () => {
    await expect(run({ profileId: "p1", ownerDeviceId: "d1", ...range }, null)).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("refuses an account that does not own the profile", async () => {
    await expect(run({ profileId: "p3", ...range, timeZone: "UTC" }, "u1")).rejects.toMatchObject({ code: "permission-denied" });
    expect(h.fake.all("journals").size).toBe(0);
  });

  it("refuses a device-only profile that no account has claimed", async () => {
    await expect(run({ profileId: "p2", ownerDeviceId: "d2", ...range, timeZone: "UTC" }, "u1")).rejects.toMatchObject({
      code: "permission-denied",
    });
    expect(h.fake.all("journals").size).toBe(0);
  });

  it("validates the dates and the span before creating the journal", async () => {
    const bad = [
      { start: "2026-01-01", end: "2027-02-05" }, // 401 days
      { start: "2026-02-30", end: "2026-03-01" },
      { start: "2026-03-02", end: "2026-03-01" },
      { start: "2026-3-1", end: "2026-03-10" },
      { start: 20260301, end: "2026-03-10" },
      { start: "1899-12-31", end: "1900-01-05" },
      { end: "2026-03-10" },
    ];
    for (const r of bad) {
      await expect(run({ profileId: "p1", ...r, timeZone: "UTC" }, "u1"), JSON.stringify(r)).rejects.toMatchObject({
        code: "invalid-argument",
      });
    }
    expect(h.fake.all("journals").size).toBe(0);
    const longest = await run({ profileId: "p1", start: "2026-01-01", end: "2027-02-04", timeZone: "UTC" }, "u1");
    expect(longest.occurrences.at(-1).date <= "2027-02-04").toBe(true);
  });

  it("dates every view with the zone stored when the journal was created", async () => {
    const first = await run({ profileId: "p1", ...range, timeZone: "Asia/Tokyo" }, "u1");
    expect(first.timeZone).toBe("Asia/Tokyo");
    expect(first.timeKnown).toBe(true);
    expect(first.occurrences.length).toBeGreaterThan(100);
    expect(angleTargets(first.occurrences).length).toBeGreaterThan(0);

    const second = await run({ profileId: "p1", ...range, timeZone: "America/Los_Angeles" }, "u1");
    expect(second.timeZone).toBe("Asia/Tokyo");
    expect(second.occurrences).toEqual(first.occurrences);
    expect(h.fake.all("journals").get("p1")?.timeZone).toBe("Asia/Tokyo");
    // The caller's zone would have moved some of these passes to another date.
    const moved = first.occurrences.filter(
      (o: TransitOccurrence) => luxonParts(o.utc, "America/Los_Angeles").date !== o.date,
    );
    expect(moved.length).toBeGreaterThan(0);
  });

  it("answers timeKnown false and no ASC or MC passes for an unknown birth time", async () => {
    const res = await run({ profileId: "p4", ...range, timeZone: "UTC" }, "u1");
    expect(res.timeKnown).toBe(false);
    expect(res.occurrences.length).toBeGreaterThan(0);
    expect(angleTargets(res.occurrences)).toEqual([]);
  });

  it("answers unavailable when the natal chart cannot be calculated", async () => {
    h.failChart = true;
    await expect(run({ profileId: "p1", ...range, timeZone: "UTC" }, "u1")).rejects.toMatchObject({
      code: "unavailable",
      message: "TRANSITS_UNAVAILABLE",
    });
  });

  it("answers unavailable when the journal cannot be stored", async () => {
    h.fake.failWrites("journals");
    await expect(run({ profileId: "p1", ...range, timeZone: "UTC" }, "u1")).rejects.toMatchObject({
      code: "unavailable",
      message: "TRANSITS_UNAVAILABLE",
    });
  });
});
