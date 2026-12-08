/**
 * Pure shared astronomy, stability, map zone overlay, and birthday trip
 * evaluation engine for the Global Destination Map feature (Relocation &
 * Solar Return / Birthday modes).
 *
 * No React, no Node-only APIs, no runtime dependencies — shared cleanly by
 * both the web client and Firebase Cloud Functions.
 */

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

// ---------------------------------------------------------------------------
// 1. Modes, Goals, Thresholds & Standalone Catalog Reference
// ---------------------------------------------------------------------------

/** Structural city metadata required by the destination-map engine. */
export interface CatalogCityRef {
  id: string;
  nameEn: string;
  nameRu: string;
  countryEn: string;
  countryRu: string;
  region: string;
  lat: number;
  lng: number;
  timezone: string;
  iata: string | null;
}

export type DestinationMode = "relocation" | "birthday";
export type DestinationGoal = "public-role" | "partnership" | "home-family";
export type DestinationPlanet = "Sun" | "Venus" | "Moon";
export type DestinationAngle = "MC" | "DSC" | "IC";
export type AngularBand = "inner" | "outer" | "outside";
export type IntervalStability = "all" | "partial" | "none";

export const DESTINATION_MODES: readonly DestinationMode[] = [
  "relocation",
  "birthday",
] as const;

export const DESTINATION_GOALS: readonly DestinationGoal[] = [
  "public-role",
  "partnership",
  "home-family",
] as const;

/** Inclusive inner-band angular separation threshold in degrees (REQ-001, DEC-004). */
export const INNER_BAND_THRESHOLD_DEG = 1 as const;

/** Inclusive outer-band angular separation threshold in degrees (REQ-001, DEC-004). */
export const OUTER_BAND_THRESHOLD_DEG = 3 as const;

export interface GoalRule {
  goal: DestinationGoal;
  planet: DestinationPlanet;
  angle: DestinationAngle;
  innerThresholdDeg: 1;
  outerThresholdDeg: 3;
}

export const GOAL_RULES: Record<DestinationGoal, GoalRule> = {
  "public-role": {
    goal: "public-role",
    planet: "Sun",
    angle: "MC",
    innerThresholdDeg: INNER_BAND_THRESHOLD_DEG,
    outerThresholdDeg: OUTER_BAND_THRESHOLD_DEG,
  },
  partnership: {
    goal: "partnership",
    planet: "Venus",
    angle: "DSC",
    innerThresholdDeg: INNER_BAND_THRESHOLD_DEG,
    outerThresholdDeg: OUTER_BAND_THRESHOLD_DEG,
  },
  "home-family": {
    goal: "home-family",
    planet: "Moon",
    angle: "IC",
    innerThresholdDeg: INNER_BAND_THRESHOLD_DEG,
    outerThresholdDeg: OUTER_BAND_THRESHOLD_DEG,
  },
};

/**
 * Classify an unrounded calculated shortest angular separation into bands
 * using the common inclusive thresholds (REQ-001, REQ-003, DEC-004):
 * - <= 1° -> "inner"
 * - > 1° and <= 3° -> "outer"
 * - > 3° -> "outside"
 */
export function classifyAngularBand(separationDeg: number): AngularBand {
  const absSep = Math.abs(separationDeg);
  if (absSep <= INNER_BAND_THRESHOLD_DEG) return "inner";
  if (absSep <= OUTER_BAND_THRESHOLD_DEG) return "outer";
  return "outside";
}

// ---------------------------------------------------------------------------
// 2. Angular Math, Sky Snapshot & Local Angles
// ---------------------------------------------------------------------------

/** Normalize an angle in degrees to [0, 360), turning -0 into +0. */
export function normalizeLongitudeDeg(deg: number): number {
  const remainder = deg % 360;
  return (remainder < 0 ? remainder + 360 : remainder) + 0;
}

/** Wrap a geographic longitude or angular delta into (-180, 180]. */
export function wrapLongitude180(lng: number): number {
  const shifted = normalizeLongitudeDeg(lng + 180) - 180;
  return (shifted === -180 ? 180 : shifted) + 0;
}

/** Signed shortest angular delta (aDeg - bDeg) in (-180, 180]. */
export function signedAngularDelta(aDeg: number, bDeg: number): number {
  return wrapLongitude180(aDeg - bDeg);
}

/** Shortest unsigned angular separation between two ecliptic longitudes in [0, 180]. */
export function shortestAngularSeparation(aDeg: number, bDeg: number): number {
  return Math.abs(signedAngularDelta(aDeg, bDeg));
}

/**
 * Astronomical state at a single fixed UTC instant, pre-calculated via Swiss
 * Ephemeris (sweph) on the backend so local angles can be evaluated at any
 * geographic coordinate worldwide without re-querying ephemeris files.
 */
export interface SkySnapshot {
  utc: string; // ISO 8601 UTC
  jd: number;
  gmstDeg: number; // ARMC at lng=0 from sweph
  meanObliquityDeg: number; // mean obliquity of the ecliptic from sweph
  sunLon: number;
  venusLon: number;
  moonLon: number;
}

export interface LocalAngles {
  asc: number;
  dsc: number;
  mc: number;
  ic: number;
}

/**
 * Compute exact local chart angles (ASC, DSC, MC, IC) in [0, 360) for a given
 * geographic coordinate using the same mean-obliquity ARMC convention as
 * Swiss Ephemeris (`houses_armc` with mean obliquity).
 */
export function computeLocalAngles(
  gmstDeg: number,
  meanObliquityDeg: number,
  latDeg: number,
  lngDeg: number,
): LocalAngles {
  const ramc = normalizeLongitudeDeg(gmstDeg + lngDeg) * DEG;
  const eps = meanObliquityDeg * DEG;
  const clampedLat = Math.max(-89.999999, Math.min(89.999999, latDeg));
  const phi = clampedLat * DEG;

  const mc = normalizeLongitudeDeg(
    Math.atan2(Math.sin(ramc), Math.cos(ramc) * Math.cos(eps)) * RAD,
  );
  const ic = normalizeLongitudeDeg(mc + 180);

  let asc = normalizeLongitudeDeg(
    Math.atan2(
      Math.cos(ramc),
      -(Math.sin(ramc) * Math.cos(eps) + Math.tan(phi) * Math.sin(eps)),
    ) * RAD,
  );
  // Inside the Arctic/Antarctic circles (|lat| > 90° - ε), atan2 can yield the
  // setting horizon intersection; Swiss Ephemeris keeps ASC on the rising
  // (eastern) half of the ecliptic, where 0° < (ASC - MC) mod 360° <= 180°.
  if (normalizeLongitudeDeg(asc - mc) > 180) {
    asc = normalizeLongitudeDeg(asc + 180);
  }
  const dsc = normalizeLongitudeDeg(asc + 180);

  return { asc, dsc, mc, ic };
}

