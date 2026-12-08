import { describe, expect, it } from "vitest";
import { constants } from "sweph";
import { computeNatalChart } from "../astro/chart";
import { calcPlanetPosition, computeJulianDay } from "../astro/ephemeris";
import { BODIES } from "../astro/constants";
import {
  INTERVAL_SEARCH,
  findExactTransits,
  findTransitIntervals,
  signedAngle,
  type ExactPass,
  type ExactTransitTarget,
  type OrbInterval,
} from "../astro/exactTransits";
import {
  JOURNAL_ASPECTS,
  JOURNAL_BODIES,
  JOURNAL_ORBS,
  JOURNAL_SLOW_BODIES,
  type JournalAspect,
  type JournalBodyId,
  type JournalTargetId,
} from "../types/journal";

const SWEPH_ID = Object.fromEntries(BODIES.map((b) => [b.name, b.id])) as Record<JournalBodyId, number>;
const jdOf = (y: number, m: number, d: number) => computeJulianDay(y, m, d, 0);

/** A sample natal chart with a known time: Sun..Pluto, ASC and MC (12 targets). */
function sampleTargets(): ExactTransitTarget[] {
  const chart = computeNatalChart({
    birthDate: "1990-06-15",
    birthTime: "14:30",
    timeUnknown: false,
    lat: 51.5074,
    lng: -0.1278,
    timezone: "Europe/London",
    houseSystem: "koch",
  });
  const targets: ExactTransitTarget[] = chart.points.map((p) => ({ id: p.body as JournalBodyId, lon: p.lon }));
  targets.push({ id: "ASC", lon: chart.angles!.asc }, { id: "MC", lon: chart.angles!.mc });
  return targets;
}

const offsetsOf = (aspect: JournalAspect) => {
  const angle = JOURNAL_ASPECTS[aspect];
  return angle === 0 || angle === 180 ? [angle] : [angle, -angle];
};

/** Degrees between the body at `jd` and the exact aspect point of the target nearest to it. */
function distance(
  item: { body: JournalBodyId; aspect: JournalAspect; target: JournalTargetId },
  jd: number,
  targets: ExactTransitTarget[],
): number {
  const natal = targets.find((t) => t.id === item.target)!.lon;
  const lon = calcPlanetPosition(jd, SWEPH_ID[item.body]).longitude;
  return Math.min(...offsetsOf(item.aspect).map((o) => Math.abs(signedAngle(lon - natal - o))));
}

/** Signed distance of the body from the exact aspect point nearest to its current position. */
const aspectError = (pass: ExactPass, targets: ExactTransitTarget[]) => distance(pass, pass.jd, targets);

/** Independent reference: hourly scan of every body and aspect point, each crossing bisected to 1e-8 day. */
function bruteForce(targets: ExactTransitTarget[], startJd: number, endJd: number): ExactPass[] {
  const out: ExactPass[] = [];
  const step = 1 / 24;
  for (const body of JOURNAL_BODIES) {
    const id = SWEPH_ID[body];
    const lonAt = (jd: number) => calcPlanetPosition(jd, id).longitude;
    const n = Math.round((endJd - startJd) / step);
    const lons = Array.from({ length: n + 1 }, (_, i) => lonAt(startJd + i * step));
    for (const t of targets) {
      for (const aspect of Object.keys(JOURNAL_ASPECTS) as JournalAspect[]) {
        const angle = JOURNAL_ASPECTS[aspect];
        for (const offset of angle === 0 || angle === 180 ? [angle] : [angle, -angle]) {
          const f = (lon: number) => signedAngle(lon - t.lon - offset);
          for (let i = 1; i <= n; i++) {
            const fa = f(lons[i - 1]);
            const fb = f(lons[i]);
            if (fa === 0 || (fa < 0) === (fb < 0) || Math.abs(fa) > 90 || Math.abs(fb) > 90) continue;
            let lo = startJd + (i - 1) * step;
            let hi = startJd + i * step;
            const loNegative = fa < 0;
            while (hi - lo > 1e-8) {
              const mid = (lo + hi) / 2;
              if ((f(lonAt(mid)) < 0) === loNegative) lo = mid;
              else hi = mid;
            }
            const jd = (lo + hi) / 2;
            out.push({ body, aspect, target: t.id, jd, retrograde: calcPlanetPosition(jd, id).longitudeSpeed < 0 });
          }
        }
      }
    }
  }
  return out.sort((a, b) => a.jd - b.jd);
}

