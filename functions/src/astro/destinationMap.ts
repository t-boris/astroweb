import { DateTime } from "luxon";
import { calc_ut, constants } from "sweph";
import { calcPlanetPosition, computeHouseCusps, computeJulianDay } from "./ephemeris";
import { getTimezoneFromCoords } from "../utils/timezone";
import type { Profile } from "../types";
import {
  findNearestWorldCity,
  signedAngularDelta,
  type BirthTimeIntervalInput,
  type DestinationMapCurrentCity,
  type DestinationMapResponse,
  type DestinationMode,
  type SkySnapshot,
} from "../vendor/chart-core";

const UNIX_EPOCH_JD = 2440587.5;
const MS_PER_DAY = 86_400_000;
const TROPICAL_YEAR_DAYS = 365.24219;
const INTERVAL_SAMPLE_COUNT = 13;

export const MIN_BIRTHDAY_YEAR = 1900;
export const MAX_BIRTHDAY_YEAR = 2150;
export const MAX_SYMMETRIC_HALF_MINUTES = 720;

export const DEMO_BIRTH_DATE = "1990-06-15";
export const DEMO_BIRTH_TIME = "12:00";
export const DEMO_BIRTH_TIMEZONE = "UTC";
export const DEMO_DEFAULT_BIRTHDAY_YEAR = 2027;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Thrown when destination-map request inputs fail validation.
 * Mapped to `HttpsError("invalid-argument", ...)` by the Cloud Functions layer.
 */
export class DestinationMapValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DestinationMapValidationError";
  }
}

/** Convert a Luxon DateTime (any zone) to a Swiss Ephemeris Gregorian Julian Day (UT). */
export function dateTimeToJd(utcDt: DateTime): number {
  const u = utcDt.toUTC();
  if (!u.isValid) {
    throw new DestinationMapValidationError(`Invalid DateTime: ${u.invalidReason ?? "unknown"}`);
  }
  const decimalHour =
    u.hour + u.minute / 60 + u.second / 3600 + u.millisecond / 3_600_000;
  return computeJulianDay(u.year, u.month, u.day, decimalHour);
}

/** Convert a Julian Day (UT) to an ISO 8601 UTC string accurate to the millisecond. */
export function jdToUtcIso(jd: number): string {
  const ms = Math.round((jd - UNIX_EPOCH_JD) * MS_PER_DAY);
  return new Date(ms).toISOString();
}

function msToJd(epochMs: number): number {
  return dateTimeToJd(DateTime.fromMillis(epochMs, { zone: "utc" }));
}

/**
 * Compute the Swiss Ephemeris sky snapshot at a fixed Julian Day (UT),
 * using the exact same mean-obliquity ARMC convention as `ephemeris.ts`.
 */
export function computeSkySnapshot(jd: number): SkySnapshot {
  const gmstDeg = computeHouseCusps(jd, 0, 0, "W").armc;
  const meanObliquityDeg = calc_ut(jd, constants.SE_ECL_NUT, 0).data[1];
  const sunLon = calcPlanetPosition(jd, constants.SE_SUN).longitude;
  const venusLon = calcPlanetPosition(jd, constants.SE_VENUS).longitude;
  const moonLon = calcPlanetPosition(jd, constants.SE_MOON).longitude;

  return {
    utc: jdToUtcIso(jd),
    jd,
    gmstDeg,
    meanObliquityDeg,
    sunLon,
    venusLon,
    moonLon,
  };
}

function daysInMonth(year: number, month: number): number {
  const dt = DateTime.utc(year, month, 1);
  return dt.daysInMonth ?? 28;
}

