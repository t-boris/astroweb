/**
 * Pure astronomical and 3D-to-2D projection engine for the Birth Sky to Natal Wheel
 * feature. Computes each planet's and angle's local horizontal position (altitude,
 * azimuth, 3D East-North-Up unit vector) from the chart's birth instant, coordinates
 * and Midheaven, and continuously projects the translucent celestial globe into the
 * exact 2D natal wheel geometry across all house systems (Placidus, Koch, Whole Sign).
 *
 * Zero React, DOM, Node, or external runtime dependencies.
 */
import type { ChartAngles, ChartResult } from "./types";
import { CHART_LAYOUT, ZODIAC_SIGNS } from "./constants";
import {
  DEG_TO_RAD,
  eclipticToSvgAngle,
  normalizeDegrees,
  polarToCartesian,
  signedAngleDelta,
} from "./chartMath";
import {
  getAngles,
  getHouseSystemInfo,
  getPositions,
  isTimeEstimated,
  wheelRotation,
} from "./positions";
import {
  angleEntries,
  placePoints,
  signGlyph,
  type AngleEntry,
  type PlacedPoint,
  type Point2D,
} from "./wheelLayout";

const RAD_TO_DEG = 180 / Math.PI;
const HORIZON_EPS = 1e-7;
const CIRCLE_SAMPLES = 72;
const HALF_CIRCLE_STEPS = 36;
const ALTITUDE_RING_DEGREES = [30, 60, -30, -60] as const;
const ASC_TANGENT_SPAN_DEG = 10;
const WHEEL_ZODIAC_RADIUS = (CHART_LAYOUT.signInner + CHART_LAYOUT.outerRadius) / 2;

/** Radius of the projected celestial globe in SVG viewBox units (matches the natal wheel planet ring). */
export const BIRTH_SKY_RADIUS = CHART_LAYOUT.planetRadius;

/** Default 3D overview camera facing North with a gentle upward elevation. */
export const OVERVIEW_CAMERA: SkyCameraAngles = { azimuthDeg: 0, pitchDeg: 18 };

/** Default elevation pitch (degrees) when focusing on the eastern horizon (Ascendant crossing). */
export const EASTERN_HORIZON_PITCH_DEG = 10;

// ---------------------------------------------------------------------------------------------
// Core 3D & camera types
// ---------------------------------------------------------------------------------------------

/** 3D unit vector in the local horizontal frame: x = East, y = North, z = Up (Zenith). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Right-handed orthonormal camera basis (right × up = front, det = +1). */
export interface CameraBasis {
  right: Vec3;
  up: Vec3;
  front: Vec3;
}

/** Unit quaternion representing a 3D orientation in SO(3). */
export interface Quaternion {
  w: number;
  x: number;
  y: number;
  z: number;
}

/** Camera viewing angles on the celestial globe (azimuth clockwise from North, pitch upward). */
export interface SkyCameraAngles {
  azimuthDeg: number;
  pitchDeg: number;
}

export type CompassBearing = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

export interface HorizontalPosition {
  vec: Vec3;
  altitudeDeg: number;
  azimuthDeg: number;
  belowHorizon: boolean;
}

export interface BirthSkyPoint extends PlacedPoint {
  vec: Vec3;
  altitudeDeg: number;
  azimuthDeg: number;
  belowHorizon: boolean;
  wheelAngleDeg: number;
  wheelDisplayAngleDeg: number;
}

export interface BirthSkyAngle extends AngleEntry {
  vec: Vec3;
  altitudeDeg: number;
  azimuthDeg: number;
  belowHorizon: boolean;
  wheelAngleDeg: number;
}

export interface BirthSkyModel {
  utc: string;
  lat: number;
  lng: number;
  timezone: string;
  houseSystem: ChartResult["meta"]["houseSystem"];
  rotation: number;
  ramcDeg: number;
  obliquityDeg: number;
  angles: ChartAngles;
  skyAngles: BirthSkyAngle[];
  skyPoints: BirthSkyPoint[];
  ascHorizon: HorizontalPosition;
  dscHorizon: HorizontalPosition;
  overviewCamera: SkyCameraAngles;
  easternHorizonCamera: SkyCameraAngles;
  wheelCamera: CameraBasis;
}

export interface ProjectedPoint3D {
  x: number;
  y: number;
  depth: number;
}

