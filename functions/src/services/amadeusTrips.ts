import { DateTime } from "luxon";
import { logger } from "firebase-functions/v2";
import {
  evaluateOneWayItineraries,
  findWorldCityById,
  type CandidateOneWayItinerary,
  type TripCurrency,
  type TripEvaluationResult,
  type TripMissingData,
  type VerifyDestinationTripsRequest,
  type VerifyDestinationTripsResponse,
  type WorldCity,
} from "../vendor/chart-core";

const DEFAULT_AMADEUS_BASE_URL = "https://test.api.amadeus.com";
const REQUEST_TIMEOUT_MS = 10_000;
const TOKEN_SAFETY_MARGIN_MS = 60_000;
const MAX_DEPARTURE_RANGE_DAYS = 7;
const MAX_DESTINATION_CITIES = 25;
const MAX_CONCURRENT_FETCHES = 4;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_PREFIX_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const IATA_RE = /^[A-Z]{3}$/;
const VALID_CURRENCIES: ReadonlySet<string> = new Set<TripCurrency>(["USD", "EUR", "GBP"]);

export class TripVerificationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TripVerificationValidationError";
  }
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

// Key token caches per fetch implementation so distinct test mocks stay isolated,
// while production (`globalThis.fetch`) reuses warm in-memory tokens across invocations.
const tokenCacheByFetch = new WeakMap<typeof fetch, Map<string, CachedToken>>();

function getTokenCache(fetchImpl: typeof fetch): Map<string, CachedToken> {
  let cache = tokenCacheByFetch.get(fetchImpl);
  if (!cache) {
    cache = new Map<string, CachedToken>();
    tokenCacheByFetch.set(fetchImpl, cache);
  }
  return cache;
}

/** Clear cached OAuth tokens (primarily for test isolation when sharing a fetch implementation). */
export function clearAmadeusTokenCache(fetchImpl: typeof fetch = globalThis.fetch): void {
  tokenCacheByFetch.get(fetchImpl)?.clear();
}

function readCredentials(env: NodeJS.ProcessEnv = process.env): {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
} {
  const clientId = (env.AMADEUS_CLIENT_ID ?? "").trim();
  const clientSecret = (env.AMADEUS_CLIENT_SECRET ?? "").trim();
  const rawBaseUrl = (env.AMADEUS_BASE_URL ?? "").trim() || DEFAULT_AMADEUS_BASE_URL;
  const baseUrl = rawBaseUrl.replace(/\/+$/, "");
  return { clientId, clientSecret, baseUrl };
}

/**
 * True only when both `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` are set
 * to non-empty values other than the placeholder `"unset"`.
 */
export function isAmadeusConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const { clientId, clientSecret } = readCredentials(env);
  return (
    clientId.length > 0 &&
    clientSecret.length > 0 &&
    clientId.toLowerCase() !== "unset" &&
    clientSecret.toLowerCase() !== "unset"
  );
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseStrictIsoDate(value: unknown, fieldName: string): DateTime {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value.trim())) {
    throw new TripVerificationValidationError(`${fieldName} must be in YYYY-MM-DD format`);
  }
  const trimmed = value.trim();
  const dt = DateTime.fromISO(trimmed, { zone: "utc" });
  if (!dt.isValid || dt.toFormat("yyyy-MM-dd") !== trimmed) {
    throw new TripVerificationValidationError(`${fieldName} is not a valid calendar date`);
  }
  return dt;
}

function expandDepartureDates(fromStr: unknown, toStr: unknown): {
  departureDateFrom: string;
  departureDateTo: string;
  dates: string[];
} {
  const fromDt = parseStrictIsoDate(fromStr, "departureDateFrom");
  const toDt = parseStrictIsoDate(toStr, "departureDateTo");
  const diffDays = Math.round(toDt.diff(fromDt, "days").days);
  if (diffDays < 0) {
    throw new TripVerificationValidationError(
      "departureDateFrom must be less than or equal to departureDateTo",
    );
  }
  if (diffDays + 1 > MAX_DEPARTURE_RANGE_DAYS) {
    throw new TripVerificationValidationError(
      `Departure date range cannot exceed ${MAX_DEPARTURE_RANGE_DAYS} inclusive days`,
    );
  }

  const dates: string[] = [];
  for (let i = 0; i <= diffDays; i++) {
    dates.push(fromDt.plus({ days: i }).toFormat("yyyy-MM-dd"));
  }
  return {
    departureDateFrom: dates[0],
    departureDateTo: dates[dates.length - 1],
    dates,
  };
}

