import { BODIES } from "./constants";
import { calcPlanetPosition } from "./ephemeris";
import {
  JOURNAL_ASPECTS,
  JOURNAL_BODIES,
  JOURNAL_ORBS,
  type JournalAspect,
  type JournalBodyId,
  type JournalTargetId,
} from "../types/journal";

/**
 * Exact transit-to-natal aspects (docs/features/personal-turning-points-and-transit-journal, DEC-003, DEC-015) and
 * their active intervals (DEC-021, DEC-023).
 *
 * A pass is exact when the transiting body's ecliptic longitude equals an aspect point of a natal target: the natal
 * longitude plus 0 (conjunction) or 180 (opposition), or plus and minus 60 (sextile), 90 (square) and 120 (trine).
 * Every body is sampled once per step for all targets; a sign change of the signed distance to a point between two
 * samples brackets a pass, which is then refined to well under one second of time. An interval is a continuous stay
 * within the orb of one aspect point; its boundaries are the crossings of the distances -orb and +orb, found and
 * refined the same way.
 */

export interface ExactTransitTarget {
  id: JournalTargetId;
  /** Natal ecliptic longitude in degrees. */
  lon: number;
}

export interface ExactPass {
  body: JournalBodyId;
  aspect: JournalAspect;
  target: JournalTargetId;
  /** Julian Day (UT) of the exact moment. */
  jd: number;
  /** The transiting body moves retrograde (negative longitude speed) at the exact moment. */
  retrograde: boolean;
}

export interface ExactTransitOptions {
  bodies?: readonly JournalBodyId[];
  aspects?: readonly JournalAspect[];
  /** Sampling step in days. The Moon moves at most about 15.4 degrees a day, so 0.25 day keeps it under 4 degrees. */
  stepDays?: number;
}

export const DEFAULT_STEP_DAYS = 0.25;
/** Sub-steps of a sampling interval that contains a station, so both crossings around the station are bracketed. */
export const STATION_SUBSTEPS = 48;
/** Refinement stops when the last correction is below this many days (about 0.009 s). */
const ROOT_TOLERANCE_DAYS = 1e-7;
const MAX_REFINE_ITERATIONS = 100;
/** Distances farther than this from an aspect point are never part of a crossing (skips the +-180 wrap). */
const CROSSING_LIMIT_DEG = 90;

const SWEPH_ID: Readonly<Record<string, number>> = Object.fromEntries(BODIES.map((b) => [b.name, b.id]));
const BODY_ORDER = new Map<string, number>(JOURNAL_BODIES.map((b, i) => [b, i]));
const ASPECT_ORDER = new Map<string, number>(Object.keys(JOURNAL_ASPECTS).map((a, i) => [a, i]));

/** Signed angle normalised to (-180, 180]. */
export function signedAngle(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}

/** The aspect points of one aspect angle: one for 0 and 180, two (plus and minus) for the others. */
function aspectOffsets(angle: number): number[] {
  return angle === 0 || angle === 180 ? [angle] : [angle, -angle];
}

interface AspectPoint {
  target: JournalTargetId;
  aspect: JournalAspect;
  lon: number;
}

interface Sample {
  jd: number;
  lon: number;
  speed: number;
}

function sample(jd: number, swephId: number): Sample {
  const p = calcPlanetPosition(jd, swephId);
  return { jd, lon: p.longitude, speed: p.longitudeSpeed };
}

/**
 * Samples of one body over the window: every `step` days (the last one at `endJd`), with each interval whose
 * endpoints differ in the sign of the speed (a station inside) split into STATION_SUBSTEPS parts.
 */
function sampleBody(swephId: number, startJd: number, endJd: number, step: number): Sample[] {
  // The tolerance avoids a needless sliver interval at the end; an empty window gives one sample.
  const count = Math.max(0, Math.ceil((endJd - startJd) / step - 1e-9));
  const coarse: Sample[] = [];
  for (let i = 0; i <= count; i++) {
    coarse.push(sample(i === count ? endJd : startJd + i * step, swephId));
  }
  const out: Sample[] = [coarse[0]];
  for (let i = 1; i < coarse.length; i++) {
    const a = coarse[i - 1];
    const b = coarse[i];
    if (Math.sign(a.speed) !== Math.sign(b.speed)) {
      const sub = (b.jd - a.jd) / STATION_SUBSTEPS;
      for (let k = 1; k < STATION_SUBSTEPS; k++) out.push(sample(a.jd + k * sub, swephId));
    }
    out.push(b);
  }
  return out;
}