export interface ProjectedSkyPoint {
  point: BirthSkyPoint;
  x: number;
  y: number;
  depth: number;
  horizonFoot: ProjectedPoint3D;
  wheelTarget: Point2D;
  exactWheelTarget: Point2D;
}

export interface ProjectedSkyAngle {
  angle: BirthSkyAngle;
  x: number;
  y: number;
  depth: number;
  wheelTarget: Point2D;
}

export interface ProjectedZodiacMarker {
  sign: string;
  glyph: string;
  midLon: number;
  x: number;
  y: number;
  depth: number;
  belowHorizon: boolean;
}

export type ProjectedCardinalId = "N" | "E" | "S" | "W" | "Z" | "Nadir";

export interface ProjectedCardinal {
  id: ProjectedCardinalId;
  x: number;
  y: number;
  depth: number;
}

export interface ProjectedAltitudeRing {
  altitudeDeg: number;
  belowHorizon: boolean;
  points: ProjectedPoint3D[];
}

export interface AscCrossingGeometry {
  point: ProjectedPoint3D;
  tangentStart: Point2D;
  tangentEnd: Point2D;
  azimuthDeg: number;
  altitudeDeg: number;
  lon: number;
}

export interface ProjectBirthSkyOptions {
  morph: number;
  cameraAzimuthDeg?: number;
  cameraPitchDeg?: number;
  radius?: number;
}

export interface BirthSkyFrame {
  morph: number;
  radius: number;
  cx: number;
  cy: number;
  basis: CameraBasis;
  skyGuideOpacity: number;
  wheelOpacity: number;
  horizonRing: ProjectedPoint3D[];
  horizonAxisStart: Point2D;
  horizonAxisEnd: Point2D;
  horizonAxisWheelStart: Point2D;
  horizonAxisWheelEnd: Point2D;
  eclipticAbove: ProjectedPoint3D[][];
  eclipticBelow: ProjectedPoint3D[][];
  eclipticFull: ProjectedPoint3D[];
  zodiacMarkers: ProjectedZodiacMarker[];
  altitudeRings: ProjectedAltitudeRing[];
  meridianArc: ProjectedPoint3D[];
  cardinals: ProjectedCardinal[];
  angles: ProjectedSkyAngle[];
  ascCrossing: AscCrossingGeometry;
  points: ProjectedSkyPoint[];
}

// ---------------------------------------------------------------------------------------------
// Internal math helpers
// ---------------------------------------------------------------------------------------------

const ZENITH: Vec3 = { x: 0, y: 0, z: 1 };

const CARDINAL_VECTORS: ReadonlyArray<{ id: ProjectedCardinalId; vec: Vec3 }> = [
  { id: "N", vec: { x: 0, y: 1, z: 0 } },
  { id: "E", vec: { x: 1, y: 0, z: 0 } },
  { id: "S", vec: { x: 0, y: -1, z: 0 } },
  { id: "W", vec: { x: -1, y: 0, z: 0 } },
  { id: "Z", vec: { x: 0, y: 0, z: 1 } },
  { id: "Nadir", vec: { x: 0, y: 0, z: -1 } },
];

const COMPASS_BEARINGS: readonly CompassBearing[] = [
  "N",
  "NE",
  "E",
  "SE",
  "S",
  "SW",
  "W",
  "NW",
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len === 0) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function normalizeQuaternion(q: Quaternion): Quaternion {
  const len = Math.hypot(q.w, q.x, q.y, q.z);
  if (len === 0) return { w: 1, x: 0, y: 0, z: 0 };
  return { w: q.w / len, x: q.x / len, y: q.y / len, z: q.z / len };
}

function projectVec3(
  v: Vec3,
  basis: CameraBasis,
  cx: number,
  cy: number,
  radius: number,
): ProjectedPoint3D {
  return {
    x: cx + radius * dotVec3(v, basis.right),
    y: cy - radius * dotVec3(v, basis.up),
    depth: dotVec3(v, basis.front),
  };
}

// ---------------------------------------------------------------------------------------------
// 1. Availability
// ---------------------------------------------------------------------------------------------

/**
 * Returns true when a chart carries an exact birth time, valid angles, valid geographic
 * coordinates and a parseable UTC timestamp so the real local sky can be reconstructed.
 */