function parseIsoTimestamp(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TripVerificationValidationError(`${fieldName} must be a valid ISO 8601 timestamp`);
  }
  const trimmed = value.trim();
  const dt = DateTime.fromISO(trimmed, { zone: "utc" });
  if (!dt.isValid || !Number.isFinite(Date.parse(trimmed))) {
    throw new TripVerificationValidationError(`${fieldName} must be a valid ISO 8601 timestamp`);
  }
  return trimmed;
}

function resolveOrigin(request: VerifyDestinationTripsRequest): {
  originIata: string | null;
  originCity: WorldCity | null;
} {
  const originCity =
    typeof request.originCityId === "string" && request.originCityId.trim().length > 0
      ? findWorldCityById(request.originCityId.trim())
      : null;

  if (request.originIata !== undefined && request.originIata !== null && request.originIata !== "") {
    if (typeof request.originIata !== "string") {
      throw new TripVerificationValidationError("originIata must be a 3-letter IATA code");
    }
    const normalized = request.originIata.trim().toUpperCase();
    if (!IATA_RE.test(normalized)) {
      throw new TripVerificationValidationError(
        "originIata must be a 3-letter uppercase IATA code",
      );
    }
    return { originIata: normalized, originCity };
  }

  const cityIata = originCity?.iata ? originCity.iata.trim().toUpperCase() : null;
  return { originIata: cityIata && IATA_RE.test(cityIata) ? cityIata : null, originCity };
}