/**
 * The root of f(jd) = signedAngle(lon(jd) - pointLon) inside [a, b], where f(a) and f(b) have opposite signs.
 * Safeguarded Newton (f' is the longitude speed) that falls back to bisection when a step would leave the bracket
 * or converges too slowly, as near a station where the speed is close to zero.
 */
function refineRoot(a: Sample, b: Sample, pointLon: number, swephId: number): Sample {
  const fa = signedAngle(a.lon - pointLon);
  const fb = signedAngle(b.lon - pointLon);
  let lo = fa < 0 ? a.jd : b.jd; // f(lo) < 0
  let hi = fa < 0 ? b.jd : a.jd; // f(hi) > 0
  let x = a.jd - (fa * (b.jd - a.jd)) / (fb - fa);
  let s = sample(x, swephId);
  let f = signedAngle(s.lon - pointLon);
  let dxOld = Math.abs(b.jd - a.jd);
  let dx = dxOld;
  for (let i = 0; i < MAX_REFINE_ITERATIONS && f !== 0; i++) {
    if (f < 0) lo = x;
    else hi = x;
    const newtonLeaves = ((x - hi) * s.speed - f) * ((x - lo) * s.speed - f) > 0;
    const newtonSlow = Math.abs(2 * f) > Math.abs(dxOld * s.speed);
    dxOld = dx;
    if (newtonLeaves || newtonSlow) {
      dx = 0.5 * (hi - lo);
      x = lo + dx;
    } else {
      dx = f / s.speed;
      x -= dx;
    }
    s = sample(x, swephId);
    f = signedAngle(s.lon - pointLon);
    if (Math.abs(dx) < ROOT_TOLERANCE_DAYS) break;
  }
  return s;
}

const normalizeLon = (deg: number) => ((deg % 360) + 360) % 360;

/** The aspect points of the targets, in target, aspect, offset order. */
function aspectPoints(targets: readonly ExactTransitTarget[], aspects: readonly JournalAspect[], fn: string): AspectPoint[] {
  const points: AspectPoint[] = [];
  for (const t of targets) {
    if (!Number.isFinite(t.lon)) throw new Error(`${fn}: invalid longitude for ${t.id}`);
    for (const aspect of aspects) {
      for (const offset of aspectOffsets(JOURNAL_ASPECTS[aspect])) {
        points.push({ target: t.id, aspect, lon: normalizeLon(t.lon + offset) });
      }
    }
  }
  return points;
}

function swephIdOf(body: JournalBodyId, fn: string): number {
  const swephId = SWEPH_ID[body];
  if (swephId === undefined) throw new Error(`${fn}: unknown body ${body}`);
  return swephId;
}

const comparePasses = (x: ExactPass, y: ExactPass) =>
  x.jd - y.jd ||
  (BODY_ORDER.get(x.body) ?? 0) - (BODY_ORDER.get(y.body) ?? 0) ||
  (ASPECT_ORDER.get(x.aspect) ?? 0) - (ASPECT_ORDER.get(y.aspect) ?? 0) ||
  x.target.localeCompare(y.target);

/** Zone of a signed distance from an aspect point: below the orb, inside it (edges included) or above it. */
function zoneOf(f: number, orb: number): -1 | 0 | 1 {
  return f < -orb ? -1 : f > orb ? 1 : 0;
}

interface Stay {
  startJd: number | null;
  endJd: number | null;
  exacts: ExactPass[];
}

/**
 * One pass over a body's samples for every aspect point: the exact passes of each point and, when `orb` is given,
 * its stays within the orb. A stay that has begun before the first sample has `startJd` null; one that has not
 * ended at the last sample has `endJd` null.
 */