export function isBirthSkyAvailable(chart: ChartResult | null | undefined): boolean {
  if (!chart) return false;
  if (isTimeEstimated(chart)) return false;
  const angles = getAngles(chart);
  if (angles === null) return false;
  if (
    !Number.isFinite(angles.asc) ||
    !Number.isFinite(angles.dsc) ||
    !Number.isFinite(angles.mc) ||
    !Number.isFinite(angles.ic)
  ) {
    return false;
  }
  const ctx = chart.context;
  if (ctx === undefined) return false;
  if (!Number.isFinite(ctx.lat) || !Number.isFinite(ctx.lng)) return false;
  if (Math.abs(ctx.lat) > 90 || Math.abs(ctx.lng) > 180) return false;
  if (!Number.isFinite(Date.parse(ctx.utc))) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------
// 2. 3D camera basis & quaternion SLERP
// ---------------------------------------------------------------------------------------------

/**
 * Construct a right-handed orthonormal camera basis looking inward at the translucent
 * celestial globe from outside, facing compass `azimuthDeg` (0 = N, 90 = E, 180 = S, 270 = W)
 * elevated by `pitchDeg`.
 *
 * At azimuth 0, pitch 0: North (0,1,0) is front, Zenith (0,0,1) is up, East (1,0,0) is left,
 * West (-1,0,0) is right, and right × up = front (det = +1).
 */
export function makeSkyCamera(azimuthDeg: number, pitchDeg: number): CameraBasis {
  const az = azimuthDeg * DEG_TO_RAD;
  const pitch = pitchDeg * DEG_TO_RAD;
  const sinAz = Math.sin(az);
  const cosAz = Math.cos(az);
  const sinPitch = Math.sin(pitch);
  const cosPitch = Math.cos(pitch);

  const front0: Vec3 = { x: sinAz, y: cosAz, z: 0 };
  const right: Vec3 = { x: -cosAz, y: sinAz, z: 0 };
  const front: Vec3 = {
    x: cosPitch * front0.x,
    y: cosPitch * front0.y,
    z: sinPitch,
  };
  const up: Vec3 = {
    x: -sinPitch * front0.x,
    y: -sinPitch * front0.y,
    z: cosPitch,
  };

  return { right, up, front };
}

/**
 * Convert a right-handed orthonormal CameraBasis (columns = right, up, front) to a unit
 * quaternion using Shepperd's numerically stable method.
 */
export function basisToQuaternion(basis: CameraBasis): Quaternion {
  const m00 = basis.right.x;
  const m01 = basis.up.x;
  const m02 = basis.front.x;
  const m10 = basis.right.y;
  const m11 = basis.up.y;
  const m12 = basis.front.y;
  const m20 = basis.right.z;
  const m21 = basis.up.z;
  const m22 = basis.front.z;

  const trace = m00 + m11 + m22;
  let w: number;
  let x: number;
  let y: number;
  let z: number;

  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }

  return normalizeQuaternion({ w, x, y, z });
}

/**
 * Shortest-path spherical linear interpolation between two quaternions.
 * Falls back to normalized linear interpolation when the quaternions are nearly identical
 * to prevent division by zero or NaN from acos.
 */
export function slerpQuaternion(a: Quaternion, b: Quaternion, t: number): Quaternion {
  const qa = normalizeQuaternion(a);
  const qb = normalizeQuaternion(b);
  const u = clamp(t, 0, 1);

  let dot = qa.w * qb.w + qa.x * qb.x + qa.y * qb.y + qa.z * qb.z;
  let bw = qb.w;
  let bx = qb.x;
  let by = qb.y;
  let bz = qb.z;

  if (dot < 0) {
    dot = -dot;
    bw = -bw;
    bx = -bx;
    by = -by;
    bz = -bz;
  }

  dot = Math.min(1, dot);

  if (dot > 0.999995) {
    return normalizeQuaternion({
      w: qa.w + (bw - qa.w) * u,
      x: qa.x + (bx - qa.x) * u,
      y: qa.y + (by - qa.y) * u,
      z: qa.z + (bz - qa.z) * u,
    });
  }

  const theta0 = Math.acos(dot);
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.sin((1 - u) * theta0) / sinTheta0;
  const s1 = Math.sin(u * theta0) / sinTheta0;

  return normalizeQuaternion({
    w: s0 * qa.w + s1 * bw,
    x: s0 * qa.x + s1 * bx,
    y: s0 * qa.y + s1 * by,
    z: s0 * qa.z + s1 * bz,
  });
}