function validateAndNormalizeRequest(request: VerifyDestinationTripsRequest): {
  originIata: string | null;
  originCity: WorldCity | null;
  departureDateFrom: string;
  departureDateTo: string;
  dates: string[];
  maxBudget: number;
  currency: TripCurrency;
  nominalSolarReturnUtc: string;
  isBirthTimeUncertain: boolean;
  solarReturnWindowStartUtc: string | null;
  destinationCityIds: string[];
} {
  const { departureDateFrom, departureDateTo, dates } = expandDepartureDates(
    request.departureDateFrom,
    request.departureDateTo,
  );

  if (
    typeof request.maxBudget !== "number" ||
    !Number.isFinite(request.maxBudget) ||
    request.maxBudget <= 0
  ) {
    throw new TripVerificationValidationError("maxBudget must be a finite number greater than 0");
  }

  if (typeof request.currency !== "string" || !VALID_CURRENCIES.has(request.currency)) {
    throw new TripVerificationValidationError("currency must be one of USD, EUR, or GBP");
  }
  const currency = request.currency as TripCurrency;

  const nominalSolarReturnUtc = parseIsoTimestamp(
    request.nominalSolarReturnUtc,
    "nominalSolarReturnUtc",
  );

  if (typeof request.isBirthTimeUncertain !== "boolean") {
    throw new TripVerificationValidationError("isBirthTimeUncertain must be a boolean");
  }

  let solarReturnWindowStartUtc: string | null = null;
  if (
    request.solarReturnWindowStartUtc !== undefined &&
    request.solarReturnWindowStartUtc !== null &&
    request.solarReturnWindowStartUtc !== ""
  ) {
    solarReturnWindowStartUtc = parseIsoTimestamp(
      request.solarReturnWindowStartUtc,
      "solarReturnWindowStartUtc",
    );
  }

  if (!Array.isArray(request.destinationCityIds)) {
    throw new TripVerificationValidationError("destinationCityIds must be an array of city IDs");
  }

  const dedupedCityIds: string[] = [];
  const seen = new Set<string>();
  for (const item of request.destinationCityIds) {
    if (typeof item !== "string" || item.trim().length === 0) {
      throw new TripVerificationValidationError(
        "destinationCityIds must contain non-empty strings",
      );
    }
    const id = item.trim();
    if (!seen.has(id)) {
      seen.add(id);
      dedupedCityIds.push(id);
      if (dedupedCityIds.length >= MAX_DESTINATION_CITIES) {
        break;
      }
    }
  }

  const { originIata, originCity } = resolveOrigin(request);

  return {
    originIata,
    originCity,
    departureDateFrom,
    departureDateTo,
    dates,
    maxBudget: request.maxBudget,
    currency,
    nominalSolarReturnUtc,
    isBirthTimeUncertain: request.isBirthTimeUncertain,
    solarReturnWindowStartUtc,
    destinationCityIds: dedupedCityIds,
  };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getAmadeusAccessToken(params: {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  fetchImpl: typeof fetch;
  nowMs: number;
}): Promise<string> {
  const { clientId, clientSecret, baseUrl, fetchImpl, nowMs } = params;
  const cache = getTokenCache(fetchImpl);
  const cacheKey = `${baseUrl}|${clientId}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAtMs - TOKEN_SAFETY_MARGIN_MS > nowMs) {
    return cached.accessToken;
  }

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
  }).toString();

  const response = await fetchWithTimeout(fetchImpl, `${baseUrl}/v1/security/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  if (!response.ok) {
    throw new Error(`Amadeus OAuth failed with HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    access_token?: unknown;
    expires_in?: unknown;
  };
  if (typeof payload?.access_token !== "string" || payload.access_token.trim().length === 0) {
    throw new Error("Amadeus OAuth response missing access_token");
  }

  const expiresInSec = parseFiniteNumber(payload.expires_in) ?? 1799;
  const accessToken = payload.access_token.trim();
  cache.set(cacheKey, {
    accessToken,
    expiresAtMs: nowMs + Math.max(0, expiresInSec) * 1000,
  });
  return accessToken;
}

interface AmadeusSegment {
  departure?: { iataCode?: unknown; at?: unknown };
  arrival?: { iataCode?: unknown; at?: unknown };
  carrierCode?: unknown;
}

interface AmadeusOffer {
  id?: unknown;
  numberOfBookableSeats?: unknown;
  itineraries?: Array<{ segments?: AmadeusSegment[] }>;
  price?: {
    currency?: unknown;
    total?: unknown;
    grandTotal?: unknown;
  };
}

function localAtToUtcIso(atValue: string, timezone: string): string | null {
  if (!ISO_DATETIME_PREFIX_RE.test(atValue)) {
    return null;
  }
  const dt = DateTime.fromISO(atValue, { zone: timezone });
  if (!dt.isValid) {
    return null;
  }
  return dt.toUTC().toISO();
}

function parseAmadeusOffer(
  rawOffer: unknown,
  index: number,
  destCity: WorldCity,
  originIata: string,
  originTimezone: string | null,
  queryDate: string,
): CandidateOneWayItinerary {
  const offer = (rawOffer && typeof rawOffer === "object" ? rawOffer : {}) as AmadeusOffer;
  const rawSegments = offer.itineraries?.[0]?.segments;
  const segments = Array.isArray(rawSegments) ? rawSegments : [];
  const firstSeg = segments[0];
  const lastSeg = segments[segments.length - 1];

  const originAirport =
    typeof firstSeg?.departure?.iataCode === "string" && firstSeg.departure.iataCode.trim()
      ? firstSeg.departure.iataCode.trim().toUpperCase()
      : originIata;
  const destinationAirport =
    typeof lastSeg?.arrival?.iataCode === "string" && lastSeg.arrival.iataCode.trim()
      ? lastSeg.arrival.iataCode.trim().toUpperCase()
      : destCity.iata;

  const departureLocal =
    typeof firstSeg?.departure?.at === "string" && firstSeg.departure.at.trim().length > 0
      ? firstSeg.departure.at.trim()
      : null;
  const departureDate =
    departureLocal && ISO_DATE_RE.test(departureLocal.slice(0, 10))
      ? departureLocal.slice(0, 10)
      : null;
  const departureUtc =
    departureLocal && originTimezone ? localAtToUtcIso(departureLocal, originTimezone) : null;

  const arrivalLocal =
    typeof lastSeg?.arrival?.at === "string" && lastSeg.arrival.at.trim().length > 0
      ? lastSeg.arrival.at.trim()
      : null;
  const arrivalUtc = arrivalLocal ? localAtToUtcIso(arrivalLocal, destCity.timezone) : null;

  const fareAmount = parseFiniteNumber(offer.price?.grandTotal ?? offer.price?.total);
  const fareCurrency =
    typeof offer.price?.currency === "string" && offer.price.currency.trim().length > 0
      ? offer.price.currency.trim().toUpperCase()
      : null;

  let available: boolean;
  if (offer.numberOfBookableSeats === undefined || offer.numberOfBookableSeats === null) {
    available = true;
  } else {
    const seats = parseFiniteNumber(offer.numberOfBookableSeats);
    available = seats !== null && seats > 0;
  }

  const carrierCode =
    typeof firstSeg?.carrierCode === "string" && firstSeg.carrierCode.trim().length > 0
      ? firstSeg.carrierCode.trim().toUpperCase()
      : null;

  const offerId =
    typeof offer.id === "string" || typeof offer.id === "number"
      ? String(offer.id)
      : String(index);

  return {
    id: `${destCity.id}:${queryDate}:${offerId}`,
    originAirport,
    destinationAirport,
    departureDate,
    departureLocal,
    departureUtc,
    arrivalLocal,
    arrivalUtc,
    fareAmount,
    fareCurrency,
    available,
    carrierCode,
    stops: segments.length > 0 ? Math.max(0, segments.length - 1) : null,
  };
}

async function fetchOneWayOffersForDate(params: {
  baseUrl: string;
  accessToken: string;
  originIata: string;
  originTimezone: string | null;
  destCity: WorldCity;
  departureDate: string;
  currency: TripCurrency;
  fetchImpl: typeof fetch;
}): Promise<{ ok: true; itineraries: CandidateOneWayItinerary[] } | { ok: false; status?: number }> {
  const {
    baseUrl,
    accessToken,
    originIata,
    originTimezone,
    destCity,
    departureDate,
    currency,
    fetchImpl,
  } = params;

  const destIata = destCity.iata as string;
  const query = new URLSearchParams({
    originLocationCode: originIata,
    destinationLocationCode: destIata,
    departureDate,
    adults: "1",
    currencyCode: currency,
    max: "10",
  });
  const url = `${baseUrl}/v2/shopping/flight-offers?${query.toString()}`;

  try {
    const response = await fetchWithTimeout(fetchImpl, url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      logger.warn("Amadeus flight-offers non-2xx", {
        originIata,
        destIata,
        departureDate,
        status: response.status,
      });
      return { ok: false, status: response.status };
    }

    const payload = (await response.json()) as { data?: unknown };
    if (!Array.isArray(payload?.data)) {
      logger.warn("Amadeus flight-offers missing data array", {
        originIata,
        destIata,
        departureDate,
      });
      return { ok: false };
    }

    const itineraries = payload.data.map((rawOffer, idx) =>
      parseAmadeusOffer(rawOffer, idx, destCity, originIata, originTimezone, departureDate),
    );
    return { ok: true, itineraries };
  } catch (error) {
    logger.warn("Amadeus flight-offers fetch failed", {
      originIata,
      destIata,
      departureDate,
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false };
  }
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);

  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export interface VerifyBirthdayTripsDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  nowIso?: string;
}

/**
 * Verify one-way Birthday trip eligibility for up to 25 destination cities
 * using Amadeus Flight Offers Search v2 (REQ-005, DEC-003, DEC-006, DEC-007, DEC-008).
 */
export async function verifyBirthdayTrips(
  request: VerifyDestinationTripsRequest,
  deps?: VerifyBirthdayTripsDeps,
): Promise<VerifyDestinationTripsResponse> {
  const fetchImpl = deps?.fetchImpl ?? globalThis.fetch;
  const env = deps?.env ?? process.env;
  const checkedAtUtc = deps?.nowIso ?? new Date().toISOString();
  const parsedNowMs = Date.parse(checkedAtUtc);
  const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();

  const normalized = validateAndNormalizeRequest(request);
  const configured = isAmadeusConfigured(env);
  const resultsByCityId: Record<string, TripEvaluationResult> = {};

  const baseEval = {
    departureDateFrom: normalized.departureDateFrom,
    departureDateTo: normalized.departureDateTo,
    maxBudget: normalized.maxBudget,
    currency: normalized.currency,
    nominalSolarReturnUtc: normalized.nominalSolarReturnUtc,
    isBirthTimeUncertain: normalized.isBirthTimeUncertain,
    solarReturnWindowStartUtc: normalized.solarReturnWindowStartUtc,
    checkedAtUtc,
  };

  if (!configured) {
    for (const cityId of normalized.destinationCityIds) {
      const destCity = findWorldCityById(cityId);
      const missing: TripMissingData[] = ["provider"];
      if (!normalized.originIata) {
        missing.push("origin_airport");
      }
      if (!destCity || !destCity.iata) {
        missing.push("destination_airport");
      }
      missing.push("schedule", "fare");

      resultsByCityId[cityId] = evaluateOneWayItineraries({
        ...baseEval,
        itineraries: [],
        providerMissingData: missing,
      });
    }

    return {
      provider: "amadeus",
      providerConfigured: false,
      originIata: normalized.originIata,
      departureDateFrom: normalized.departureDateFrom,
      departureDateTo: normalized.departureDateTo,
      maxBudget: normalized.maxBudget,
      currency: normalized.currency,
      checkedAtUtc,
      resultsByCityId,
    };
  }

  if (!normalized.originIata) {
    for (const cityId of normalized.destinationCityIds) {
      const destCity = findWorldCityById(cityId);
      const missing: TripMissingData[] = ["origin_airport"];
      if (!destCity || !destCity.iata) {
        missing.push("destination_airport");
      }
      resultsByCityId[cityId] = evaluateOneWayItineraries({
        ...baseEval,
        itineraries: [],
        providerMissingData: missing,
      });
    }

    return {
      provider: "amadeus",
      providerConfigured: true,
      originIata: null,
      departureDateFrom: normalized.departureDateFrom,
      departureDateTo: normalized.departureDateTo,
      maxBudget: normalized.maxBudget,
      currency: normalized.currency,
      checkedAtUtc,
      resultsByCityId,
    };
  }

  const originIata = normalized.originIata;
  const originTimezone = normalized.originCity?.timezone ?? null;
  const citiesToQuery: WorldCity[] = [];

  for (const cityId of normalized.destinationCityIds) {
    const destCity = findWorldCityById(cityId);
    if (!destCity || !destCity.iata) {
      resultsByCityId[cityId] = evaluateOneWayItineraries({
        ...baseEval,
        itineraries: [],
        providerMissingData: ["destination_airport"],
      });
      continue;
    }

    if (destCity.iata.trim().toUpperCase() === originIata) {
      resultsByCityId[cityId] = evaluateOneWayItineraries({
        ...baseEval,
        itineraries: [],
      });
      continue;
    }

    citiesToQuery.push(destCity);
  }

  if (citiesToQuery.length > 0) {
    const { clientId, clientSecret, baseUrl } = readCredentials(env);
    let accessToken: string | null = null;
    try {
      accessToken = await getAmadeusAccessToken({
        clientId,
        clientSecret,
        baseUrl,
        fetchImpl,
        nowMs,
      });
    } catch (error) {
      logger.warn("Amadeus OAuth acquisition failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    if (!accessToken) {
      for (const destCity of citiesToQuery) {
        resultsByCityId[destCity.id] = evaluateOneWayItineraries({
          ...baseEval,
          itineraries: [],
          providerMissingData: ["schedule", "fare"],
        });
      }
    } else {
      const collected = new Map<
        string,
        { itineraries: CandidateOneWayItinerary[]; hadFailure: boolean }
      >();
      for (const destCity of citiesToQuery) {
        collected.set(destCity.id, { itineraries: [], hadFailure: false });
      }

      const tasks: Array<{ destCity: WorldCity; date: string }> = [];
      for (const destCity of citiesToQuery) {
        for (const date of normalized.dates) {
          tasks.push({ destCity, date });
        }
      }

      const token = accessToken;
      await runWithConcurrency(tasks, MAX_CONCURRENT_FETCHES, async ({ destCity, date }) => {
        const bucket = collected.get(destCity.id)!;
        const result = await fetchOneWayOffersForDate({
          baseUrl,
          accessToken: token,
          originIata,
          originTimezone,
          destCity,
          departureDate: date,
          currency: normalized.currency,
          fetchImpl,
        });
        if (result.ok) {
          bucket.itineraries.push(...result.itineraries);
        } else {
          if (result.status === 401) {
            getTokenCache(fetchImpl).delete(`${baseUrl}|${clientId}`);
          }
          bucket.hadFailure = true;
        }
      });

      for (const destCity of citiesToQuery) {
        const bucket = collected.get(destCity.id)!;
        const evaluated = evaluateOneWayItineraries({
          ...baseEval,
          itineraries: bucket.itineraries,
        });

        // If any date query failed and we did not already find a confirmed itinerary,
        // mark unverified rather than falsely claiming ineligible (REQ-005).
        if (bucket.hadFailure && evaluated.status !== "confirmed") {
          resultsByCityId[destCity.id] = evaluateOneWayItineraries({
            ...baseEval,
            itineraries: [],
            providerMissingData: ["schedule", "fare"],
          });
        } else {
          resultsByCityId[destCity.id] = evaluated;
        }
      }
    }
  }

  return {
    provider: "amadeus",
    providerConfigured: true,
    originIata,
    departureDateFrom: normalized.departureDateFrom,
    departureDateTo: normalized.departureDateTo,
    maxBudget: normalized.maxBudget,
    currency: normalized.currency,
    checkedAtUtc,
    resultsByCityId,
  };
}