function scanBody(
  body: JournalBodyId,
  points: readonly AspectPoint[],
  samples: readonly Sample[],
  swephId: number,
  orb: number | null,
): { passes: ExactPass[][]; stays: Stay[][] } {
  const passes: ExactPass[][] = points.map(() => []);
  const stays: Stay[][] = points.map(() => []);
  const open: (Stay | null)[] = points.map(() => null);
  const addPass = (k: number, s: Sample) => {
    const pass: ExactPass = { body, aspect: points[k].aspect, target: points[k].target, jd: s.jd, retrograde: s.speed < 0 };
    passes[k].push(pass);
  };

  let prev = points.map((p) => signedAngle(samples[0].lon - p.lon));
  // A pass exactly at a sample is reported once: at the first sample here, otherwise by the interval ending there.
  prev.forEach((f, k) => {
    if (f === 0) addPass(k, samples[0]);
    if (orb !== null && zoneOf(f, orb) === 0) {
      open[k] = { startJd: null, endJd: null, exacts: [] };
      stays[k].push(open[k] as Stay);
    }
  });
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const next = points.map((p) => signedAngle(b.lon - p.lon));
    for (let k = 0; k < points.length; k++) {
      const fa = prev[k];
      const fb = next[k];
      if (fb === 0) {
        addPass(k, b);
      } else if (fa !== 0 && (fa < 0) !== (fb < 0) && Math.abs(fa) < CROSSING_LIMIT_DEG && Math.abs(fb) < CROSSING_LIMIT_DEG) {
        addPass(k, refineRoot(a, b, points[k].lon, swephId));
      }
      if (orb === null || Math.abs(fa) >= CROSSING_LIMIT_DEG || Math.abs(fb) >= CROSSING_LIMIT_DEG) continue;
      // Between two samples the longitude is monotonic (a station is split into short sub-steps), so the distance
      // passes the zones in order: from below the orb through it to above it, or the other way round.
      let zone = zoneOf(fa, orb);
      const target = zoneOf(fb, orb);
      while (zone !== target) {
        const nextZone = (zone + (target > zone ? 1 : -1)) as -1 | 0 | 1;
        // The edge between the two zones: -orb between below and inside, +orb between inside and above.
        const edge = zone + nextZone < 0 ? -orb : orb;
        const jd = refineRoot(a, b, normalizeLon(points[k].lon + edge), swephId).jd;
        if (nextZone === 0) {
          open[k] = { startJd: jd, endJd: null, exacts: [] };
          stays[k].push(open[k] as Stay);
        } else if (open[k]) {
          (open[k] as Stay).endJd = jd;
          open[k] = null;
        }
        zone = nextZone;
      }
    }
    prev = next;
  }
  return { passes, stays };
}

/**
 * Every exact pass of the given transiting bodies over the aspect points of the targets in [startJd, endJd],
 * repeated passes around stations included, sorted by time.
 */
export function findExactTransits(
  targets: readonly ExactTransitTarget[],
  startJd: number,
  endJd: number,
  opts: ExactTransitOptions = {},
): ExactPass[] {
  const step = opts.stepDays ?? DEFAULT_STEP_DAYS;
  if (!Number.isFinite(startJd) || !Number.isFinite(endJd) || endJd < startJd) {
    throw new Error("findExactTransits: invalid window");
  }
  if (!(step > 0)) throw new Error("findExactTransits: stepDays must be positive");

  const bodies = opts.bodies ?? JOURNAL_BODIES;
  const aspects = opts.aspects ?? (Object.keys(JOURNAL_ASPECTS) as JournalAspect[]);
  const points = aspectPoints(targets, aspects, "findExactTransits");
  if (points.length === 0) return [];

  const passes: ExactPass[] = [];
  for (const body of bodies) {
    const swephId = swephIdOf(body, "findExactTransits");
    const samples = sampleBody(swephId, startJd, endJd, step);
    for (const list of scanBody(body, points, samples, swephId, null).passes) passes.push(...list);
  }
  return passes.sort(comparePasses);
}

// ---- Active intervals (DEC-021, DEC-023) -------------------------------------------------------------------------

/** How far around the requested window a body is searched, and its sampling step. */
export interface IntervalSearchWindow {
  /** Days searched before and after the window, so intervals that begin or end outside it keep true boundaries. */
  padDays: number;
  /** Sampling step in days; a power of two, so every window samples the same absolute grid. */
  stepDays: number;
}

/**
 * Pads above the longest stay of each body in an orb found from 1900 to 2100 (probed at 0.5 deg resolution: Sun
 * 2.5 days, Mercury 15, Venus 21, Mars 37, Jupiter 108, Saturn 154, Uranus 370, Neptune 420, Pluto 844), so every
 * interval that overlaps a window has both boundaries inside the padded search. Slow bodies use coarse steps: they
 * move under 0.3 deg a day, and a station is split into sub-steps anyway.
 */
export const INTERVAL_SEARCH: Readonly<Record<JournalBodyId, IntervalSearchWindow>> = {
  Sun: { padDays: 8, stepDays: 0.5 },
  Moon: { padDays: 2, stepDays: 0.25 },
  Mercury: { padDays: 45, stepDays: 0.5 },
  Venus: { padDays: 60, stepDays: 0.5 },
  Mars: { padDays: 90, stepDays: 0.5 },
  Jupiter: { padDays: 240, stepDays: 1 },
  Saturn: { padDays: 320, stepDays: 1 },
  Uranus: { padDays: 740, stepDays: 2 },
  Neptune: { padDays: 840, stepDays: 2 },
  Pluto: { padDays: 1100, stepDays: 2 },
};

