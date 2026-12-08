import { describe, expect, it } from "vitest";
import { constants } from "sweph";
import { computeNatalChart } from "../astro/chart";
import { calcPlanetPosition, computeJulianDay } from "../astro/ephemeris";
import { BODIES } from "../astro/constants";
import { findExactTransits, signedAngle, type ExactPass, type ExactTransitTarget } from "../astro/exactTransits";
import { JOURNAL_ASPECTS, JOURNAL_BODIES, type JournalAspect, type JournalBodyId } from "../types/journal";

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

/** Signed distance of the body from the exact aspect point nearest to its current position. */
function aspectError(pass: ExactPass, targets: ExactTransitTarget[]): number {
  const natal = targets.find((t) => t.id === pass.target)!.lon;
  const lon = calcPlanetPosition(pass.jd, SWEPH_ID[pass.body]).longitude;
  const angle = JOURNAL_ASPECTS[pass.aspect];
  const offsets = angle === 0 || angle === 180 ? [angle] : [angle, -angle];
  return Math.min(...offsets.map((o) => Math.abs(signedAngle(lon - natal - o))));
}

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

/** The first Mercury station retrograde after `fromJd` and the station direct that follows it. */
function findMercuryRetrograde(fromJd: number): { srJd: number; sdJd: number } {
  const speed = (jd: number) => calcPlanetPosition(jd, constants.SE_MERCURY).longitudeSpeed;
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