/** Return the normalized ecliptic longitude of the selected goal's planet. */
export function getSnapshotPlanetLongitude(
  snapshot: SkySnapshot,
  goal: DestinationGoal,
): number {
  switch (goal) {
    case "public-role":
      return normalizeLongitudeDeg(snapshot.sunLon);
    case "partnership":
      return normalizeLongitudeDeg(snapshot.venusLon);
    case "home-family":
      return normalizeLongitudeDeg(snapshot.moonLon);
  }
}

/** Return the local chart angle longitude corresponding to the selected goal. */
export function getLocalAngleForGoal(
  angles: LocalAngles,
  goal: DestinationGoal,
): number {
  switch (goal) {
    case "public-role":
      return angles.mc;
    case "partnership":
      return angles.dsc;
    case "home-family":
      return angles.ic;
  }
}

export interface GoalSeparationMeasurement {
  separationDeg: number;
  signedDeltaDeg: number;
  planetLon: number;
  localAngleLon: number;
}

/**
 * Compute the exact unrounded shortest angular separation and signed delta
 * (planet - localAngle) for a goal at a single snapshot and coordinate.
 */
export function computeGoalSeparationAtSnapshot(
  snapshot: SkySnapshot,
  goal: DestinationGoal,
  latDeg: number,
  lngDeg: number,
): GoalSeparationMeasurement {
  const angles = computeLocalAngles(
    snapshot.gmstDeg,
    snapshot.meanObliquityDeg,
    latDeg,
    lngDeg,
  );
  const planetLon = getSnapshotPlanetLongitude(snapshot, goal);
  const localAngleLon = getLocalAngleForGoal(angles, goal);
  const signedDeltaDeg = signedAngularDelta(planetLon, localAngleLon);
  return {
    separationDeg: Math.abs(signedDeltaDeg),
    signedDeltaDeg,
    planetLon,
    localAngleLon,
  };
}

// ---------------------------------------------------------------------------
// 3. Projection, Exact Closed-Form Inverses & Zone Overlays
// ---------------------------------------------------------------------------

/** Equirectangular SVG map width matching `global-location-zones.html`. */
export const MAP_WIDTH = 720;

/** Equirectangular SVG map height matching `global-location-zones.html`. */
export const MAP_HEIGHT = 360;

/** Project geographic (lng, lat) to equirectangular 720×360 SVG coordinates. */
export function projectLngLat(
  lng: number,
  lat: number,
): { x: number; y: number } {
  return {
    x: (lng + 180) * 2,
    y: (90 - lat) * 2,
  };
}

/** Unproject equirectangular 720×360 SVG coordinates back to geographic (lng, lat). */
export function unprojectXY(
  x: number,
  y: number,
): { lng: number; lat: number } {
  return {
    lng: x / 2 - 180,
    lat: 90 - y / 2,
  };
}

/**
 * Closed-form geographic longitude in (-180, 180] where local MC equals
 * `targetMcDeg` at the given sidereal time and obliquity.
 */
export function longitudeForMc(
  gmstDeg: number,
  meanObliquityDeg: number,
  targetMcDeg: number,
): number {
  const lam = normalizeLongitudeDeg(targetMcDeg) * DEG;
  const eps = meanObliquityDeg * DEG;
  const alphaDeg =
    Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam)) * RAD;
  return wrapLongitude180(alphaDeg - gmstDeg);
}

/**
 * Closed-form geographic longitude in (-180, 180] where local IC equals
 * `targetIcDeg` at the given sidereal time and obliquity.
 */
export function longitudeForIc(
  gmstDeg: number,
  meanObliquityDeg: number,
  targetIcDeg: number,
): number {
  return longitudeForMc(
    gmstDeg,
    meanObliquityDeg,
    normalizeLongitudeDeg(targetIcDeg + 180),
  );
}

/**
 * Closed-form geographic longitude in (-180, 180] where local Descendant (DSC)
 * equals `targetDscDeg` at latitude `latDeg`, or `null` if that ecliptic degree
 * never sets at that polar latitude (circumpolar).
 */
export function longitudeForDsc(
  gmstDeg: number,
  meanObliquityDeg: number,
  latDeg: number,
  targetDscDeg: number,
): number | null {
  if (latDeg <= -90 || latDeg >= 90) {
    return null;
  }
  const lam = normalizeLongitudeDeg(targetDscDeg) * DEG;
  const eps = meanObliquityDeg * DEG;
  const phi = latDeg * DEG;

  const sinDelta = Math.sin(lam) * Math.sin(eps);
  const delta = Math.asin(Math.max(-1, Math.min(1, sinDelta)));
  const alphaDeg =
    Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam)) * RAD;
  const cosH = -Math.tan(phi) * Math.tan(delta);

  if (cosH < -1 || cosH > 1 || !Number.isFinite(cosH)) {
    return null;
  }

  const hDeg = Math.acos(cosH) * RAD;
  const ramcDeg = normalizeLongitudeDeg(alphaDeg + hDeg);
  return wrapLongitude180(ramcDeg - gmstDeg);
}

export interface GoalZoneOverlay {
  goal: DestinationGoal;
  exactPaths: string[];
  innerBandPaths: string[];
  outerBandPaths: string[];
  isUncertain: boolean;
  stableZonePaths: string[];
  partialZonePaths: string[];
  stableInnerPaths: string[];
  partialInnerPaths: string[];
  nominalCenterLng: number;
}

interface LngInterval {
  west: number;
  east: number;
}

interface RibbonRow {
  lat: number;
  west: number;
  east: number;
}

interface PointXY {
  x: number;
  y: number;
}

interface LngLatPoint {
  lng: number;
  lat: number;
}

function formatCoord(value: number): string {
  const rounded = Number(value.toFixed(3));
  return String(rounded === 0 ? 0 : rounded);
}

function clampX(x: number): number {
  return Math.max(0, Math.min(MAP_WIDTH, x));
}

function clampY(y: number): number {
  return Math.max(0, Math.min(MAP_HEIGHT, y));
}

/**
 * Normalize the snapshot set used for evaluation and overlay generation.
 * - When `sampleSnapshots` is empty or has length 1, uses `[nominalSnapshot]`.
 * - When `sampleSnapshots.length > 1`, ensures `nominalSnapshot` is present and
 *   returns snapshots ordered chronologically by Julian Day.
 */
