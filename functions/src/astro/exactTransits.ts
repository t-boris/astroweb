import { BODIES } from "./constants";
import { calcPlanetPosition } from "./ephemeris";
import {
  JOURNAL_ASPECTS,
  JOURNAL_BODIES,
  type JournalAspect,
  type JournalBodyId,
  type JournalTargetId,
} from "../types/journal";

/**
 * Exact transit-to-natal aspects (docs/features/personal-turning-points-and-transit-journal, DEC-003, DEC-015).
 *
 * A pass is exact when the transiting body's ecliptic longitude equals an aspect point of a natal target: the natal
 * longitude plus 0 (conjunction) or 180 (opposition), or plus and minus 60 (sextile), 90 (square) and 120 (trine).
 * Every body is sampled once per step for all targets; a sign change of the signed distance to a point between two
 * samples brackets a pass, which is then refined to well under one second of time.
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
  const points: AspectPoint[] = [];
  for (const t of targets) {
    if (!Number.isFinite(t.lon)) throw new Error(`findExactTransits: invalid longitude for ${t.id}`);
    for (const aspect of aspects) {
      for (const offset of aspectOffsets(JOURNAL_ASPECTS[aspect])) {
        points.push({ target: t.id, aspect, lon: (((t.lon + offset) % 360) + 360) % 360 });
      }
    }
  }
  if (points.length === 0) return [];

  const passes: ExactPass[] = [];
  const add = (body: JournalBodyId, p: AspectPoint, s: Sample) =>
    passes.push({ body, aspect: p.aspect, target: p.target, jd: s.jd, retrograde: s.speed < 0 });

  for (const body of bodies) {
    const swephId = SWEPH_ID[body];
    if (swephId === undefined) throw new Error(`findExactTransits: unknown body ${body}`);
    const samples = sampleBody(swephId, startJd, endJd, step);
    let prev = points.map((p) => signedAngle(samples[0].lon - p.lon));
    // A pass exactly at a sample is reported once: at the first sample here, otherwise by the interval ending there.
    prev.forEach((f, k) => {
      if (f === 0) add(body, points[k], samples[0]);
    });
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      const next = points.map((p) => signedAngle(b.lon - p.lon));
      for (let k = 0; k < points.length; k++) {
        const fa = prev[k];
        const fb = next[k];
        if (fb === 0) {
          add(body, points[k], b);
        } else if (fa !== 0 && (fa < 0) !== (fb < 0) && Math.abs(fa) < CROSSING_LIMIT_DEG && Math.abs(fb) < CROSSING_LIMIT_DEG) {
          add(body, points[k], refineRoot(a, b, points[k].lon, swephId));
        }
      }
      prev = next;
    }
  }

  return passes.sort(
    (x, y) =>
      x.jd - y.jd ||
      (BODY_ORDER.get(x.body) ?? 0) - (BODY_ORDER.get(y.body) ?? 0) ||
      (ASPECT_ORDER.get(x.aspect) ?? 0) - (ASPECT_ORDER.get(y.aspect) ?? 0) ||
      x.target.localeCompare(y.target),
  );
}
