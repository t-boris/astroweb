import type {
  DestinationMode,
  SkySnapshot,
  TripCurrency,
  TripEvaluationResult,
} from "./destinationMap";

/**
 * Shared wire contract between Firebase Cloud Functions and the web frontend
 * for the Global Destination Map feature (REQ-001..REQ-005, DEC-001..DEC-010).
 */

export type BirthTimeIntervalInput =
  | { kind: "exact" }
  | { kind: "symmetric"; halfWidthMinutes: number }
  | { kind: "custom"; startTime: string; endTime: string };

export interface DestinationMapRequest {
  /** Profile ID to compute for; omitted when `demo` is true. */
  profileId?: string;
  /** Anonymous device ID matching profile ownership rules. */
  ownerDeviceId?: string;
  /** When true, runs the REQ-003 AC6 illustrative demo (1990-06-15 12:00 UTC). */
  demo?: boolean;
  mode: DestinationMode;
  /** Calendar year for Birthday (solar return) mode. */
  year?: number;
  /** Optional birth-time uncertainty override (REQ-004, DEC-009). */
  birthTimeInterval?: BirthTimeIntervalInput;
}

export interface DestinationMapCurrentCity {
  name: string;
  lat: number;
  lng: number;
  timezone: string;
  iata: string | null;
  matchedCatalogCityId: string | null;
}

export interface DestinationMapResponse {
  mode: DestinationMode;
  year: number | null;
  isDemo: boolean;
  /** Set when profile birth time is unknown and no interval is supplied (REQ-004 AC3, DEC-009). */
  unavailableReason: "unknown_birth_time_no_interval" | null;
  birthDate: string;
  birthTimezone: string;
  /** Nominal birth instant in UTC ISO (profile birthTime or custom interval midpoint). */
  nominalBirthUtc: string | null;
  /** Nominal birth clock time HH:mm in birthTimezone. */
  nominalBirthLocalTime: string | null;
  isBirthTimeUncertain: boolean;
  birthIntervalStartUtc: string | null;
  birthIntervalEndUtc: string | null;
  birthIntervalStartLocal: string | null;
  birthIntervalEndLocal: string | null;
  uncertaintyHalfMinutes: number | null;
  profileEstimatedHalfMinutes: number | null;
  profileTimeUnknown: boolean;
  /** Authoritative UTC instant for angle calculation (birth instant in Relocation; nominal solar return in Birthday). */
  nominalCalculationUtc: string | null;
  /** Full possible solar-return UTC window when mode === "birthday" and birth time is uncertain. */
  solarReturnWindowStartUtc: string | null;
  solarReturnWindowEndUtc: string | null;
  /** Swiss Ephemeris sky snapshot at nominalCalculationUtc. */
  nominalSnapshot: SkySnapshot | null;
  /** Sampled Swiss Ephemeris sky snapshots across the active birth-time interval. */
  sampleSnapshots: SkySnapshot[];
  /** Profile's current city when available, for side-by-side comparison (REQ-001 AC5). */
  currentCity: DestinationMapCurrentCity | null;
}

export interface VerifyDestinationTripsRequest {
  profileId?: string;
  ownerDeviceId?: string;
  demo?: boolean;
  originCityId?: string | null;
  originIata?: string | null;
  departureDateFrom: string;
  departureDateTo: string;
  maxBudget: number;
  currency: TripCurrency;
  nominalSolarReturnUtc: string;
  isBirthTimeUncertain: boolean;
  solarReturnWindowStartUtc?: string | null;
  destinationCityIds: string[];
}

export interface VerifyDestinationTripsResponse {
  provider: "amadeus";
  providerConfigured: boolean;
  originIata: string | null;
  departureDateFrom: string;
  departureDateTo: string;
  maxBudget: number;
  currency: TripCurrency;
  checkedAtUtc: string;
  resultsByCityId: Record<string, TripEvaluationResult>;
}