function buildEvaluatedSnapshots(
  nominalSnapshot: SkySnapshot,
  sampleSnapshots: readonly SkySnapshot[],
): { snapshots: SkySnapshot[]; isUncertain: boolean } {
  if (sampleSnapshots.length <= 1) {
    return { snapshots: [nominalSnapshot], isUncertain: false };
  }

  const hasNominal = sampleSnapshots.some(
    (s) => Math.abs(s.jd - nominalSnapshot.jd) < 1e-9 && s.utc === nominalSnapshot.utc,
  );
  const combined = hasNominal
    ? [...sampleSnapshots]
    : [...sampleSnapshots, nominalSnapshot];

  combined.sort((a, b) => a.jd - b.jd);
  return { snapshots: combined, isUncertain: true };
}

/** Split an unwrapped longitude interval `[west, east]` into 1+ pieces inside `[-180, 180]`. */
function clipLngIntervalToGlobe(interval: LngInterval): LngInterval[] {
  if (interval.east < interval.west) return [];
  if (interval.east - interval.west >= 360 - 1e-9) {
    return [{ west: -180, east: 180 }];
  }

  const pieces: LngInterval[] = [];
  const kStart = Math.floor((-180 - interval.east) / 360);
  const kEnd = Math.ceil((180 - interval.west) / 360);
  for (let k = kStart; k <= kEnd; k++) {
    const shift = k * 360;
    const w = Math.max(-180, interval.west + shift);
    const e = Math.min(180, interval.east + shift);
    if (e - w > 1e-9) {
      pieces.push({ west: w, east: e });
    }
  }
  return mergeIntervals1D(pieces);
}