/** Convert a unit quaternion back to an exact right-handed orthonormal CameraBasis (det = +1). */
export function quaternionToBasis(q: Quaternion): CameraBasis {
  const { w, x, y, z } = normalizeQuaternion(q);
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  return {
    right: {
      x: 1 - 2 * (yy + zz),
      y: 2 * (xy + wz),
      z: 2 * (xz - wy),
    },
    up: {
      x: 2 * (xy - wz),
      y: 1 - 2 * (xx + zz),
      z: 2 * (yz + wx),
    },
    front: {
      x: 2 * (xz + wy),
      y: 2 * (yz - wx),
      z: 1 - 2 * (xx + yy),
    },
  };
}

/** Smoothly interpolate two right-handed camera bases via shortest-path quaternion SLERP. */
export function interpolateCameraBasis(
  from: CameraBasis,
  to: CameraBasis,
  t: number,
): CameraBasis {
  const u = clamp(t, 0, 1);
  if (u <= 0) return from;
  if (u >= 1) return to;
  return quaternionToBasis(slerpQuaternion(basisToQuaternion(from), basisToQuaternion(to), u));
}

// ---------------------------------------------------------------------------------------------
// 3. Astronomical Ecliptic <-> Local Horizontal conversion
// ---------------------------------------------------------------------------------------------

/** Convert an ISO-8601 UTC timestamp string to Julian Day (UT). */
export function utcToJulianDay(utcIso: string): number {
  return Date.parse(utcIso) / 86400000 + 2440587.5;
}

/** Mean obliquity of the ecliptic in degrees (IAU 1976 polynomial). */
export function meanObliquityDeg(jd: number): number {
  const T = (jd - 2451545.0) / 36525.0;
  return (
    23 +
    26 / 60 +
    (21.448 - 46.815 * T - 0.00059 * T * T + 0.001813 * T * T * T) / 3600
  );
}

/**
 * Recover the Right Ascension of the Midheaven (ARMC / Local Sidereal Time) in degrees
 * from the Midheaven ecliptic longitude and mean obliquity.
 */
export function deriveRamcDeg(mcLonDeg: number, obliquityDeg: number): number {
  const mcRad = mcLonDeg * DEG_TO_RAD;
  const eps = obliquityDeg * DEG_TO_RAD;
  return normalizeDegrees(Math.atan2(Math.sin(mcRad) * Math.cos(eps), Math.cos(mcRad)) * RAD_TO_DEG);
}

/**
 * Convert an ecliptic longitude (beta = 0) into local horizontal coordinates (East-North-Up
 * unit vector, altitude in [-90, 90] deg, compass azimuth in [0, 360) deg, belowHorizon flag).
 */
export function eclipticToHorizontal(
  lonDeg: number,
  ramcDeg: number,
  obliquityDeg: number,
  latDeg: number,
): HorizontalPosition {
  const lon = lonDeg * DEG_TO_RAD;
  const ramc = ramcDeg * DEG_TO_RAD;
  const eps = obliquityDeg * DEG_TO_RAD;
  const phi = latDeg * DEG_TO_RAD;

  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  const sinEps = Math.sin(eps);
  const cosEps = Math.cos(eps);
  const sinRamc = Math.sin(ramc);
  const cosRamc = Math.cos(ramc);
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);

  const sinDec = sinEps * sinLon;
  const cosDecCosRa = cosLon;
  const cosDecSinRa = cosEps * sinLon;

  const cosH = cosRamc * cosDecCosRa + sinRamc * cosDecSinRa;
  const sinH = sinRamc * cosDecCosRa - cosRamc * cosDecSinRa;

  const x = -sinH;
  const y = sinDec * cosPhi - cosH * sinPhi;
  const z = sinDec * sinPhi + cosH * cosPhi;

  const altitudeDeg = Math.asin(clamp(z, -1, 1)) * RAD_TO_DEG;
  const azimuthDeg = normalizeDegrees(Math.atan2(x, y) * RAD_TO_DEG);
  const belowHorizon = z < -HORIZON_EPS;

  return {
    vec: { x, y, z },
    altitudeDeg,
    azimuthDeg,
    belowHorizon,
  };
}

// ---------------------------------------------------------------------------------------------
// 4. Birth Sky model construction
// ---------------------------------------------------------------------------------------------

/**
 * Build the complete local-sky astronomical model for a chart, including every plotted
 * point, the four chart angles, the horizon crossing points, preset camera viewpoints,
 * and the exact wheel-aligned camera basis. Returns null if the chart cannot be placed
 * in the real sky (e.g., unknown birth time or missing context).
 */