function refineSolarReturnNewton(natalSunLon: number, startJd: number): number {
  let jd = startJd;
  for (let i = 0; i < 24; i++) {
    const sun = calcPlanetPosition(jd, constants.SE_SUN);
    const delta = signedAngularDelta(natalSunLon, sun.longitude);
    if (Math.abs(delta) < 1e-8) {
      return jd;
    }
    const speed = sun.longitudeSpeed > 0.5 ? sun.longitudeSpeed : 0.985647;
    const step = Math.max(-90, Math.min(90, delta / speed));
    jd += step;
  }

  const finalDelta = Math.abs(
    signedAngularDelta(natalSunLon, calcPlanetPosition(jd, constants.SE_SUN).longitude),
  );
  if (finalDelta >= 1e-6) {
    throw new Error(`Solar return solver did not converge (residual ${finalDelta} deg)`);
  }
  return jd;
}

/**
 * Solve the exact Julian Day (UT) of the solar return for `natalSunLon` in `targetYear`
 * using Newton's method on Swiss Ephemeris Sun longitude and daily speed.
 *
 * Converges to `|signedAngularDelta(natalSunLon, sunLon)| < 1e-8` degrees (< 0.01 s).
 */
export function findSolarReturnJd(
  natalSunLon: number,
  targetYear: number,
  approxMonth: number,
  approxDay: number,
): number {
  const clampedMonth = Math.max(1, Math.min(12, Math.trunc(approxMonth)));
  const maxDay = daysInMonth(targetYear, clampedMonth);
  const safeDay = Math.max(1, Math.min(maxDay, Math.trunc(approxDay)));

  const startJd = computeJulianDay(targetYear, clampedMonth, safeDay, 12);
  let jd = refineSolarReturnNewton(natalSunLon, startJd);

  // Guard against multi-month initial-guess mismatches landing in an adjacent year,
  // while preserving genuine Jan 1 / Dec 31 calendar-boundary returns within ±10 days
  // of the year boundary.
  const yearStartJd = computeJulianDay(targetYear, 1, 1, 0);
  const nextYearStartJd = computeJulianDay(targetYear + 1, 1, 1, 0);
  if (jd < yearStartJd - 10) {
    jd = refineSolarReturnNewton(natalSunLon, jd + TROPICAL_YEAR_DAYS);
  } else if (jd > nextYearStartJd + 10) {
    jd = refineSolarReturnNewton(natalSunLon, jd - TROPICAL_YEAR_DAYS);
  }

  return jd;
}

