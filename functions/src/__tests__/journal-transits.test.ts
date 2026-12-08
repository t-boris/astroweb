import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateTime } from "luxon";
import { createFakeFirestore, type FakeFirestore } from "./helpers/fakeFirestore";

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeFirestore,
  failChart: false,
  chartCalls: [] as Record<string, unknown>[],
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => h.fake.db,
  FieldValue: { serverTimestamp: () => "TS" },
}));

vi.mock("../services/chartResolver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/chartResolver")>();
  return {
    ...actual,
    resolveOwnedChart: async (params: Parameters<typeof actual.resolveOwnedChart>[0]) => {
      h.chartCalls.push({ ...params });
      if (h.failChart) throw new Error("ephemeris unavailable");
      return actual.resolveOwnedChart(params);
    },
  };
});

import { computeNatalChart } from "../astro/chart";
import { computeJournalTransits, natalTargetsFromChart } from "../services/journalTransits";
import { getJournalTransits } from "../api/journalTransits";
import { JOURNAL_ORBS, type TransitInterval, type TransitOccurrence } from "../types/journal";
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
const isAngle = (o: { target: string }) => o.target === "ASC" || o.target === "MC";
const angleTargets = <T extends { target: string }>(list: T[]) => list.filter(isAngle);
const planetTargets = <T extends { target: string }>(list: T[]) => list.filter((o) => !isAngle(o));
const overlaps = (i: TransitInterval, start: string, end: string) =>
  (i.start === null || i.start.date <= end) && (i.end === null || i.end.date >= start);

const TOKYO = { lat: 35.6762, lng: 139.6503 };
const BIRTH_ANGLES = { source: "birth", place: "London, United Kingdom" };

beforeEach(() => {
  h.fake = createFakeFirestore();
  h.failChart = false;
  h.chartCalls = [];
  h.fake.seed("profiles", "p1", profile({ ownerUid: "u1", ownerDeviceId: "d1" }));
  h.fake.seed("profiles", "p2", profile({ ownerDeviceId: "d2", name: "Unclaimed" }));
  h.fake.seed("profiles", "p3", profile({ ownerUid: "u2", ownerDeviceId: "d3", name: "Other" }));
  h.fake.seed("profiles", "p4", profile({ ownerUid: "u1", ownerDeviceId: "d1", birthTime: null, timeUnknown: true }));
  const moved = { relocationEnabled: true, currentPlace: "Tokyo, Japan", currentLat: TOKYO.lat, currentLng: TOKYO.lng };
  h.fake.seed("profiles", "p5", profile({ ownerUid: "u1", ownerDeviceId: "d1", ...moved }));
  h.fake.seed("profiles", "p6", profile({ ownerUid: "u1", ownerDeviceId: "d1", birthTime: null, timeUnknown: true, ...moved }));
  // Relocations that do not count: switched off, a coordinate missing, out of range or not a number.
  h.fake.seed("profiles", "p7", profile({ ownerUid: "u1", ownerDeviceId: "d1", ...moved, relocationEnabled: false }));
  h.fake.seed("profiles", "p8", profile({ ownerUid: "u1", ownerDeviceId: "d1", ...moved, currentLng: undefined }));
  h.fake.seed("profiles", "p9", profile({ ownerUid: "u1", ownerDeviceId: "d1", ...moved, currentLat: 95 }));
  h.fake.seed("profiles", "p10", profile({ ownerUid: "u1", ownerDeviceId: "d1", ...moved, currentLng: "139.65" }));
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
    const utcMonth = computeJournalTransits({ targets, timeZone: "UTC", start: "2026-03-01", end: "2026-03-31" }).occurrences;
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
      const list = computeJournalTransits({ targets, timeZone: zone, start, end }).occurrences;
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
      expect(a.occurrences.length).toBeGreaterThan(0);
      expect(a.intervals.length).toBeGreaterThan(0);
      expect(b).toEqual(a);
    });
  });
});