export interface OrbInterval {
  body: JournalBodyId;
  aspect: JournalAspect;
  target: JournalTargetId;
  /** Degrees. */
  orb: number;
  /** Julian Day (UT) of entering the orb; null when the body was already inside at the start of the search. */
  startJd: number | null;
  /** Julian Day (UT) of leaving the orb; null when the body is still inside at the end of the search. */
  endJd: number | null;
  /** The exact passes of this aspect point inside the interval, by time. */
  exacts: ExactPass[];
}

export interface TransitIntervalOptions {
  bodies?: readonly JournalBodyId[];
  aspects?: readonly JournalAspect[];
  /** Per-body overrides of JOURNAL_ORBS. */
  orbs?: Partial<Record<JournalBodyId, number>>;
  /** Per-body overrides of INTERVAL_SEARCH. */
  search?: Partial<Record<JournalBodyId, IntervalSearchWindow>>;
}

export interface TransitIntervalSearch {
  /** Every exact pass in [startJd, endJd], by time; the same objects as in the intervals' `exacts`. */
  passes: ExactPass[];
  /** Every interval that overlaps [startJd, endJd], by start (open first), with all its passes even outside it. */
  intervals: OrbInterval[];
}

/**
 * The active intervals overlapping [startJd, endJd] and the exact passes inside it. Each body is searched over the
 * window widened by its pad and aligned outwards to its step grid: samples then fall on the same absolute moments
 * whatever window was asked for, so the same interval or pass gets bit-identical moments from two windows.
 * Every exact pass lies in exactly one interval of its aspect point (its distance is 0, inside the orb).
 */
export function findTransitIntervals(
  targets: readonly ExactTransitTarget[],
  startJd: number,
  endJd: number,
  opts: TransitIntervalOptions = {},
): TransitIntervalSearch {
  if (!Number.isFinite(startJd) || !Number.isFinite(endJd) || endJd < startJd) {
    throw new Error("findTransitIntervals: invalid window");
  }
  const bodies = opts.bodies ?? JOURNAL_BODIES;
  const aspects = opts.aspects ?? (Object.keys(JOURNAL_ASPECTS) as JournalAspect[]);
  const points = aspectPoints(targets, aspects, "findTransitIntervals");
  const passes: ExactPass[] = [];
  const intervals: OrbInterval[] = [];
  if (points.length === 0) return { passes, intervals };

  for (const body of bodies) {
    const swephId = swephIdOf(body, "findTransitIntervals");
    const orb = opts.orbs?.[body] ?? JOURNAL_ORBS[body];
    const { padDays, stepDays } = opts.search?.[body] ?? INTERVAL_SEARCH[body];
    if (!(orb > 0 && orb < 30)) throw new Error(`findTransitIntervals: invalid orb for ${body}`);
    if (!(stepDays > 0) || !(padDays >= 0)) throw new Error(`findTransitIntervals: invalid search for ${body}`);
    const from = Math.floor((startJd - padDays) / stepDays) * stepDays;
    const until = Math.ceil((endJd + padDays) / stepDays) * stepDays;
    const scan = scanBody(body, points, sampleBody(swephId, from, until, stepDays), swephId, orb);
    points.forEach((p, k) => {
      const stays = scan.stays[k];
      for (const pass of scan.passes[k]) {
        if (pass.jd >= startJd && pass.jd <= endJd) passes.push(pass);
        const stay = stays.find((s) => (s.startJd === null || s.startJd <= pass.jd) && (s.endJd === null || pass.jd <= s.endJd));
        stay?.exacts.push(pass);
      }
      for (const s of stays) {
        if ((s.startJd ?? -Infinity) > endJd || (s.endJd ?? Infinity) < startJd) continue;
        intervals.push({ body, aspect: p.aspect, target: p.target, orb, startJd: s.startJd, endJd: s.endJd, exacts: s.exacts });
      }
    });
  }

  intervals.sort(
    (x, y) =>
      (x.startJd ?? -Infinity) - (y.startJd ?? -Infinity) ||
      (BODY_ORDER.get(x.body) ?? 0) - (BODY_ORDER.get(y.body) ?? 0) ||
      (ASPECT_ORDER.get(x.aspect) ?? 0) - (ASPECT_ORDER.get(y.aspect) ?? 0) ||
      x.target.localeCompare(y.target),
  );
  return { passes: passes.sort(comparePasses), intervals };
}