const key = (p: ExactPass) => `${p.body}|${p.aspect}|${p.target}`;
function groupByKey(passes: ExactPass[]): Map<string, ExactPass[]> {
  const m = new Map<string, ExactPass[]>();
  for (const p of passes) m.set(key(p), [...(m.get(key(p)) ?? []), p]);
  return m;
}

/** The first station retrograde of a body after `fromJd` and the station direct that follows it. */
function findRetrograde(swephId: number, fromJd: number): { srJd: number; sdJd: number } {
  const speed = (jd: number) => calcPlanetPosition(jd, swephId).longitudeSpeed;
  const station = (lo: number, hi: number) => {
    const loSign = speed(lo) < 0;
    while (hi - lo > 1e-7) {
      const mid = (lo + hi) / 2;
      if ((speed(mid) < 0) === loSign) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  let jd = fromJd;
  while (speed(jd) < 0) jd += 0.5;
  while (speed(jd + 0.5) > 0) jd += 0.5;
  const srJd = station(jd, jd + 0.5);
  jd = srJd + 0.5;
  while (speed(jd + 0.5) < 0) jd += 0.5;
  const sdJd = station(jd, jd + 0.5);
  return { srJd, sdJd };
}
const findMercuryRetrograde = (fromJd: number) => findRetrograde(constants.SE_MERCURY, fromJd);

/** Independent reference: hourly scan of every body and aspect point, each entry or exit of the orb bisected. */
function bruteForceBoundaries(targets: ExactTransitTarget[], startJd: number, endJd: number): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const step = 1 / 24;
  for (const body of JOURNAL_BODIES) {
    const id = SWEPH_ID[body];
    const orb = JOURNAL_ORBS[body];
    const lonAt = (jd: number) => calcPlanetPosition(jd, id).longitude;
    const n = Math.round((endJd - startJd) / step);
    const lons = Array.from({ length: n + 1 }, (_, i) => lonAt(startJd + i * step));
    for (const t of targets) {
      for (const aspect of Object.keys(JOURNAL_ASPECTS) as JournalAspect[]) {
        for (const offset of offsetsOf(aspect)) {
          const f = (lon: number) => signedAngle(lon - t.lon - offset);
          const inside = (lon: number) => Math.abs(f(lon)) <= orb;
          for (let i = 1; i <= n; i++) {
            if (inside(lons[i - 1]) === inside(lons[i]) || Math.abs(f(lons[i])) > 90) continue;
            let lo = startJd + (i - 1) * step;
            let hi = startJd + i * step;
            const loInside = inside(lons[i - 1]);
            while (hi - lo > 1e-8) {
              const mid = (lo + hi) / 2;
              if (inside(lonAt(mid)) === loInside) lo = mid;
              else hi = mid;
            }
            const k = `${body}|${aspect}|${t.id}`;
            out.set(k, [...(out.get(k) ?? []), (lo + hi) / 2]);
          }
        }
      }
    }
  }
  return out;
}

describe("findExactTransits", () => {
  const targets = sampleTargets();
  const yearStart = jdOf(2026, 1, 1);
  const yearEnd = jdOf(2027, 1, 1);

  it("returns sorted passes, each exact to under 1e-4 degree, within one year of all ten bodies x 12 targets in < 3 s", () => {
    const t0 = performance.now();
    const passes = findExactTransits(targets, yearStart, yearEnd);
    const ms = performance.now() - t0;
    console.info(`[exact-transits] 2026, 10 bodies x 12 targets: ${passes.length} passes in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
    expect(passes.length).toBeGreaterThan(1500);
    let worst = 0;
    for (let i = 0; i < passes.length; i++) {
      const p = passes[i];
      expect(p.jd).toBeGreaterThanOrEqual(yearStart);
      expect(p.jd).toBeLessThanOrEqual(yearEnd);
      if (i > 0) expect(p.jd).toBeGreaterThanOrEqual(passes[i - 1].jd);
      worst = Math.max(worst, aspectError(p, targets));
    }
    expect(worst).toBeLessThan(1e-4);
  });

  it("finds exactly the passes of an hourly brute-force scan over 60 days that contain Mercury stations", () => {
    const start = jdOf(2026, 2, 15);
    const end = start + 60;
    const speeds = Array.from({ length: 61 }, (_, d) => calcPlanetPosition(start + d, constants.SE_MERCURY).longitudeSpeed);
    expect(speeds.some((s) => s < 0) && speeds.some((s) => s > 0)).toBe(true);

    const solver = findExactTransits(targets, start, end);
    const reference = bruteForce(targets, start, end);
    expect(solver.length).toBe(reference.length);
    const a = groupByKey(solver);
    const b = groupByKey(reference);
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    for (const [k, got] of a) {
      const ref = b.get(k)!;
      expect(got.length, k).toBe(ref.length);
      got.forEach((p, i) => {
        expect(Math.abs(p.jd - ref[i].jd) * 86400, k).toBeLessThan(1);
        expect(p.retrograde, k).toBe(ref[i].retrograde);
      });
    }
    expect(solver.some((p) => p.body === "Mercury" && p.retrograde)).toBe(true);
  });

  it("finds three passes of Mercury over a point inside its retrograde arc, the middle one retrograde", () => {
    const { srJd, sdJd } = findMercuryRetrograde(yearStart);
    const srLon = calcPlanetPosition(srJd, constants.SE_MERCURY).longitude;
    const sdLon = calcPlanetPosition(sdJd, constants.SE_MERCURY).longitude;
    const mid = (sdLon + signedAngle(srLon - sdLon) / 2 + 360) % 360;
    const passes = findExactTransits([{ id: "Sun", lon: mid }], srJd - 40, sdJd + 40, {
      bodies: ["Mercury"],
      aspects: ["conjunction"],
    });
    expect(passes.map((p) => p.retrograde)).toEqual([false, true, false]);
    expect(passes[0].jd).toBeLessThan(srJd);
    expect(passes[1].jd).toBeGreaterThan(srJd);
    expect(passes[1].jd).toBeLessThan(sdJd);
    expect(passes[2].jd).toBeGreaterThan(sdJd);
  });

  it("splits a sampling interval with a station so two passes an hour around it are both found", () => {
    const { srJd, sdJd } = findMercuryRetrograde(yearStart);
    const srLon = calcPlanetPosition(srJd, constants.SE_MERCURY).longitude;
    const speed = (jd: number) => calcPlanetPosition(jd, constants.SE_MERCURY).longitudeSpeed;
    const acceleration = Math.abs(speed(srJd + 0.01) - speed(srJd - 0.01)) / 0.02;
    // Mercury is this far short of its station one hour before and after it.
    const point = (srLon - 0.5 * acceleration * (1 / 24) ** 2 + 360) % 360;
    // The station lies in the middle of a 0.25-day sampling interval, so both passes fall inside that interval.
    const passes = findExactTransits([{ id: "Venus", lon: point }], srJd - 40.125, sdJd + 40, {
      bodies: ["Mercury"],
      aspects: ["conjunction"],
    });
    expect(passes.map((p) => p.retrograde)).toEqual([false, true, false]);
    expect(Math.abs(passes[0].jd - (srJd - 1 / 24)) * 24).toBeLessThan(0.1);
    expect(Math.abs(passes[1].jd - (srJd + 1 / 24)) * 24).toBeLessThan(0.1);
    for (const p of passes) {
      const lon = calcPlanetPosition(p.jd, constants.SE_MERCURY).longitude;
      expect(Math.abs(signedAngle(lon - point))).toBeLessThan(1e-6);
    }
  });

  it("gives the Moon 12 to 14 conjunctions and as many oppositions with a fixed point in a year, sextiles twice", () => {
    const passes = findExactTransits([{ id: "Sun", lon: 123.4 }], yearStart, yearEnd, { bodies: ["Moon"] });
    const count = (a: JournalAspect) => passes.filter((p) => p.aspect === a).length;
    expect(count("conjunction")).toBeGreaterThanOrEqual(12);
    expect(count("conjunction")).toBeLessThanOrEqual(14);
    expect(Math.abs(count("opposition") - count("conjunction"))).toBeLessThanOrEqual(1);
    expect(Math.abs(count("sextile") - 2 * count("conjunction"))).toBeLessThanOrEqual(2);
    expect(passes.every((p) => !p.retrograde)).toBe(true);
  });

  it("never reports a conjunction and an opposition (or any pass) twice", () => {
    const passes = findExactTransits(targets, yearStart, yearStart + 90);
    const seen = new Set<string>();
    for (const p of passes) {
      const k = `${key(p)}|${p.jd.toFixed(5)}`;
      expect(seen.has(k), k).toBe(false);
      seen.add(k);
    }
    // A conjunction and an opposition of the same body and target are never at the same moment.
    const conj = passes.filter((p) => p.aspect === "conjunction");
    for (const o of passes.filter((p) => p.aspect === "opposition")) {
      expect(conj.some((c) => c.body === o.body && c.target === o.target && Math.abs(c.jd - o.jd) < 0.01)).toBe(false);
    }
  });

  it("only reports the given targets, so no ASC or MC passes without angles", () => {
    const planetsOnly = targets.filter((t) => t.id !== "ASC" && t.id !== "MC");
    const passes = findExactTransits(planetsOnly, yearStart, yearStart + 30);
    expect(passes.length).toBeGreaterThan(0);
    expect(passes.some((p) => p.target === "ASC" || p.target === "MC")).toBe(false);
    expect(findExactTransits([], yearStart, yearStart + 30)).toEqual([]);
  });
});

describe("findTransitIntervals (DEC-021, DEC-023)", () => {
  const targets = sampleTargets();
  const yearStart = jdOf(2026, 1, 1);
  const yearEnd = jdOf(2027, 1, 1);
  const contains = (i: OrbInterval, jd: number) => (i.startJd ?? -Infinity) <= jd && jd <= (i.endJd ?? Infinity);

  it("bounds every interval where the distance equals the orb, stays inside it between, and holds each pass once", () => {
    const t0 = performance.now();
    const { passes, intervals } = findTransitIntervals(targets, yearStart, yearEnd);
    const ms = performance.now() - t0;
    console.info(`[exact-transits] 2026 padded interval search: ${intervals.length} intervals, ${passes.length} passes in ${ms.toFixed(0)} ms`);
    expect(intervals.length).toBeGreaterThan(1500);

    let worstEdge = 0;
    for (const i of intervals) {
      expect(i.orb).toBe(JOURNAL_ORBS[i.body]);
      expect(i.startJd).not.toBeNull();
      expect(i.endJd).not.toBeNull();
      expect(i.endJd!).toBeGreaterThan(i.startJd!);
      worstEdge = Math.max(worstEdge, Math.abs(distance(i, i.startJd!, targets) - i.orb), Math.abs(distance(i, i.endJd!, targets) - i.orb));
      for (const q of [0.25, 0.5, 0.75]) {
        expect(distance(i, i.startJd! + q * (i.endJd! - i.startJd!), targets)).toBeLessThanOrEqual(i.orb);
      }
      i.exacts.forEach((e, n) => {
        expect([e.body, e.aspect, e.target]).toEqual([i.body, i.aspect, i.target]);
        expect(contains(i, e.jd)).toBe(true);
        if (n > 0) expect(e.jd).toBeGreaterThan(i.exacts[n - 1].jd);
      });
    }
    expect(worstEdge).toBeLessThan(1e-6);

    // Every pass is in the exacts of exactly one interval, and the intervals of one aspect never overlap.
    const holders = new Map<ExactPass, number>();
    for (const i of intervals) for (const e of i.exacts) holders.set(e, (holders.get(e) ?? 0) + 1);
    expect(passes.every((p) => holders.get(p) === 1)).toBe(true);
    expect([...holders.values()].every((n) => n === 1)).toBe(true);
    // Intervals running over the window's edges also list their passes outside it.
    const outside = [...holders.keys()].filter((p) => p.jd < yearStart || p.jd > yearEnd);
    expect(outside.length).toBeGreaterThan(0);
    expect(holders.size).toBe(passes.length + outside.length);
    const byKey = new Map<string, OrbInterval[]>();
    for (const i of intervals) byKey.set(key(i as never), [...(byKey.get(key(i as never)) ?? []), i]);
    for (const list of byKey.values()) {
      for (let n = 1; n < list.length; n++) expect(list[n].startJd!).toBeGreaterThan(list[n - 1].endJd!);
    }
    for (let n = 1; n < intervals.length; n++) expect(intervals[n].startJd!).toBeGreaterThanOrEqual(intervals[n - 1].startJd!);
  });

  it("finds exactly the orb entries and exits of an hourly brute-force scan over 60 days with Mercury stations", () => {
    const start = jdOf(2026, 2, 15);
    const end = start + 60;
    const { intervals } = findTransitIntervals(targets, start, end);
    const solver = new Map<string, number[]>();
    for (const i of intervals) {
      for (const jd of [i.startJd, i.endJd]) {
        if (jd === null || jd < start || jd > end) continue;
        const k = `${i.body}|${i.aspect}|${i.target}`;
        solver.set(k, [...(solver.get(k) ?? []), jd]);
      }
    }
    const reference = bruteForceBoundaries(targets, start, end);
    expect([...solver.keys()].sort()).toEqual([...reference.keys()].sort());
    for (const [k, ref] of reference) {
      const got = solver.get(k)!.sort((a, b) => a - b);
      const want = [...ref].sort((a, b) => a - b);
      expect(got.length, k).toBe(want.length);
      got.forEach((jd, n) => expect(Math.abs(jd - want[n]) * 86400, k).toBeLessThan(1));
    }
    expect([...reference.keys()].some((k) => k.startsWith("Mercury|"))).toBe(true);
  });

  it("finds the same exact passes in the window as findExactTransits", () => {
    const start = jdOf(2026, 2, 15);
    const end = start + 60;
    const fromIntervals = findTransitIntervals(targets, start, end).passes.filter((p) => p.jd >= start && p.jd <= end);
    const reference = findExactTransits(targets, start, end);
    expect(fromIntervals.length).toBe(reference.length);
    fromIntervals.forEach((p, n) => {
      const r = reference[n];
      expect(key(p)).toBe(key(r));
      expect(Math.abs(p.jd - r.jd) * 86400).toBeLessThan(1);
      expect(p.retrograde).toBe(r.retrograde);
    });
  });

  it("uses an orb of 1 degree for the Moon and Mars and 2 degrees for Saturn and Pluto", () => {
    expect(JOURNAL_ORBS).toEqual({
      Sun: 1, Moon: 1, Mercury: 1, Venus: 1, Mars: 1, Jupiter: 2, Saturn: 2, Uranus: 2, Neptune: 2, Pluto: 2,
    });
    expect([...JOURNAL_SLOW_BODIES]).toEqual(["Jupiter", "Saturn", "Uranus", "Neptune", "Pluto"]);
    const { intervals } = findTransitIntervals(targets, yearStart, yearEnd, { bodies: ["Moon", "Mars", "Saturn", "Pluto"] });
    for (const [body, orb] of [["Moon", 1], ["Mars", 1], ["Saturn", 2], ["Pluto", 2]] as const) {
      const own = intervals.filter((i) => i.body === body);
      expect(own.length, body).toBeGreaterThan(0);
      for (const i of own) {
        expect(i.orb).toBe(orb);
        expect(Math.abs(distance(i, i.startJd!, targets) - orb)).toBeLessThan(1e-6);
        expect(Math.abs(distance(i, i.endJd!, targets) - orb)).toBeLessThan(1e-6);
      }
    }
    // The Moon covers the 2 degrees of a 1-degree orb in 3 to 4.2 hours.
    for (const i of intervals.filter((x) => x.body === "Moon")) {
      const hours = (i.endJd! - i.startJd!) * 24;
      expect(hours).toBeGreaterThan(3);
      expect(hours).toBeLessThan(4.2);
    }
  });

  describe("a retrograde loop of Pluto inside the orb", () => {
    const pluto = findRetrograde(constants.SE_PLUTO, yearStart);
    const srLon = calcPlanetPosition(pluto.srJd, constants.SE_PLUTO).longitude;
    const sdLon = calcPlanetPosition(pluto.sdJd, constants.SE_PLUTO).longitude;
    const mid = (sdLon + signedAngle(srLon - sdLon) / 2 + 360) % 360;
    const point: ExactTransitTarget[] = [{ id: "Sun", lon: mid }];
    const opts = { bodies: ["Pluto"] as JournalBodyId[], aspects: ["conjunction"] as JournalAspect[] };
    const loopOf = (r: { intervals: OrbInterval[] }) => r.intervals.find((i) => contains(i, pluto.srJd))!;

    it("is one interval with its three exact passes, the middle one retrograde, also those outside the window", () => {
      expect(Math.abs(signedAngle(srLon - sdLon))).toBeLessThan(2 * JOURNAL_ORBS.Pluto);
      const found = findTransitIntervals(point, pluto.srJd, pluto.sdJd, opts);
      const loop = loopOf(found);
      expect(found.intervals).toEqual([loop]);
      expect(loop.exacts.map((e) => e.retrograde)).toEqual([false, true, false]);
      const [a, b, c] = loop.exacts.map((e) => e.jd);
      expect(loop.startJd!).toBeLessThan(a);
      expect(a).toBeLessThan(pluto.srJd);
      expect(b).toBeGreaterThan(pluto.srJd);
      expect(b).toBeLessThan(pluto.sdJd);
      expect(c).toBeGreaterThan(pluto.sdJd);
      expect(loop.endJd!).toBeGreaterThan(c);
      // The window holds only the retrograde pass; the interval still lists all three.
      expect(found.passes).toEqual([loop.exacts[1]]);
      expect(found.passes[0]).toBe(loop.exacts[1]);
    });

    it("has its true boundaries far outside a one-day window, the same moments from any window", () => {
      const wide = loopOf(findTransitIntervals(point, pluto.srJd - 30, pluto.sdJd + 30, opts));
      const oneDay = loopOf(findTransitIntervals(point, pluto.srJd, pluto.srJd + 1, opts));
      const later = loopOf(findTransitIntervals(point, pluto.sdJd - 0.3, pluto.sdJd + 0.2, opts));
      expect(wide.startJd!).toBeLessThan(pluto.srJd - 100);
      expect(wide.endJd!).toBeGreaterThan(pluto.sdJd + 100);
      expect(Math.abs(distance(oneDay, oneDay.startJd!, point) - 2)).toBeLessThan(1e-6);
      expect(Math.abs(distance(oneDay, oneDay.endJd!, point) - 2)).toBeLessThan(1e-6);
      expect(oneDay).toEqual(wide);
      expect(later).toEqual(wide);
    });

    it("leaves a boundary null only when it lies beyond the searched window", () => {
      const wide = loopOf(findTransitIntervals(point, pluto.srJd - 30, pluto.sdJd + 30, opts));
      const narrow = { ...opts, search: { Pluto: { padDays: 10, stepDays: 2 } } };
      const middle = findTransitIntervals(point, pluto.srJd, pluto.srJd + 1, narrow);
      expect(middle.intervals).toHaveLength(1);
      expect(middle.intervals[0]).toMatchObject({ startJd: null, endJd: null });
      expect(middle.intervals[0].exacts).toEqual(wide.exacts.filter((e) => Math.abs(e.jd - pluto.srJd) < 13));
      const nearEnd = findTransitIntervals(point, wide.endJd! - 3, wide.endJd! - 2, narrow);
      expect(nearEnd.intervals[0]).toMatchObject({ startJd: null, endJd: wide.endJd, exacts: [] });
      expect(INTERVAL_SEARCH.Pluto.padDays).toBeGreaterThan(wide.endJd! - wide.startJd!);
    });
  });

  it("keeps an interval in which Mercury stations before perfecting the aspect, with no exact pass", () => {
    const { srJd } = findMercuryRetrograde(yearStart);
    const srLon = calcPlanetPosition(srJd, constants.SE_MERCURY).longitude;
    const point: ExactTransitTarget[] = [{ id: "Venus", lon: (srLon + 0.5) % 360 }];
    const { intervals, passes } = findTransitIntervals(point, srJd - 1, srJd + 1, {
      bodies: ["Mercury"],
      aspects: ["conjunction"],
    });
    const station = intervals.find((i) => contains(i, srJd))!;
    expect(station.exacts).toEqual([]);
    expect(Math.abs(distance(station, station.startJd!, point) - 1)).toBeLessThan(1e-6);
    expect(Math.abs(distance(station, station.endJd!, point) - 1)).toBeLessThan(1e-6);
    expect(passes.some((p) => contains(station, p.jd))).toBe(false);
  });

  it("searches slow bodies on a coarser grid with pads above their longest stay in an orb", () => {
    for (const body of JOURNAL_BODIES) {
      const { padDays, stepDays } = INTERVAL_SEARCH[body];
      expect(Number.isInteger(Math.log2(stepDays)), body).toBe(true);
      expect(padDays % stepDays, body).toBe(0);
    }
    expect(INTERVAL_SEARCH.Pluto.padDays).toBeGreaterThanOrEqual(3 * 365);
    expect(INTERVAL_SEARCH.Pluto.stepDays).toBeGreaterThan(INTERVAL_SEARCH.Moon.stepDays);
  });
});