/** Merge overlapping or touching 1D intervals inside `[-180, 180]`. */
function mergeIntervals1D(intervals: readonly LngInterval[]): LngInterval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.west - b.west);
  const merged: LngInterval[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    const last = merged[merged.length - 1];
    if (curr.west <= last.east + 1e-9) {
      last.east = Math.max(last.east, curr.east);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/** Exact intersection of two sorted sets of 1D intervals inside `[-180, 180]`. */
function intersectIntervalSets1D(
  a: readonly LngInterval[],
  b: readonly LngInterval[],
): LngInterval[] {
  const result: LngInterval[] = [];
  for (const ia of a) {
    for (const ib of b) {
      const w = Math.max(ia.west, ib.west);
      const e = Math.min(ia.east, ib.east);
      if (e - w > 1e-9) {
        result.push({ west: w, east: e });
      }
    }
  }
  return mergeIntervals1D(result);
}

/** Convert 1D longitude intervals inside `[-180, 180]` to full-height SVG rectangle paths. */
function verticalIntervalsToSvgPaths(intervals: readonly LngInterval[]): string[] {
  return intervals.map(({ west, east }) => {
    const x1 = formatCoord(clampX((west + 180) * 2));
    const x2 = formatCoord(clampX((east + 180) * 2));
    return `M ${x1} 0 L ${x2} 0 L ${x2} ${MAP_HEIGHT} L ${x1} ${MAP_HEIGHT} Z`;
  });
}

/** Compute the unwrapped longitude band `[west, east]` for MC or IC at a single snapshot. */
function meridianBandForSnapshot(
  snapshot: SkySnapshot,
  goal: "public-role" | "home-family",
  thresholdDeg: number,
): LngInterval {
  const target = getSnapshotPlanetLongitude(snapshot, goal);
  const solver = goal === "public-role" ? longitudeForMc : longitudeForIc;
  const center = solver(snapshot.gmstDeg, snapshot.meanObliquityDeg, target);
  const left = solver(
    snapshot.gmstDeg,
    snapshot.meanObliquityDeg,
    target - thresholdDeg,
  );
  const right = solver(
    snapshot.gmstDeg,
    snapshot.meanObliquityDeg,
    target + thresholdDeg,
  );
  const leftU = center + signedAngularDelta(left, center);
  const rightU = center + signedAngularDelta(right, center);
  return {
    west: Math.min(leftU, center, rightU),
    east: Math.max(leftU, center, rightU),
  };
}

/**
 * Find the farthest non-null DSC longitude along `[target, target + signedOffset]`
 * when the outer endpoint becomes circumpolar at a high latitude.
 */
function bisectDscEdge(
  gmstDeg: number,
  meanObliquityDeg: number,
  latDeg: number,
  targetDeg: number,
  signedOffsetDeg: number,
): number | null {
  let lo = 0;
  let hi = signedOffsetDeg;
  let bestLng = longitudeForDsc(gmstDeg, meanObliquityDeg, latDeg, targetDeg);
  if (bestLng === null) return null;

  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    const lng = longitudeForDsc(
      gmstDeg,
      meanObliquityDeg,
      latDeg,
      targetDeg + mid,
    );
    if (lng !== null) {
      lo = mid;
      bestLng = lng;
    } else {
      hi = mid;
    }
  }
  return bestLng;
}

/**
 * Compute the unwrapped DSC longitude interval `[west, east]` centered around
 * `center` at a given latitude, or `null` if the target planet is circumpolar there.
 */
function dscBandAtLatForSnapshot(
  snapshot: SkySnapshot,
  latDeg: number,
  thresholdDeg: number,
): { center: number; west: number; east: number } | null {
  const target = snapshot.venusLon;
  const center = longitudeForDsc(
    snapshot.gmstDeg,
    snapshot.meanObliquityDeg,
    latDeg,
    target,
  );
  if (center === null) return null;

  const rawLeft =
    longitudeForDsc(
      snapshot.gmstDeg,
      snapshot.meanObliquityDeg,
      latDeg,
      target - thresholdDeg,
    ) ??
    bisectDscEdge(
      snapshot.gmstDeg,
      snapshot.meanObliquityDeg,
      latDeg,
      target,
      -thresholdDeg,
    );

  const rawRight =
    longitudeForDsc(
      snapshot.gmstDeg,
      snapshot.meanObliquityDeg,
      latDeg,
      target + thresholdDeg,
    ) ??
    bisectDscEdge(
      snapshot.gmstDeg,
      snapshot.meanObliquityDeg,
      latDeg,
      target,
      thresholdDeg,
    );

  const leftU =
    rawLeft !== null ? center + signedAngularDelta(rawLeft, center) : center;
  const rightU =
    rawRight !== null ? center + signedAngularDelta(rawRight, center) : center;

  return {
    center,
    west: Math.min(leftU, center, rightU),
    east: Math.max(leftU, center, rightU),
  };
}

/** Sutherland-Hodgman clip of a closed polygon in `(lng, lat)` space against a vertical bound. */
function clipPolygonVertical(
  polygon: readonly LngLatPoint[],
  boundLng: number,
  keepGreaterOrEqual: boolean,
): LngLatPoint[] {
  if (polygon.length === 0) return [];
  const isInside = (p: LngLatPoint): boolean =>
    keepGreaterOrEqual ? p.lng >= boundLng : p.lng <= boundLng;

  const intersect = (a: LngLatPoint, b: LngLatPoint): LngLatPoint => {
    const dx = b.lng - a.lng;
    if (Math.abs(dx) < 1e-12) {
      return { lng: boundLng, lat: a.lat };
    }
    const t = (boundLng - a.lng) / dx;
    return {
      lng: boundLng,
      lat: a.lat + t * (b.lat - a.lat),
    };
  };

  const out: LngLatPoint[] = [];
  let prev = polygon[polygon.length - 1];
  let prevIn = isInside(prev);

  for (let i = 0; i < polygon.length; i++) {
    const curr = polygon[i];
    const currIn = isInside(curr);
    if (currIn) {
      if (!prevIn) {
        out.push(intersect(prev, curr));
      }
      out.push(curr);
    } else if (prevIn) {
      out.push(intersect(prev, curr));
    }
    prev = curr;
    prevIn = currIn;
  }

  return out;
}

/** Convert a continuous unwrapped ribbon into antimeridian-safe closed SVG polygon paths. */
function ribbonToSvgPaths(rows: readonly RibbonRow[]): string[] {
  if (rows.length < 2) return [];

  let minW = Infinity;
  let maxE = -Infinity;
  for (const r of rows) {
    if (r.west < minW) minW = r.west;
    if (r.east > maxE) maxE = r.east;
  }

  const paths: string[] = [];
  const kStart = Math.floor((-180 - maxE) / 360);
  const kEnd = Math.ceil((180 - minW) / 360);

  for (let k = kStart; k <= kEnd; k++) {
    const shift = k * 360;
    if (maxE + shift <= -180 + 1e-9 || minW + shift >= 180 - 1e-9) {
      continue;
    }

    const polygon: LngLatPoint[] = [];
    for (let i = 0; i < rows.length; i++) {
      polygon.push({ lng: rows[i].west + shift, lat: rows[i].lat });
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      polygon.push({ lng: rows[i].east + shift, lat: rows[i].lat });
    }

    const clippedWest = clipPolygonVertical(polygon, -180, true);
    const clipped = clipPolygonVertical(clippedWest, 180, false);

    // Deduplicate consecutive identical vertices after clipping.
    const deduped: PointXY[] = [];
    for (const pt of clipped) {
      const projected = projectLngLat(pt.lng, pt.lat);
      const x = clampX(projected.x);
      const y = clampY(projected.y);
      const last = deduped[deduped.length - 1];
      if (!last || Math.abs(last.x - x) > 1e-6 || Math.abs(last.y - y) > 1e-6) {
        deduped.push({ x, y });
      }
    }
    if (
      deduped.length > 1 &&
      Math.abs(deduped[0].x - deduped[deduped.length - 1].x) <= 1e-6 &&
      Math.abs(deduped[0].y - deduped[deduped.length - 1].y) <= 1e-6
    ) {
      deduped.pop();
    }

    if (deduped.length < 3) continue;

    // Skip zero-area slivers.
    let twiceArea = 0;
    for (let i = 0; i < deduped.length; i++) {
      const a = deduped[i];
      const b = deduped[(i + 1) % deduped.length];
      twiceArea += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(twiceArea) < 1e-6) continue;

    const cmds = deduped.map(
      (p, idx) =>
        `${idx === 0 ? "M" : "L"} ${formatCoord(p.x)} ${formatCoord(p.y)}`,
    );
    cmds.push("Z");
    paths.push(cmds.join(" "));
  }

  return paths;
}

/** Build antimeridian-split SVG polylines for the exact 0° DSC alignment curve. */
function buildDscExactPaths(
  snapshot: SkySnapshot,
  latitudes: readonly number[],
): string[] {
  const paths: string[] = [];
  let currentRun: PointXY[] = [];
  let prevLat: number | null = null;
  let prevLng: number | null = null;

  const appendPoint = (run: PointXY[], x: number, y: number): void => {
    const cx = clampX(x);
    const cy = clampY(y);
    const last = run[run.length - 1];
    if (!last || Math.abs(last.x - cx) > 1e-6 || Math.abs(last.y - cy) > 1e-6) {
      run.push({ x: cx, y: cy });
    }
  };

  const flushRun = (): void => {
    if (currentRun.length >= 2) {
      paths.push(
        currentRun
          .map(
            (p, idx) =>
              `${idx === 0 ? "M" : "L"} ${formatCoord(p.x)} ${formatCoord(p.y)}`,
          )
          .join(" "),
      );
    }
    currentRun = [];
  };

  for (const lat of latitudes) {
    const lng = longitudeForDsc(
      snapshot.gmstDeg,
      snapshot.meanObliquityDeg,
      lat,
      snapshot.venusLon,
    );
    if (lng === null) {
      flushRun();
      prevLat = null;
      prevLng = null;
      continue;
    }

    const pt = projectLngLat(lng, lat);
    if (prevLng === null || prevLat === null) {
      appendPoint(currentRun, pt.x, pt.y);
      prevLat = lat;
      prevLng = lng;
      continue;
    }

    const unwrappedNext = prevLng + signedAngularDelta(lng, prevLng);
    if (unwrappedNext > 180) {
      const denom = unwrappedNext - prevLng;
      const t = Math.abs(denom) > 1e-12 ? (180 - prevLng) / denom : 0;
      const crossLat = prevLat + t * (lat - prevLat);
      const crossY = projectLngLat(0, crossLat).y;
      appendPoint(currentRun, MAP_WIDTH, crossY);
      flushRun();
      appendPoint(currentRun, 0, crossY);
      appendPoint(currentRun, pt.x, pt.y);
    } else if (unwrappedNext < -180) {
      const denom = unwrappedNext - prevLng;
      const t = Math.abs(denom) > 1e-12 ? (-180 - prevLng) / denom : 0;
      const crossLat = prevLat + t * (lat - prevLat);
      const crossY = projectLngLat(0, crossLat).y;
      appendPoint(currentRun, 0, crossY);
      flushRun();
      appendPoint(currentRun, MAP_WIDTH, crossY);
      appendPoint(currentRun, pt.x, pt.y);
    } else if (unwrappedNext === -180 && lng === 180) {
      appendPoint(currentRun, 0, pt.y);
      flushRun();
      appendPoint(currentRun, MAP_WIDTH, pt.y);
    } else {
      appendPoint(currentRun, pt.x, pt.y);
    }

    prevLat = lat;
    prevLng = lng;
  }

  flushRun();
  return paths;
}

/** Build SVG polygon paths for a single-snapshot DSC band (`<= thresholdDeg`). */
function buildNominalDscBandPaths(
  snapshot: SkySnapshot,
  latitudes: readonly number[],
  thresholdDeg: number,
): string[] {
  const runs: RibbonRow[][] = [];
  let current: RibbonRow[] = [];
  let prevCenter: number | null = null;

  for (const lat of latitudes) {
    const band = dscBandAtLatForSnapshot(snapshot, lat, thresholdDeg);
    if (band === null) {
      if (current.length >= 2) runs.push(current);
      current = [];
      prevCenter = null;
      continue;
    }

    let shift = 0;
    if (prevCenter !== null) {
      const unwrappedCenter =
        prevCenter + signedAngularDelta(band.center, prevCenter);
      shift = unwrappedCenter - band.center;
    }
    prevCenter = band.center + shift;
    current.push({
      lat,
      west: band.west + shift,
      east: band.east + shift,
    });
  }

  if (current.length >= 2) runs.push(current);
  return runs.flatMap((run) => ribbonToSvgPaths(run));
}

/**
 * Build union (`partial`) and intersection (`stable`) DSC ribbon SVG paths
 * across multiple chronologically ordered snapshots.
 */
function buildUncertainDscBandPaths(
  snapshots: readonly SkySnapshot[],
  latitudes: readonly number[],
  thresholdDeg: number,
): { stablePaths: string[]; partialPaths: string[] } {
  const partialRuns: RibbonRow[][] = [];
  const stableRuns: RibbonRow[][] = [];
  let currPartial: RibbonRow[] = [];
  let currStable: RibbonRow[] = [];

  let prevPartialRef: number | null = null;
  let prevStableRef: number | null = null;

  for (const lat of latitudes) {
    const validBands: Array<{ center: number; west: number; east: number }> = [];
    let allValid = true;

    for (const snap of snapshots) {
      const band = dscBandAtLatForSnapshot(snap, lat, thresholdDeg);
      if (band === null) {
        allValid = false;
      } else {
        validBands.push(band);
      }
    }

    if (validBands.length === 0) {
      if (currPartial.length >= 2) partialRuns.push(currPartial);
      if (currStable.length >= 2) stableRuns.push(currStable);
      currPartial = [];
      currStable = [];
      prevPartialRef = null;
      prevStableRef = null;
      continue;
    }

    // Unwrap chronologically across snapshots at this latitude.
    const unwrapped: Array<{ center: number; west: number; east: number }> = [];
    for (let i = 0; i < validBands.length; i++) {
      const b = validBands[i];
      let shift = 0;
      if (i === 0) {
        if (prevPartialRef !== null) {
          const refCenter =
            prevPartialRef + signedAngularDelta(b.center, prevPartialRef);
          shift = refCenter - b.center;
        }
      } else {
        const prevSnapCenter = unwrapped[i - 1].center;
        const nextCenter =
          prevSnapCenter + signedAngularDelta(b.center, prevSnapCenter);
        shift = nextCenter - b.center;
      }
      unwrapped.push({
        center: b.center + shift,
        west: b.west + shift,
        east: b.east + shift,
      });
    }

    let unionWest = Infinity;
    let unionEast = -Infinity;
    let interWest = -Infinity;
    let interEast = Infinity;
    for (const u of unwrapped) {
      if (u.west < unionWest) unionWest = u.west;
      if (u.east > unionEast) unionEast = u.east;
      if (u.west > interWest) interWest = u.west;
      if (u.east < interEast) interEast = u.east;
    }

    // Clamp full-circle unions to a 360° width to avoid redundant multi-wraps.
    if (unionEast - unionWest > 360) {
      unionEast = unionWest + 360;
    }
    prevPartialRef = unwrapped[0].center;
    currPartial.push({ lat, west: unionWest, east: unionEast });

    if (allValid && interWest <= interEast) {
      const mid = (interWest + interEast) * 0.5;
      let stableShift = 0;
      if (prevStableRef !== null) {
        const alignedMid = prevStableRef + signedAngularDelta(mid, prevStableRef);
        stableShift = alignedMid - mid;
      }
      prevStableRef = mid + stableShift;
      currStable.push({
        lat,
        west: interWest + stableShift,
        east: interEast + stableShift,
      });
    } else {
      if (currStable.length >= 2) stableRuns.push(currStable);
      currStable = [];
      prevStableRef = null;
    }
  }

  if (currPartial.length >= 2) partialRuns.push(currPartial);
  if (currStable.length >= 2) stableRuns.push(currStable);

  return {
    stablePaths: stableRuns.flatMap((run) => ribbonToSvgPaths(run)),
    partialPaths: partialRuns.flatMap((run) => ribbonToSvgPaths(run)),
  };
}

/**
 * Compute antimeridian-safe SVG zone overlay paths (exact 0° line, <=1° inner
 * band, <=3° outer band, and uncertain-interval stable/partial zones) for any
 * goal in the 720×360 equirectangular map coordinate space.
 */
export function computeGoalZoneOverlay(
  nominalSnapshot: SkySnapshot,
  sampleSnapshots: readonly SkySnapshot[],
  goal: DestinationGoal,
): GoalZoneOverlay {
  const { snapshots, isUncertain } = buildEvaluatedSnapshots(
    nominalSnapshot,
    sampleSnapshots,
  );

  if (goal === "public-role" || goal === "home-family") {
    const solver = goal === "public-role" ? longitudeForMc : longitudeForIc;
    const nominalTarget = getSnapshotPlanetLongitude(nominalSnapshot, goal);
    const nominalCenterLng = solver(
      nominalSnapshot.gmstDeg,
      nominalSnapshot.meanObliquityDeg,
      nominalTarget,
    );

    const exactX = formatCoord(clampX((nominalCenterLng + 180) * 2));
    const exactPaths = [`M ${exactX} 0 L ${exactX} ${MAP_HEIGHT}`];

    const nominalInnerPieces = clipLngIntervalToGlobe(
      meridianBandForSnapshot(nominalSnapshot, goal, INNER_BAND_THRESHOLD_DEG),
    );
    const nominalOuterPieces = clipLngIntervalToGlobe(
      meridianBandForSnapshot(nominalSnapshot, goal, OUTER_BAND_THRESHOLD_DEG),
    );

    const innerBandPaths = verticalIntervalsToSvgPaths(nominalInnerPieces);
    const outerBandPaths = verticalIntervalsToSvgPaths(nominalOuterPieces);

    if (!isUncertain) {
      return {
        goal,
        exactPaths,
        innerBandPaths,
        outerBandPaths,
        isUncertain: false,
        stableZonePaths: [],
        partialZonePaths: [],
        stableInnerPaths: [],
        partialInnerPaths: [],
        nominalCenterLng,
      };
    }

    const computeUncertainMeridian = (thresholdDeg: number) => {
      let stable: LngInterval[] = [{ west: -180, east: 180 }];
      const allPieces: LngInterval[] = [];
      for (const snap of snapshots) {
        const pieces = clipLngIntervalToGlobe(
          meridianBandForSnapshot(snap, goal, thresholdDeg),
        );
        allPieces.push(...pieces);
        stable = intersectIntervalSets1D(stable, pieces);
      }
      const partial = mergeIntervals1D(allPieces);
      return {
        stablePaths: verticalIntervalsToSvgPaths(stable),
        partialPaths: verticalIntervalsToSvgPaths(partial),
      };
    };

    const uncertainOuter = computeUncertainMeridian(OUTER_BAND_THRESHOLD_DEG);
    const uncertainInner = computeUncertainMeridian(INNER_BAND_THRESHOLD_DEG);

    return {
      goal,
      exactPaths,
      innerBandPaths,
      outerBandPaths,
      isUncertain: true,
      stableZonePaths: uncertainOuter.stablePaths,
      partialZonePaths: uncertainOuter.partialPaths,
      stableInnerPaths: uncertainInner.stablePaths,
      partialInnerPaths: uncertainInner.partialPaths,
      nominalCenterLng,
    };
  }

  // Partnership (Venus & DSC): curved bands across latitude.
  const latitudes: number[] = [];
  for (let lat = -80; lat <= 80; lat += 2) {
    latitudes.push(lat);
  }

  const nominalCenterLng =
    longitudeForDsc(
      nominalSnapshot.gmstDeg,
      nominalSnapshot.meanObliquityDeg,
      0,
      nominalSnapshot.venusLon,
    ) ?? 0;

  const exactPaths = buildDscExactPaths(nominalSnapshot, latitudes);
  const innerBandPaths = buildNominalDscBandPaths(
    nominalSnapshot,
    latitudes,
    INNER_BAND_THRESHOLD_DEG,
  );
  const outerBandPaths = buildNominalDscBandPaths(
    nominalSnapshot,
    latitudes,
    OUTER_BAND_THRESHOLD_DEG,
  );

  if (!isUncertain) {
    return {
      goal,
      exactPaths,
      innerBandPaths,
      outerBandPaths,
      isUncertain: false,
      stableZonePaths: [],
      partialZonePaths: [],
      stableInnerPaths: [],
      partialInnerPaths: [],
      nominalCenterLng,
    };
  }

  const uncertainOuter = buildUncertainDscBandPaths(
    snapshots,
    latitudes,
    OUTER_BAND_THRESHOLD_DEG,
  );
  const uncertainInner = buildUncertainDscBandPaths(
    snapshots,
    latitudes,
    INNER_BAND_THRESHOLD_DEG,
  );

  return {
    goal,
    exactPaths,
    innerBandPaths,
    outerBandPaths,
    isUncertain: true,
    stableZonePaths: uncertainOuter.stablePaths,
    partialZonePaths: uncertainOuter.partialPaths,
    stableInnerPaths: uncertainInner.stablePaths,
    partialInnerPaths: uncertainInner.partialPaths,
    nominalCenterLng,
  };
}

// ---------------------------------------------------------------------------
// 4. City Evaluation, Interval Stability & Goal Recommendations
// ---------------------------------------------------------------------------

export interface DestinationCityResult {
  cityId: string;
  nameEn: string;
  nameRu: string;
  countryEn: string;
  countryRu: string;
  region: string;
  lat: number;
  lng: number;
  timezone: string;
  iata: string | null;
  isCurrentCity?: boolean;
  nominalSeparationDeg: number;
  minSeparationDeg: number;
  maxSeparationDeg: number;
  band: AngularBand;
  innerBandStability: IntervalStability;
  matchingZoneStability: IntervalStability;
  nominalBandStability: IntervalStability;
  planetLon: number;
  localAngleLon: number;
  signedDeltaDeg: number;
}

/**
 * Evaluate a single city or geographic location for a selected goal across
 * the nominal snapshot and any uncertain birth-time sample snapshots.
 */
export function evaluateLocationForGoal(
  nominalSnapshot: SkySnapshot,
  sampleSnapshots: readonly SkySnapshot[],
  goal: DestinationGoal,
  city: CatalogCityRef,
  isCurrentCity = false,
): DestinationCityResult {
  const { snapshots } = buildEvaluatedSnapshots(
    nominalSnapshot,
    sampleSnapshots,
  );

  const nominal = computeGoalSeparationAtSnapshot(
    nominalSnapshot,
    goal,
    city.lat,
    city.lng,
  );

  let minSep = nominal.separationDeg;
  let maxSep = nominal.separationDeg;

  for (const snap of snapshots) {
    const sep = computeGoalSeparationAtSnapshot(
      snap,
      goal,
      city.lat,
      city.lng,
    ).separationDeg;
    if (sep < minSep) minSep = sep;
    if (sep > maxSep) maxSep = sep;
  }

  const band = classifyAngularBand(nominal.separationDeg);

  const innerBandStability: IntervalStability =
    maxSep <= INNER_BAND_THRESHOLD_DEG
      ? "all"
      : minSep <= INNER_BAND_THRESHOLD_DEG
        ? "partial"
        : "none";

  const matchingZoneStability: IntervalStability =
    maxSep <= OUTER_BAND_THRESHOLD_DEG
      ? "all"
      : minSep <= OUTER_BAND_THRESHOLD_DEG
        ? "partial"
        : "none";

  let nominalBandStability: IntervalStability;
  if (band === "inner") {
    nominalBandStability = maxSep <= INNER_BAND_THRESHOLD_DEG ? "all" : "partial";
  } else if (band === "outer") {
    nominalBandStability =
      minSep > INNER_BAND_THRESHOLD_DEG && maxSep <= OUTER_BAND_THRESHOLD_DEG
        ? "all"
        : "partial";
  } else {
    nominalBandStability = minSep > OUTER_BAND_THRESHOLD_DEG ? "all" : "partial";
  }

  return {
    cityId: city.id,
    nameEn: city.nameEn,
    nameRu: city.nameRu,
    countryEn: city.countryEn,
    countryRu: city.countryRu,
    region: city.region,
    lat: city.lat,
    lng: city.lng,
    timezone: city.timezone,
    iata: city.iata,
    isCurrentCity,
    nominalSeparationDeg: nominal.separationDeg,
    minSeparationDeg: minSep,
    maxSeparationDeg: maxSep,
    band,
    innerBandStability,
    matchingZoneStability,
    nominalBandStability,
    planetLon: nominal.planetLon,
    localAngleLon: nominal.localAngleLon,
    signedDeltaDeg: nominal.signedDeltaDeg,
  };
}

/** Evaluate an entire city catalog for a selected goal and snapshot set. */
export function evaluateCatalogForGoal(
  nominalSnapshot: SkySnapshot,
  sampleSnapshots: readonly SkySnapshot[],
  goal: DestinationGoal,
  cities: readonly CatalogCityRef[],
): DestinationCityResult[] {
  return cities.map((city) =>
    evaluateLocationForGoal(nominalSnapshot, sampleSnapshots, goal, city, false),
  );
}

export interface BuildRecommendationsOptions {
  region?: string;
  stableOnly?: boolean;
  tripResultsByCityId?: Record<string, TripEvaluationResult>;
  tripFilterActive?: boolean;
}

const STABILITY_ORDER: Record<IntervalStability, number> = {
  all: 0,
  partial: 1,
  none: 2,
};

const BAND_ORDER: Record<AngularBand, number> = {
  inner: 0,
  outer: 1,
  outside: 2,
};

const TRIP_STATUS_ORDER: Record<TripMatchStatus, number> = {
  confirmed: 0,
  conditional: 1,
  unverified: 2,
  ineligible: 3,
};

/**
 * Build filtered and ranked goal-based recommendations (REQ-001 AC7,
 * REQ-003 AC5, REQ-005, DEC-005, DEC-010).
 *
 * Always excludes cities outside the matching zones across the entire interval
 * (`matchingZoneStability === "none"`).
 */
export function buildGoalRecommendations(
  results: readonly DestinationCityResult[],
  options: BuildRecommendationsOptions = {},
): DestinationCityResult[] {
  const { region, stableOnly, tripResultsByCityId, tripFilterActive } = options;

  const filtered = results.filter((city) => {
    if (city.matchingZoneStability === "none") return false;
    if (region && region !== "all" && city.region !== region) return false;
    if (stableOnly && city.matchingZoneStability !== "all") return false;
    if (tripFilterActive) {
      const trip = tripResultsByCityId?.[city.cityId];
      if (!trip || !trip.qualifies) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (tripFilterActive && tripResultsByCityId) {
      const statusA = tripResultsByCityId[a.cityId]?.status ?? "ineligible";
      const statusB = tripResultsByCityId[b.cityId]?.status ?? "ineligible";
      const tripDiff = TRIP_STATUS_ORDER[statusA] - TRIP_STATUS_ORDER[statusB];
      if (tripDiff !== 0) return tripDiff;
    }

    const matchStabDiff =
      STABILITY_ORDER[a.matchingZoneStability] -
      STABILITY_ORDER[b.matchingZoneStability];
    if (matchStabDiff !== 0) return matchStabDiff;

    const innerStabDiff =
      STABILITY_ORDER[a.innerBandStability] -
      STABILITY_ORDER[b.innerBandStability];
    if (innerStabDiff !== 0) return innerStabDiff;

    const bandDiff = BAND_ORDER[a.band] - BAND_ORDER[b.band];
    if (bandDiff !== 0) return bandDiff;

    const nomDiff = a.nominalSeparationDeg - b.nominalSeparationDeg;
    if (nomDiff !== 0) return nomDiff;

    const minDiff = a.minSeparationDeg - b.minSeparationDeg;
    if (minDiff !== 0) return minDiff;

    return a.nameEn.localeCompare(b.nameEn, "en");
  });
}

// ---------------------------------------------------------------------------
// 5. Birthday One-Way Trip Verification Rules (REQ-005, DEC-003/006/007/008)
// ---------------------------------------------------------------------------

export type TripCurrency = "USD" | "EUR" | "GBP";

export type TripMissingData =
  | "provider"
  | "origin_airport"
  | "destination_airport"
  | "schedule"
  | "fare";

export type TripMatchStatus =
  | "confirmed"
  | "conditional"
  | "ineligible"
  | "unverified";

export type TripEvaluationReason =
  | "qualifying_confirmed"
  | "qualifying_conditional"
  | "missing_provider"
  | "missing_origin_airport"
  | "missing_destination_airport"
  | "incomplete_itinerary_data"
  | "no_itineraries_found"
  | "outside_departure_range"
  | "arrives_at_or_after_return"
  | "over_budget"
  | "currency_mismatch";

export interface CandidateOneWayItinerary {
  id: string;
  originAirport?: string | null;
  destinationAirport?: string | null;
  departureDate?: string | null; // YYYY-MM-DD local date
  departureLocal?: string | null; // Local ISO date-time string
  departureUtc?: string | null; // ISO 8601 UTC
  arrivalLocal?: string | null; // Local ISO date-time string at destination
  arrivalUtc?: string | null; // ISO 8601 UTC
  fareAmount?: number | null;
  fareCurrency?: string | null;
  available?: boolean;
  carrierCode?: string | null;
  stops?: number | null;
  /**
   * Optional return-leg fare metadata. Per DEC-006 / REQ-005 AC10, return legs
   * are never included in the one-way budget check.
   */
  returnLegFareAmount?: number | null;
}

export interface TripEvaluationInput {
  departureDateFrom: string; // YYYY-MM-DD inclusive
  departureDateTo: string; // YYYY-MM-DD inclusive
  maxBudget: number;
  currency: TripCurrency;
  nominalSolarReturnUtc: string; // ISO 8601 UTC
  isBirthTimeUncertain: boolean;
  solarReturnWindowStartUtc?: string | null; // ISO 8601 UTC
  itineraries: readonly CandidateOneWayItinerary[];
  providerMissingData?: readonly TripMissingData[];
  checkedAtUtc?: string;
}

export interface TripEvaluationResult {
  status: TripMatchStatus;
  qualifies: boolean;
  bestItinerary: CandidateOneWayItinerary | null;
  missingData: TripMissingData[];
  reason: TripEvaluationReason;
  checkedAtUtc: string;
}

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

function extractDepartureDate(itinerary: CandidateOneWayItinerary): string | null {
  for (const candidate of [
    itinerary.departureDate,
    itinerary.departureLocal,
    itinerary.departureUtc,
  ]) {
    if (typeof candidate === "string" && ISO_DATE_PREFIX_RE.test(candidate)) {
      return candidate.slice(0, 10);
    }
  }
  return null;
}

function parseUtcMs(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Evaluate candidate one-way itineraries for a Birthday destination against
 * REQ-005, DEC-003, DEC-006, DEC-007, and DEC-008:
 * - Schedule and available one-way fare must belong to the same itinerary.
 * - Departure date must fall within `[departureDateFrom, departureDateTo]`.
 * - One-way fare must match `currency` and be `<= maxBudget` (return legs ignored).
 * - Scheduled arrival must be STRICTLY before `nominalSolarReturnUtc`.
 * - Confirmed vs conditional classification follows DEC-007.
 * - Missing provider/airport/schedule/fare data yields `"unverified"`.
 */
export function evaluateOneWayItineraries(
  input: TripEvaluationInput,
): TripEvaluationResult {
  const checkedAtUtc = input.checkedAtUtc ?? new Date().toISOString();

  const providerMissing = Array.from(new Set(input.providerMissingData ?? []));
  if (providerMissing.length > 0) {
    let reason: TripEvaluationReason = "incomplete_itinerary_data";
    if (providerMissing.includes("provider")) {
      reason = "missing_provider";
    } else if (providerMissing.includes("origin_airport")) {
      reason = "missing_origin_airport";
    } else if (providerMissing.includes("destination_airport")) {
      reason = "missing_destination_airport";
    }
    return {
      status: "unverified",
      qualifies: false,
      bestItinerary: null,
      missingData: providerMissing,
      reason,
      checkedAtUtc,
    };
  }

  const nominalReturnMs = parseUtcMs(input.nominalSolarReturnUtc);
  if (nominalReturnMs === null) {
    return {
      status: "unverified",
      qualifies: false,
      bestItinerary: null,
      missingData: ["schedule"],
      reason: "incomplete_itinerary_data",
      checkedAtUtc,
    };
  }

  const windowStartMs = parseUtcMs(input.solarReturnWindowStartUtc);

  let missingSchedule = false;
  let missingFare = false;
  let sawOutsideRange = false;
  let sawTooLate = false;
  let sawOverBudget = false;
  let sawCurrencyMismatch = false;

  interface QualifyingCandidate {
    itinerary: CandidateOneWayItinerary;
    status: "confirmed" | "conditional";
    fareAmount: number;
    arrivalMs: number;
  }

  const qualifying: QualifyingCandidate[] = [];

  for (const itinerary of input.itineraries) {
    const depDate = extractDepartureDate(itinerary);
    const arrivalMs = parseUtcMs(itinerary.arrivalUtc);
    const hasSchedule = depDate !== null && arrivalMs !== null;

    const hasAvailableFare =
      itinerary.available === true &&
      typeof itinerary.fareAmount === "number" &&
      Number.isFinite(itinerary.fareAmount) &&
      itinerary.fareAmount >= 0 &&
      typeof itinerary.fareCurrency === "string" &&
      itinerary.fareCurrency.trim().length > 0;

    if (!hasSchedule || !hasAvailableFare) {
      if (!hasSchedule) missingSchedule = true;
      if (!hasAvailableFare) missingFare = true;
      continue;
    }

    if (
      depDate < input.departureDateFrom ||
      depDate > input.departureDateTo
    ) {
      sawOutsideRange = true;
      continue;
    }

    // REQ-005 AC6 / DEC-007: arrival at or after nominal solar return does NOT qualify.
    if (arrivalMs >= nominalReturnMs) {
      sawTooLate = true;
      continue;
    }

    if (
      itinerary.fareCurrency!.trim().toUpperCase() !==
      input.currency.toUpperCase()
    ) {
      sawCurrencyMismatch = true;
      continue;
    }

    // DEC-006 / REQ-005 AC10: one-way fare only, inclusive <= maxBudget.
    const fareAmount = itinerary.fareAmount!;
    if (fareAmount > input.maxBudget) {
      sawOverBudget = true;
      continue;
    }

    // REQ-005 AC7-AC9 / DEC-007: confirmed vs conditional classification.
    let status: "confirmed" | "conditional";
    if (!input.isBirthTimeUncertain) {
      status = "confirmed";
    } else if (windowStartMs !== null && arrivalMs < windowStartMs) {
      status = "confirmed";
    } else {
      status = "conditional";
    }

    qualifying.push({
      itinerary,
      status,
      fareAmount,
      arrivalMs,
    });
  }

  if (qualifying.length > 0) {
    qualifying.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "confirmed" ? -1 : 1;
      }
      if (a.fareAmount !== b.fareAmount) {
        return a.fareAmount - b.fareAmount;
      }
      return a.arrivalMs - b.arrivalMs;
    });

    const best = qualifying[0];
    return {
      status: best.status,
      qualifies: true,
      bestItinerary: best.itinerary,
      missingData: [],
      reason:
        best.status === "confirmed"
          ? "qualifying_confirmed"
          : "qualifying_conditional",
      checkedAtUtc,
    };
  }

  if (missingSchedule || missingFare) {
    const missingData: TripMissingData[] = [];
    if (missingSchedule) missingData.push("schedule");
    if (missingFare) missingData.push("fare");
    return {
      status: "unverified",
      qualifies: false,
      bestItinerary: null,
      missingData,
      reason: "incomplete_itinerary_data",
      checkedAtUtc,
    };
  }

  let reason: TripEvaluationReason = "no_itineraries_found";
  if (input.itineraries.length > 0) {
    if (sawOverBudget) {
      reason = "over_budget";
    } else if (sawCurrencyMismatch) {
      reason = "currency_mismatch";
    } else if (sawTooLate) {
      reason = "arrives_at_or_after_return";
    } else if (sawOutsideRange) {
      reason = "outside_departure_range";
    }
  }

  return {
    status: "ineligible",
    qualifies: false,
    bestItinerary: null,
    missingData: [],
    reason,
    checkedAtUtc,
  };
}

// ---------------------------------------------------------------------------
// 6. Locale-Aware Local Date/Time Formatting
// ---------------------------------------------------------------------------

/**
 * Format a UTC ISO timestamp in a destination city's IANA time zone for EN or RU.
 * Falls back safely to UTC if the time zone identifier is invalid.
 */
export function formatLocalDateTime(
  utcIso: string,
  timeZone: string,
  lang: "en" | "ru",
): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) {
    return utcIso;
  }

  const locale = lang === "ru" ? "ru-RU" : "en-US";
  const baseOptions: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  };

  try {
    return new Intl.DateTimeFormat(locale, {
      ...baseOptions,
      timeZone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, {
      ...baseOptions,
      timeZone: "UTC",
    }).format(date);
  }
}