function parseIsoDate(birthDate: string): { year: number; month: number; day: number } {
  const match = ISO_DATE_RE.exec(birthDate);
  if (!match) {
    throw new DestinationMapValidationError(`Invalid birthDate format: ${birthDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = DateTime.utc(year, month, day);
  if (!check.isValid || check.year !== year || check.month !== month || check.day !== day) {
    throw new DestinationMapValidationError(`Invalid calendar birthDate: ${birthDate}`);
  }
  return { year, month, day };
}

function parseHHmm(value: string, fieldName: string): { hour: number; minute: number } {
  if (typeof value !== "string") {
    throw new DestinationMapValidationError(`${fieldName} must be a HH:mm string`);
  }
  const match = HHMM_RE.exec(value.trim());
  if (!match) {
    throw new DestinationMapValidationError(`${fieldName} must be in HH:mm format (00:00..23:59)`);
  }
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function validateMode(mode: unknown): DestinationMode {
  if (mode !== "relocation" && mode !== "birthday") {
    throw new DestinationMapValidationError("mode must be 'relocation' or 'birthday'");
  }
  return mode;
}

function validateBirthdayYear(year: unknown, isDemo: boolean): number {
  if (year === undefined || year === null) {
    return isDemo ? DEMO_DEFAULT_BIRTHDAY_YEAR : new Date().getUTCFullYear();
  }
  if (
    typeof year !== "number" ||
    !Number.isInteger(year) ||
    year < MIN_BIRTHDAY_YEAR ||
    year > MAX_BIRTHDAY_YEAR
  ) {
    throw new DestinationMapValidationError(
      `year must be an integer between ${MIN_BIRTHDAY_YEAR} and ${MAX_BIRTHDAY_YEAR}`,
    );
  }
  return year;
}

function resolveCurrentCity(profile: Profile | null): DestinationMapCurrentCity | null {
  if (
    !profile ||
    typeof profile.currentPlace !== "string" ||
    profile.currentPlace.trim().length === 0 ||
    typeof profile.currentLat !== "number" ||
    !Number.isFinite(profile.currentLat) ||
    typeof profile.currentLng !== "number" ||
    !Number.isFinite(profile.currentLng)
  ) {
    return null;
  }

  const timezone = getTimezoneFromCoords(profile.currentLat, profile.currentLng);
  const nearest = findNearestWorldCity(profile.currentLat, profile.currentLng, 80);

  return {
    name: profile.currentPlace.trim(),
    lat: profile.currentLat,
    lng: profile.currentLng,
    timezone,
    iata: nearest?.iata ?? null,
    matchedCatalogCityId: nearest?.id ?? null,
  };
}

function buildSampleInstantsMs(startMs: number, nominalMs: number, endMs: number): number[] {
  if (endMs <= startMs) {
    return [nominalMs];
  }
  const midIndex = (INTERVAL_SAMPLE_COUNT - 1) / 2;
  const instants: number[] = [];
  for (let i = 0; i < INTERVAL_SAMPLE_COUNT; i++) {
    if (i === 0) {
      instants.push(startMs);
    } else if (i === INTERVAL_SAMPLE_COUNT - 1) {
      instants.push(endMs);
    } else if (i === midIndex) {
      instants.push(nominalMs);
    } else {
      instants.push(
        Math.round(startMs + ((endMs - startMs) * i) / (INTERVAL_SAMPLE_COUNT - 1)),
      );
    }
  }
  instants.sort((a, b) => a - b);
  return instants;
}

export interface ComputeDestinationMapParams {
  demo?: boolean;
  profile?: Profile | null;
  mode: DestinationMode;
  year?: number;
  birthTimeInterval?: BirthTimeIntervalInput;
}

/**
 * Compute authoritative Swiss Ephemeris sky snapshots and birth-time uncertainty
 * metadata for Relocation or Birthday (Solar Return) Destination Map mode
 * (REQ-001 AC5, REQ-002, REQ-003 AC6, REQ-004, DEC-007, DEC-009).
 */
export function computeDestinationMapForBirth(
  params: ComputeDestinationMapParams,
): DestinationMapResponse {
  const mode = validateMode(params.mode);
  const isDemo = params.demo === true;
  const resolvedYear = mode === "birthday" ? validateBirthdayYear(params.year, isDemo) : null;

  let birthDate: string;
  let birthTime: string | null;
  let birthTimezone: string;
  let profileTimeUnknown: boolean;
  let profileEstimatedHalfMinutes: number | null;
  let currentCity: DestinationMapCurrentCity | null;

  if (isDemo) {
    birthDate = DEMO_BIRTH_DATE;
    birthTime = DEMO_BIRTH_TIME;
    birthTimezone = DEMO_BIRTH_TIMEZONE;
    profileTimeUnknown = false;
    profileEstimatedHalfMinutes = null;
    currentCity = null;
  } else {
    const profile = params.profile;
    if (!profile) {
      throw new DestinationMapValidationError("profile is required when demo is not true");
    }
    birthDate = profile.birthDate;
    birthTime = profile.birthTime;
    birthTimezone = profile.timezone || "UTC";
    profileTimeUnknown = Boolean(profile.timeUnknown || !profile.birthTime);
    const est = profile.birthEstimate?.timeAccuracyMinutes;
    profileEstimatedHalfMinutes =
      typeof est === "number" && Number.isFinite(est) && est > 0 ? Math.round(est) : null;
    currentCity = resolveCurrentCity(profile);
  }

  const { year: birthYear, month: birthMonth, day: birthDay } = parseIsoDate(birthDate);

  // Validate birthTimeInterval shape up front if provided
  const interval = params.birthTimeInterval;
  if (interval !== undefined) {
    if (
      typeof interval !== "object" ||
      interval === null ||
      (interval.kind !== "exact" && interval.kind !== "symmetric" && interval.kind !== "custom")
    ) {
      throw new DestinationMapValidationError(
        "birthTimeInterval.kind must be 'exact', 'symmetric', or 'custom'",
      );
    }
    if (interval.kind === "symmetric") {
      const rawHalf = interval.halfWidthMinutes;
      if (
        typeof rawHalf !== "number" ||
        !Number.isInteger(rawHalf) ||
        rawHalf < 0 ||
        rawHalf > MAX_SYMMETRIC_HALF_MINUTES
      ) {
        throw new DestinationMapValidationError(
          `birthTimeInterval.halfWidthMinutes must be an integer between 0 and ${MAX_SYMMETRIC_HALF_MINUTES}`,
        );
      }
    }
  }

  // Resolve nominal birth instant and interval bounds (DEC-009)
  let nominalMs: number;
  let startMs: number;
  let endMs: number;
  let uncertaintyHalfMinutes: number;

  if (interval?.kind === "custom") {
    const startClock = parseHHmm(interval.startTime, "birthTimeInterval.startTime");
    const endClock = parseHHmm(interval.endTime, "birthTimeInterval.endTime");

    if (
      startClock.hour * 60 + startClock.minute >
      endClock.hour * 60 + endClock.minute
    ) {
      throw new DestinationMapValidationError(
        "birthTimeInterval.startTime must be less than or equal to endTime",
      );
    }

    const startLocal = DateTime.fromObject(
      {
        year: birthYear,
        month: birthMonth,
        day: birthDay,
        hour: startClock.hour,
        minute: startClock.minute,
      },
      { zone: birthTimezone },
    );
    const endLocal = DateTime.fromObject(
      {
        year: birthYear,
        month: birthMonth,
        day: birthDay,
        hour: endClock.hour,
        minute: endClock.minute,
      },
      { zone: birthTimezone },
    );

    if (!startLocal.isValid || !endLocal.isValid) {
      throw new DestinationMapValidationError(`Invalid birth timezone or date: ${birthTimezone}`);
    }

    startMs = startLocal.toUTC().toMillis();
    endMs = endLocal.toUTC().toMillis();
    if (startMs > endMs) {
      throw new DestinationMapValidationError(
        "birthTimeInterval.startTime must be less than or equal to endTime",
      );
    }

    nominalMs = startMs === endMs ? startMs : Math.round((startMs + endMs) / 2);
    uncertaintyHalfMinutes = Number(((endMs - startMs) / 120_000).toFixed(2));
  } else if (profileTimeUnknown || !birthTime) {
    // Unknown birth time without a supplied custom interval (REQ-004 AC3, DEC-009)
    return {
      mode,
      year: resolvedYear,
      isDemo,
      unavailableReason: "unknown_birth_time_no_interval",
      birthDate,
      birthTimezone,
      nominalBirthUtc: null,
      nominalBirthLocalTime: null,
      isBirthTimeUncertain: false,
      birthIntervalStartUtc: null,
      birthIntervalEndUtc: null,
      birthIntervalStartLocal: null,
      birthIntervalEndLocal: null,
      uncertaintyHalfMinutes: null,
      profileEstimatedHalfMinutes,
      profileTimeUnknown: true,
      nominalCalculationUtc: null,
      solarReturnWindowStartUtc: null,
      solarReturnWindowEndUtc: null,
      nominalSnapshot: null,
      sampleSnapshots: [],
      currentCity,
    };
  } else {
    const birthClock = parseHHmm(birthTime, "birthTime");
    const nominalLocal = DateTime.fromObject(
      {
        year: birthYear,
        month: birthMonth,
        day: birthDay,
        hour: birthClock.hour,
        minute: birthClock.minute,
      },
      { zone: birthTimezone },
    );
    if (!nominalLocal.isValid) {
      throw new DestinationMapValidationError(`Invalid birth timezone or date: ${birthTimezone}`);
    }

    let halfWidthMinutes: number;
    if (interval?.kind === "exact") {
      halfWidthMinutes = 0;
    } else if (interval?.kind === "symmetric") {
      halfWidthMinutes = interval.halfWidthMinutes;
    } else {
      halfWidthMinutes =
        profileEstimatedHalfMinutes !== null
          ? Math.min(MAX_SYMMETRIC_HALF_MINUTES, Math.max(0, profileEstimatedHalfMinutes))
          : 0;
    }

    nominalMs = nominalLocal.toUTC().toMillis();
    startMs = nominalMs - halfWidthMinutes * 60_000;
    endMs = nominalMs + halfWidthMinutes * 60_000;
    uncertaintyHalfMinutes = halfWidthMinutes;
  }

  const isBirthTimeUncertain = endMs > startMs;
  const nominalBirthUtc = new Date(nominalMs).toISOString();
  const birthIntervalStartUtc = new Date(startMs).toISOString();
  const birthIntervalEndUtc = new Date(endMs).toISOString();
  const nominalBirthLocalTime = DateTime.fromMillis(nominalMs, {
    zone: birthTimezone,
  }).toFormat("HH:mm");
  const birthIntervalStartLocal = DateTime.fromMillis(startMs, {
    zone: birthTimezone,
  }).toFormat("HH:mm");
  const birthIntervalEndLocal = DateTime.fromMillis(endMs, {
    zone: birthTimezone,
  }).toFormat("HH:mm");

  const sampleBirthMs = buildSampleInstantsMs(startMs, nominalMs, endMs);

  let nominalSnapshot: SkySnapshot;
  let sampleSnapshots: SkySnapshot[];
  let solarReturnWindowStartUtc: string | null = null;
  let solarReturnWindowEndUtc: string | null = null;

  if (mode === "relocation") {
    nominalSnapshot = computeSkySnapshot(msToJd(nominalMs));
    sampleSnapshots = isBirthTimeUncertain
      ? sampleBirthMs.map((ms) =>
          ms === nominalMs ? nominalSnapshot : computeSkySnapshot(msToJd(ms)),
        )
      : [nominalSnapshot];
  } else {
    const targetYear = resolvedYear as number;
    const computeSrSnapshotForBirthMs = (ms: number): SkySnapshot => {
      const jdBirth = msToJd(ms);
      const natalSunLon = calcPlanetPosition(jdBirth, constants.SE_SUN).longitude;
      const jdSr = findSolarReturnJd(natalSunLon, targetYear, birthMonth, birthDay);
      return computeSkySnapshot(jdSr);
    };

    nominalSnapshot = computeSrSnapshotForBirthMs(nominalMs);
    if (isBirthTimeUncertain) {
      sampleSnapshots = sampleBirthMs
        .map((ms) => (ms === nominalMs ? nominalSnapshot : computeSrSnapshotForBirthMs(ms)))
        .sort((a, b) => a.jd - b.jd);
      solarReturnWindowStartUtc = sampleSnapshots[0].utc;
      solarReturnWindowEndUtc = sampleSnapshots[sampleSnapshots.length - 1].utc;
    } else {
      sampleSnapshots = [nominalSnapshot];
    }
  }

  return {
    mode,
    year: resolvedYear,
    isDemo,
    unavailableReason: null,
    birthDate,
    birthTimezone,
    nominalBirthUtc,
    nominalBirthLocalTime,
    isBirthTimeUncertain,
    birthIntervalStartUtc,
    birthIntervalEndUtc,
    birthIntervalStartLocal,
    birthIntervalEndLocal,
    uncertaintyHalfMinutes,
    profileEstimatedHalfMinutes,
    profileTimeUnknown,
    nominalCalculationUtc: nominalSnapshot.utc,
    solarReturnWindowStartUtc,
    solarReturnWindowEndUtc,
    nominalSnapshot,
    sampleSnapshots,
    currentCity,
  };
}