export function buildBirthSkyModel(chart: ChartResult): BirthSkyModel | null {
  if (!isBirthSkyAvailable(chart)) return null;

  const angles = getAngles(chart)!;
  const ctx = chart.context!;
  const rotation = wheelRotation(chart);
  const jd = utcToJulianDay(ctx.utc);
  const obliquityDeg = meanObliquityDeg(jd);
  const ramcDeg = deriveRamcDeg(angles.mc, obliquityDeg);
  const houseSystem = getHouseSystemInfo(chart).used;

  const ascHorizon = eclipticToHorizontal(angles.asc, ramcDeg, obliquityDeg, ctx.lat);
  const dscHorizon = eclipticToHorizontal(angles.dsc, ramcDeg, obliquityDeg, ctx.lat);

  const skyAngles: BirthSkyAngle[] = angleEntries(angles).map((entry) => {
    const horiz = eclipticToHorizontal(entry.lon, ramcDeg, obliquityDeg, ctx.lat);
    return {
      ...entry,
      vec: horiz.vec,
      altitudeDeg: horiz.altitudeDeg,
      azimuthDeg: horiz.azimuthDeg,
      belowHorizon: horiz.belowHorizon,
      wheelAngleDeg: normalizeDegrees(eclipticToSvgAngle(entry.lon, rotation)),
    };
  });

  const skyPoints: BirthSkyPoint[] = placePoints(getPositions(chart)).map((placed) => {
    const horiz = eclipticToHorizontal(placed.lon, ramcDeg, obliquityDeg, ctx.lat);
    return {
      ...placed,
      vec: horiz.vec,
      altitudeDeg: horiz.altitudeDeg,
      azimuthDeg: horiz.azimuthDeg,
      belowHorizon: horiz.belowHorizon,
      wheelAngleDeg: normalizeDegrees(eclipticToSvgAngle(placed.lon, rotation)),
      wheelDisplayAngleDeg: normalizeDegrees(eclipticToSvgAngle(placed.displayLon, rotation)),
    };
  });

  // Wheel camera basis: maps any ecliptic longitude `lon` directly onto polarToCartesian
  // at `eclipticToSvgAngle(lon, rotation)` regardless of house system (Koch, Placidus, Whole Sign).
  const wheelRight = eclipticToHorizontal(rotation + 180, ramcDeg, obliquityDeg, ctx.lat).vec;
  const wheelUp = eclipticToHorizontal(rotation + 270, ramcDeg, obliquityDeg, ctx.lat).vec;
  const wheelFront = normalizeVec3(crossVec3(wheelRight, wheelUp));
  const wheelCamera: CameraBasis = {
    right: wheelRight,
    up: wheelUp,
    front: wheelFront,
  };

  return {
    utc: ctx.utc,
    lat: ctx.lat,
    lng: ctx.lng,
    timezone: ctx.timezone,
    houseSystem,
    rotation,
    ramcDeg,
    obliquityDeg,
    angles,
    skyAngles,
    skyPoints,
    ascHorizon,
    dscHorizon,
    overviewCamera: { ...OVERVIEW_CAMERA },
    easternHorizonCamera: {
      azimuthDeg: ascHorizon.azimuthDeg,
      pitchDeg: EASTERN_HORIZON_PITCH_DEG,
    },
    wheelCamera,
  };
}

// ---------------------------------------------------------------------------------------------
// 5. Continuous sky-to-wheel projection frame
// ---------------------------------------------------------------------------------------------