describe("computeJournalTransits intervals (DEC-021, DEC-023)", () => {
  const targets = natalTargetsFromChart(natalChart(), true);
  const zone = "Asia/Tokyo";
  const layer = (start: string, end: string, timeZone = zone) => computeJournalTransits({ targets, timeZone, start, end });

  it("dates every boundary and exact in the journal zone and holds every occurrence in exactly one interval", () => {
    const { occurrences, intervals } = layer("2026-03-01", "2026-03-31");
    expect(intervals.length).toBeGreaterThan(100);
    for (const i of intervals) {
      expect(i.start).not.toBeNull();
      expect(i.end).not.toBeNull();
      expect(i.orb).toBe(JOURNAL_ORBS[i.body]);
      expect(i.id).toBe(`${i.body}-${i.aspect}-${i.target}-${i.start!.utc.slice(0, 16)}`);
      for (const m of [i.start!, i.end!]) expect({ date: m.date, time: m.time }).toEqual(luxonParts(m.utc, zone));
      expect(overlaps(i, "2026-03-01", "2026-03-31")).toBe(true);
      for (const e of i.exacts) {
        expect({ date: e.date, time: e.time }).toEqual(luxonParts(e.utc, zone));
        expect(e.id).toBe(`${e.body}-${e.aspect}-${e.target}-${e.utc.slice(0, 16)}`);
        expect([e.body, e.aspect, e.target]).toEqual([i.body, i.aspect, i.target]);
        expect(e.utc >= i.start!.utc && e.utc <= i.end!.utc).toBe(true);
      }
    }
    const holders = new Map<string, number>();
    for (const i of intervals) for (const e of i.exacts) holders.set(e.id, (holders.get(e.id) ?? 0) + 1);
    for (const o of occurrences) expect(holders.get(o.id), o.id).toBe(1);
    const exactsById = new Map(intervals.flatMap((i) => i.exacts.map((e) => [e.id, e] as const)));
    for (const o of occurrences) expect(exactsById.get(o.id)).toEqual(o);
    // Exacts of intervals running over the range's edges are listed too, though they are no occurrences.
    expect([...exactsById.values()].some((e) => e.date < "2026-03-01" || e.date > "2026-03-31")).toBe(true);
    for (let n = 1; n < intervals.length; n++) {
      const [a, b] = [intervals[n - 1], intervals[n]];
      expect(a.start!.utc < b.start!.utc || (a.start!.utc === b.start!.utc && a.id < b.id), b.id).toBe(true);
    }
  });

  it("answers exactly the intervals that overlap the range by date, with the same ids and moments from any range", () => {
    const march = layer("2026-03-01", "2026-03-31");
    const spring = layer("2026-02-01", "2026-04-30");
    expect(spring.intervals.filter((i) => overlaps(i, "2026-03-01", "2026-03-31"))).toEqual(march.intervals);
    expect(spring.intervals.length).toBeGreaterThan(march.intervals.length);
    expect(spring.occurrences.filter((o) => o.date >= "2026-03-01" && o.date <= "2026-03-31")).toEqual(march.occurrences);
    const lastDay = layer("2026-03-31", "2026-03-31");
    expect(lastDay.intervals).toEqual(march.intervals.filter((i) => overlaps(i, "2026-03-31", "2026-03-31")));
    expect(lastDay.intervals.some((i) => i.start!.date < "2026-03-01")).toBe(true);
  });

  it("anchors the id on the end, or 'open', when a boundary lies beyond the searched window, open starts first", () => {
    const range = { start: "2027-06-01", end: "2027-06-30" };
    const full = layer(range.start, range.end, "UTC");
    const long = full.intervals.find((i) => i.body === "Pluto" && i.start!.date < "2027-04-01" && i.end!.date > "2027-09-01")!;
    expect(long).toBeDefined();
    const prefix = `${long.body}-${long.aspect}-${long.target}`;
    const narrow = { search: { Pluto: { padDays: 10, stepDays: 2 } } };

    const middle = computeJournalTransits({ targets, timeZone: "UTC", ...range, options: narrow });
    const open = middle.intervals.find((i) => i.id.startsWith(`${prefix}-`))!;
    expect(open).toMatchObject({ id: `${prefix}-open`, start: null, end: null });
    expect(open.exacts).toEqual(long.exacts.filter((e) => e.date >= "2027-05-15" && e.date <= "2027-07-15"));
    const firstClosed = middle.intervals.findIndex((i) => i.start !== null);
    expect(firstClosed).toBeGreaterThan(0);
    expect(middle.intervals.slice(firstClosed).every((i) => i.start !== null)).toBe(true);
    expect(middle.intervals.indexOf(open)).toBeLessThan(firstClosed);
    const openIds = middle.intervals.slice(0, firstClosed).map((i) => i.id);
    expect(openIds).toEqual([...openIds].sort());

    const nearEnd = computeJournalTransits({
      targets,
      timeZone: "UTC",
      start: shiftDate(long.end!.date, -4),
      end: shiftDate(long.end!.date, -3),
      options: narrow,
    });
    const ending = nearEnd.intervals.find((i) => i.id.startsWith(`${prefix}-`))!;
    expect(ending).toMatchObject({ id: `${prefix}-e${long.end!.utc.slice(0, 16)}`, start: null, end: long.end });
  });

  it("computes a 400-day range of all ten bodies over 12 targets in well under 1.5 s", () => {
    const t0 = performance.now();
    const res = layer("2026-01-01", "2027-02-04", "Europe/Berlin");
    const ms = performance.now() - t0;
    const year = layer("2026-01-01", "2026-12-31", "Europe/Berlin");
    const slow = year.intervals.filter((i) => ["Jupiter", "Saturn", "Uranus", "Neptune", "Pluto"].includes(i.body));
    console.info(
      `[journal-transits] 400 days: ${res.occurrences.length} occurrences, ${res.intervals.length} intervals in ${ms.toFixed(0)} ms; ` +
        `2026: ${year.intervals.length} intervals (${slow.length} of slow bodies), ${year.occurrences.length} occurrences`,
    );
    expect(ms).toBeLessThan(1500);
    expect(res.intervals.every((i) => i.start !== null && i.end !== null)).toBe(true);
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
    expect(second.intervals).toEqual(first.intervals);
    expect(first.intervals.length).toBeGreaterThan(100);
    expect(first.angles).toEqual(BIRTH_ANGLES);
    expect(h.fake.all("journals").get("p1")?.timeZone).toBe("Asia/Tokyo");
    // The caller's zone would have moved some of these passes to another date.
    const moved = first.occurrences.filter(
      (o: TransitOccurrence) => luxonParts(o.utc, "America/Los_Angeles").date !== o.date,
    );
    expect(moved.length).toBeGreaterThan(0);
  });

  it("answers timeKnown false, angles null and no ASC or MC passes or intervals for an unknown birth time", async () => {
    const res = await run({ profileId: "p4", ...range, timeZone: "UTC" }, "u1");
    expect(res.timeKnown).toBe(false);
    expect(res.angles).toBeNull();
    expect(res.occurrences.length).toBeGreaterThan(0);
    expect(res.intervals.length).toBeGreaterThan(0);
    expect(angleTargets(res.occurrences)).toEqual([]);
    expect(angleTargets(res.intervals)).toEqual([]);
    // A switched-on new place changes nothing without a birth time: no relocated chart is even asked for.
    const moved = await run({ profileId: "p6", ...range, timeZone: "UTC" }, "u1");
    expect(moved).toEqual(res);
    expect(h.chartCalls).toEqual([
      { profileId: "p4", uid: "u1" },
      { profileId: "p6", uid: "u1" },
    ]);
  });

  it("takes ASC and MC from the chart relocated to the stored new place; the planets stay the same (DEC-022)", async () => {
    const atBirth = await run({ profileId: "p1", ...range, timeZone: "UTC" }, "u1");
    const moved = await run({ profileId: "p5", ...range, timeZone: "UTC" }, "u1");
    expect(atBirth.angles).toEqual(BIRTH_ANGLES);
    expect(moved.angles).toEqual({ source: "relocation", place: "Tokyo, Japan" });
    expect(h.chartCalls).toEqual([
      { profileId: "p1", uid: "u1" },
      { profileId: "p5", uid: "u1", relocationLat: TOKYO.lat, relocationLng: TOKYO.lng },
    ]);
    expect(planetTargets(moved.occurrences)).toEqual(planetTargets(atBirth.occurrences));
    expect(planetTargets(moved.intervals)).toEqual(planetTargets(atBirth.intervals));
    expect(angleTargets(moved.intervals).length).toBeGreaterThan(0);
    expect(angleTargets(moved.occurrences)).not.toEqual(angleTargets(atBirth.occurrences));
    expect(angleTargets(moved.intervals)).not.toEqual(angleTargets(atBirth.intervals));
    // The same as an independent chart cast for the new place at the birth moment.
    const relocated = computeNatalChart({ ...birth, ...TOKYO, houseSystem: "koch" });
    expect(Math.abs(relocated.angles!.asc - natalChart().angles!.asc)).toBeGreaterThan(10);
    const expected = computeJournalTransits({ targets: natalTargetsFromChart(relocated, true), timeZone: "UTC", ...range });
    expect(moved.occurrences).toEqual(expected.occurrences);
    expect(moved.intervals).toEqual(expected.intervals);
  });

  it("uses the birthplace when the relocation is off or its coordinates are not valid, whatever the client sends", async () => {
    const atBirth = await run({ profileId: "p1", ...range, timeZone: "UTC" }, "u1");
    const spoofed = await run(
      { profileId: "p1", ...range, timeZone: "UTC", relocationLat: TOKYO.lat, relocationLng: TOKYO.lng, ...TOKYO },
      "u1",
    );
    expect(spoofed).toEqual(atBirth);
    for (const profileId of ["p7", "p8", "p9", "p10"]) {
      const res = await run({ profileId, ...range, timeZone: "UTC" }, "u1");
      expect(res.angles, profileId).toEqual(BIRTH_ANGLES);
      expect(res.intervals, profileId).toEqual(atBirth.intervals);
      expect(res.occurrences, profileId).toEqual(atBirth.occurrences);
    }
    expect(h.chartCalls.every((c) => !("relocationLat" in c) && !("relocationLng" in c))).toBe(true);
    expect(h.chartCalls).toHaveLength(6);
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