function segmentCyclicPoints(
  samples: ReadonlyArray<{ point: ProjectedPoint3D; include: boolean }>,
): ProjectedPoint3D[][] {
  const segments: ProjectedPoint3D[][] = [];
  let current: ProjectedPoint3D[] = [];

  for (const sample of samples) {
    if (sample.include) {
      current.push(sample.point);
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    segments.push(current);
  }

  // Merge the trailing and leading runs when the arc wraps cleanly across 360° -> 0°.
  if (segments.length > 1 && samples[0].include && samples[samples.length - 1].include) {
    const first = segments.shift()!;
    const last = segments[segments.length - 1];
    last.push(...first);
  }

  return segments;
}

/**
 * Project the Birth Sky model at a given `morph` factor in [0, 1] (0 = 3D local sky globe,
 * 1 = exact 2D natal wheel geometry) and optional 3D sky camera angles.
 */
export function projectBirthSkyFrame(
  model: BirthSkyModel,
  options: ProjectBirthSkyOptions,
): BirthSkyFrame {
  const morph = Number.isFinite(options.morph) ? clamp(options.morph, 0, 1) : 0;
  const cameraAzimuthDeg =
    options.cameraAzimuthDeg !== undefined && Number.isFinite(options.cameraAzimuthDeg)
      ? options.cameraAzimuthDeg
      : model.overviewCamera.azimuthDeg;
  const cameraPitchDeg =
    options.cameraPitchDeg !== undefined && Number.isFinite(options.cameraPitchDeg)
      ? options.cameraPitchDeg
      : model.overviewCamera.pitchDeg;
  const radius =
    options.radius !== undefined && Number.isFinite(options.radius) && options.radius > 0
      ? options.radius
      : BIRTH_SKY_RADIUS;

  const { cx, cy, signInner } = CHART_LAYOUT;
  const morphEase = smoothstep(morph);
  const skyBasis = makeSkyCamera(cameraAzimuthDeg, cameraPitchDeg);
  const basis = interpolateCameraBasis(skyBasis, model.wheelCamera, morphEase);

  const skyGuideOpacity = 1 - smoothstep(clamp(morph / 0.85, 0, 1));
  const wheelOpacity = smoothstep(clamp((morph - 0.45) / 0.55, 0, 1));

  // Horizon great circle collapsing smoothly onto the exact ASC-DSC axis as morph -> 1.
  const ascVec = model.ascHorizon.vec;
  const dscVec = model.dscHorizon.vec;
  const rawHorizonPerp = crossVec3(ZENITH, ascVec);
  const horizonPerp =
    Math.hypot(rawHorizonPerp.x, rawHorizonPerp.y, rawHorizonPerp.z) > 1e-9
      ? normalizeVec3(rawHorizonPerp)
      : { x: 0, y: 1, z: 0 };
  const horizonFlat = 1 - morphEase;

  const horizonRing: ProjectedPoint3D[] = [];
  for (let i = 0; i < CIRCLE_SAMPLES; i++) {
    const theta = (i / CIRCLE_SAMPLES) * 2 * Math.PI;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta) * horizonFlat;
    const v: Vec3 = {
      x: cosT * ascVec.x + sinT * horizonPerp.x,
      y: cosT * ascVec.y + sinT * horizonPerp.y,
      z: cosT * ascVec.z + sinT * horizonPerp.z,
    };
    horizonRing.push(projectVec3(v, basis, cx, cy, radius));
  }

  const ascProjected = projectVec3(ascVec, basis, cx, cy, radius);
  const dscProjected = projectVec3(dscVec, basis, cx, cy, radius);
  const horizonAxisStart: Point2D = { x: ascProjected.x, y: ascProjected.y };
  const horizonAxisEnd: Point2D = { x: dscProjected.x, y: dscProjected.y };

  const ascSvgAngle = eclipticToSvgAngle(model.angles.asc, model.rotation);
  const dscSvgAngle = eclipticToSvgAngle(model.angles.dsc, model.rotation);
  const horizonAxisWheelStart = polarToCartesian(cx, cy, signInner, ascSvgAngle);
  const horizonAxisWheelEnd = polarToCartesian(cx, cy, signInner, dscSvgAngle);

  // Full 72-sample ecliptic ring in longitude order 0..360.
  const eclipticSamples: Array<{ point: ProjectedPoint3D; z: number }> = [];
  for (let i = 0; i < CIRCLE_SAMPLES; i++) {
    const lon = (i / CIRCLE_SAMPLES) * 360;
    const horiz = eclipticToHorizontal(lon, model.ramcDeg, model.obliquityDeg, model.lat);
    eclipticSamples.push({
      point: projectVec3(horiz.vec, basis, cx, cy, radius),
      z: horiz.vec.z,
    });
  }
  const eclipticFull = eclipticSamples.map((s) => s.point);

  // Contiguous above-horizon and below-horizon ecliptic arcs anchored directly at DSC and ASC.
  const aboveMidZ = eclipticToHorizontal(
    model.angles.dsc + 90,
    model.ramcDeg,
    model.obliquityDeg,
    model.lat,
  ).vec.z;
  let eclipticAbove: ProjectedPoint3D[][];
  let eclipticBelow: ProjectedPoint3D[][];

  if (aboveMidZ >= 0) {
    const aboveArc: ProjectedPoint3D[] = [];
    const belowArc: ProjectedPoint3D[] = [];
    for (let i = 0; i <= HALF_CIRCLE_STEPS; i++) {
      const stepDeg = (i / HALF_CIRCLE_STEPS) * 180;
      const aboveHoriz = eclipticToHorizontal(
        model.angles.dsc + stepDeg,
        model.ramcDeg,
        model.obliquityDeg,
        model.lat,
      );
      aboveArc.push(projectVec3(aboveHoriz.vec, basis, cx, cy, radius));

      const belowHoriz = eclipticToHorizontal(
        model.angles.asc + stepDeg,
        model.ramcDeg,
        model.obliquityDeg,
        model.lat,
      );
      belowArc.push(projectVec3(belowHoriz.vec, basis, cx, cy, radius));
    }
    eclipticAbove = [aboveArc];
    eclipticBelow = [belowArc];
  } else {
    eclipticAbove = segmentCyclicPoints(
      eclipticSamples.map((s) => ({ point: s.point, include: s.z >= -HORIZON_EPS })),
    );
    eclipticBelow = segmentCyclicPoints(
      eclipticSamples.map((s) => ({ point: s.point, include: s.z <= HORIZON_EPS })),
    );
  }

  // Twelve zodiac sign midpoints transitioning toward the natal wheel's zodiac ring radius (402).
  const targetZodiacRadius = WHEEL_ZODIAC_RADIUS * (radius / BIRTH_SKY_RADIUS);
  const zodiacRadius = radius + (targetZodiacRadius - radius) * morphEase;
  const zodiacMarkers: ProjectedZodiacMarker[] = ZODIAC_SIGNS.map((sign, index) => {
    const midLon = index * 30 + 15;
    const horiz = eclipticToHorizontal(midLon, model.ramcDeg, model.obliquityDeg, model.lat);
    const proj = projectVec3(horiz.vec, basis, cx, cy, zodiacRadius);
    return {
      sign,
      glyph: signGlyph(sign),
      midLon,
      x: proj.x,
      y: proj.y,
      depth: proj.depth,
      belowHorizon: horiz.belowHorizon,
    };
  });

  // Constant-altitude rings (+30°, +60°, -30°, -60°).
  const altitudeRings: ProjectedAltitudeRing[] = ALTITUDE_RING_DEGREES.map((altitudeDeg) => {
    const altRad = altitudeDeg * DEG_TO_RAD;
    const cosAlt = Math.cos(altRad);
    const sinAlt = Math.sin(altRad);
    const ringPoints: ProjectedPoint3D[] = [];
    for (let i = 0; i < CIRCLE_SAMPLES; i++) {
      const az = (i / CIRCLE_SAMPLES) * 2 * Math.PI;
      const v: Vec3 = {
        x: cosAlt * Math.sin(az),
        y: cosAlt * Math.cos(az),
        z: sinAlt,
      };
      ringPoints.push(projectVec3(v, basis, cx, cy, radius));
    }
    return {
      altitudeDeg,
      belowHorizon: altitudeDeg < 0,
      points: ringPoints,
    };
  });

  // Local meridian great circle (x = 0): N -> Zenith -> S -> Nadir.
  const meridianArc: ProjectedPoint3D[] = [];
  for (let i = 0; i < CIRCLE_SAMPLES; i++) {
    const theta = (i / CIRCLE_SAMPLES) * 2 * Math.PI;
    const v: Vec3 = { x: 0, y: Math.cos(theta), z: Math.sin(theta) };
    meridianArc.push(projectVec3(v, basis, cx, cy, radius));
  }

  // Cardinal directions (N, E, S, W) plus Zenith and Nadir.
  const cardinals: ProjectedCardinal[] = CARDINAL_VECTORS.map(({ id, vec }) => {
    const proj = projectVec3(vec, basis, cx, cy, radius);
    return { id, x: proj.x, y: proj.y, depth: proj.depth };
  });

  // Projected chart angles (ASC, DSC, MC, IC).
  const angles: ProjectedSkyAngle[] = model.skyAngles.map((angle) => {
    const proj = projectVec3(angle.vec, basis, cx, cy, radius);
    return {
      angle,
      x: proj.x,
      y: proj.y,
      depth: proj.depth,
      wheelTarget: polarToCartesian(cx, cy, radius, angle.wheelAngleDeg),
    };
  });

  // Ascendant crossing geometry: rising ecliptic tangent from asc + 10° (below) -> asc - 10° (above).
  const risingBelowVec = eclipticToHorizontal(
    model.angles.asc + ASC_TANGENT_SPAN_DEG,
    model.ramcDeg,
    model.obliquityDeg,
    model.lat,
  ).vec;
  const risingAboveVec = eclipticToHorizontal(
    model.angles.asc - ASC_TANGENT_SPAN_DEG,
    model.ramcDeg,
    model.obliquityDeg,
    model.lat,
  ).vec;
  const risingStartProj = projectVec3(risingBelowVec, basis, cx, cy, radius);
  const risingEndProj = projectVec3(risingAboveVec, basis, cx, cy, radius);

  const ascCrossing: AscCrossingGeometry = {
    point: ascProjected,
    tangentStart: { x: risingStartProj.x, y: risingStartProj.y },
    tangentEnd: { x: risingEndProj.x, y: risingEndProj.y },
    azimuthDeg: model.ascHorizon.azimuthDeg,
    altitudeDeg: model.ascHorizon.altitudeDeg,
    lon: model.angles.asc,
  };

  // Projected celestial bodies / calculated points, smoothly spreading to displayLon late in the morph.
  const spreadT = smoothstep(clamp((morph - 0.65) / 0.35, 0, 1));
  const points: ProjectedSkyPoint[] = model.skyPoints.map((point) => {
    const vec =
      spreadT <= 0
        ? point.vec
        : eclipticToHorizontal(
            normalizeDegrees(point.lon + signedAngleDelta(point.lon, point.displayLon) * spreadT),
            model.ramcDeg,
            model.obliquityDeg,
            model.lat,
          ).vec;

    const proj = projectVec3(vec, basis, cx, cy, radius);

    // Horizon foot directly beneath/above the body, flattened along with the horizon ring.
    const hLen = Math.hypot(vec.x, vec.y);
    let footVec: Vec3;
    if (hLen < 1e-9) {
      footVec = { x: 0, y: 0, z: 0 };
    } else {
      const hUnit: Vec3 = { x: vec.x / hLen, y: vec.y / hLen, z: 0 };
      const par = dotVec3(hUnit, ascVec);
      const perp = dotVec3(hUnit, horizonPerp) * horizonFlat;
      footVec = {
        x: par * ascVec.x + perp * horizonPerp.x,
        y: par * ascVec.y + perp * horizonPerp.y,
        z: par * ascVec.z + perp * horizonPerp.z,
      };
    }

    return {
      point,
      x: proj.x,
      y: proj.y,
      depth: proj.depth,
      horizonFoot: projectVec3(footVec, basis, cx, cy, radius),
      wheelTarget: polarToCartesian(cx, cy, radius, point.wheelDisplayAngleDeg),
      exactWheelTarget: polarToCartesian(cx, cy, radius, point.wheelAngleDeg),
    };
  });

  return {
    morph,
    radius,
    cx,
    cy,
    basis,
    skyGuideOpacity,
    wheelOpacity,
    horizonRing,
    horizonAxisStart,
    horizonAxisEnd,
    horizonAxisWheelStart,
    horizonAxisWheelEnd,
    eclipticAbove,
    eclipticBelow,
    eclipticFull,
    zodiacMarkers,
    altitudeRings,
    meridianArc,
    cardinals,
    angles,
    ascCrossing,
    points,
  };
}

/**
 * Interpolate camera viewing angles using shortest-path azimuth wrapping and linear pitch.
 */
export function interpolateCameraAngles(
  from: SkyCameraAngles,
  to: SkyCameraAngles,
  t: number,
): SkyCameraAngles {
  const u = clamp(t, 0, 1);
  return {
    azimuthDeg: normalizeDegrees(
      from.azimuthDeg + signedAngleDelta(from.azimuthDeg, to.azimuthDeg) * u,
    ),
    pitchDeg: from.pitchDeg + (to.pitchDeg - from.pitchDeg) * u,
  };
}

/** Format a compass azimuth in degrees (0 = North, 90 = East) as an 8-point cardinal bearing. */
export function formatCompassBearing(azimuthDeg: number): CompassBearing {
  if (!Number.isFinite(azimuthDeg)) return "N";
  const normalized = normalizeDegrees(azimuthDeg);
  const index = Math.floor(((normalized + 22.5) % 360) / 45);
  return COMPASS_BEARINGS[index];
}
