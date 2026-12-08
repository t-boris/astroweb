import { beforeEach, describe, expect, it, vi } from "vitest";
import { constants } from "sweph";
import { createFakeFirestore, type FakeFirestore } from "./helpers/fakeFirestore";

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeFirestore,
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => h.fake.db,
  FieldValue: { serverTimestamp: () => "TS" },
}));

import { calcPlanetPosition, computeHouseCusps } from "../astro/ephemeris";
import {
  computeDestinationMapForBirth,
  computeSkySnapshot,
  dateTimeToJd,
  DestinationMapValidationError,
  findSolarReturnJd,
  jdToUtcIso,
} from "../astro/destinationMap";
import {
  clearAmadeusTokenCache,
  isAmadeusConfigured,
  TripVerificationValidationError,
  verifyBirthdayTrips,
} from "../services/amadeusTrips";
import { getDestinationMap, verifyDestinationTrips } from "../api/destinationMap";
import type { Profile } from "../types";
import {
  DESTINATION_GOALS,
  evaluateLocationForGoal,
  findWorldCityById,
  normalizeLongitudeDeg,
  shortestAngularSeparation,
  signedAngularDelta,
  type VerifyDestinationTripsRequest,
} from "../vendor/chart-core";
import { DateTime } from "luxon";

type Callable = { run: (req: unknown) => Promise<unknown> };
const callFn = (fn: unknown, data: Record<string, unknown>, uid: string | null = null) =>
  (fn as Callable).run({
    data,
    auth: uid ? { uid } : undefined,
    rawRequest: { headers: {} },
  });

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: "prof-1",
    ownerDeviceId: "dev-1",
    ownerUid: "uid-1",
    name: "Test User",
    birthDate: "1990-06-15",
    birthTime: "12:00",
    timeUnknown: false,
    birthPlace: "London, UK",
    lat: 51.5074,
    lng: -0.1278,
    timezone: "UTC",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeAmadeusOffer(overrides: {
  id?: string;
  departureIata?: string;
  departureAt?: string | null;
  arrivalIata?: string;
  arrivalAt?: string | null;
  carrierCode?: string;
  extraSegments?: Array<{
    departure: { iataCode: string; at: string };
    arrival: { iataCode: string; at: string };
    carrierCode: string;
  }>;
  grandTotal?: string | null;
  total?: string | null;
  currency?: string | null;
  numberOfBookableSeats?: number | null;
} = {}) {
  const firstSegment = {
    departure: {
      iataCode: overrides.departureIata ?? "LHR",
      ...(overrides.departureAt === null ? {} : { at: overrides.departureAt ?? "2027-06-14T08:00:00" }),
    },
    arrival: {
      iataCode: overrides.arrivalIata ?? "WAW",
      ...(overrides.arrivalAt === null ? {} : { at: overrides.arrivalAt ?? "2027-06-14T11:30:00" }),
    },
    carrierCode: overrides.carrierCode ?? "LO",
  };

  const segments = [firstSegment, ...(overrides.extraSegments ?? [])];

  const price: Record<string, string> = {};
  if (overrides.currency !== null) {
    price.currency = overrides.currency ?? "EUR";
  }
  if (overrides.grandTotal !== null) {
    price.grandTotal = overrides.grandTotal ?? "149.50";
  }
  if (overrides.total !== null) {
    price.total = overrides.total ?? "149.50";
  }

  return {
    type: "flight-offer",
    id: overrides.id ?? "1",
    ...(overrides.numberOfBookableSeats === undefined
      ? { numberOfBookableSeats: 4 }
      : overrides.numberOfBookableSeats === null
        ? {}
        : { numberOfBookableSeats: overrides.numberOfBookableSeats }),
    itineraries: [{ segments }],
    price,
  };
}

const VALID_AMADEUS_ENV: NodeJS.ProcessEnv = {
  AMADEUS_CLIENT_ID: "test-client-id",
  AMADEUS_CLIENT_SECRET: "test-client-secret",
  AMADEUS_BASE_URL: "https://test.api.amadeus.com",
};

beforeEach(() => {
  h.fake = createFakeFirestore();
  clearAmadeusTokenCache();
});

// ---------------------------------------------------------------------------
// 1. Astronomy & Swiss Ephemeris Calculation Tests
// ---------------------------------------------------------------------------

describe("destinationMap astronomy engine (sweph)", () => {
  it("matches REQ-003 AC6 demo values: Relocation London ~0.20° and Birthday 2027 Warsaw ~0.65°", () => {
    const london = findWorldCityById("london-gb")!;
    const warsaw = findWorldCityById("warsaw-pl")!;
    expect(london).not.toBeNull();
    expect(warsaw).not.toBeNull();

    // Relocation mode demo
    const reloc = computeDestinationMapForBirth({
      demo: true,
      mode: "relocation",
    });
    expect(reloc.isDemo).toBe(true);
    expect(reloc.mode).toBe("relocation");
    expect(reloc.year).toBeNull();
    expect(reloc.unavailableReason).toBeNull();
    expect(reloc.nominalBirthUtc).toBe("1990-06-15T12:00:00.000Z");
    expect(reloc.nominalCalculationUtc).toBe("1990-06-15T12:00:00.000Z");
    expect(reloc.solarReturnWindowStartUtc).toBeNull();
    expect(reloc.solarReturnWindowEndUtc).toBeNull();
    expect(reloc.isBirthTimeUncertain).toBe(false);
    expect(reloc.currentCity).toBeNull();
    expect(reloc.nominalSnapshot).not.toBeNull();
    expect(reloc.sampleSnapshots).toHaveLength(1);

    const londonEval = evaluateLocationForGoal(
      reloc.nominalSnapshot!,
      reloc.sampleSnapshots,
      "public-role",
      london,
    );
    expect(londonEval.band).toBe("inner");
    expect(londonEval.nominalSeparationDeg).toBeLessThan(0.25);
    expect(londonEval.nominalSeparationDeg).toBeGreaterThan(0.15);

    // Birthday mode demo (defaults to year 2027)
    const bday = computeDestinationMapForBirth({
      demo: true,
      mode: "birthday",
    });
    expect(bday.isDemo).toBe(true);
    expect(bday.mode).toBe("birthday");
    expect(bday.year).toBe(2027);
    expect(bday.unavailableReason).toBeNull();
    expect(bday.nominalBirthUtc).toBe("1990-06-15T12:00:00.000Z");
    expect(bday.nominalCalculationUtc).toMatch(/^2027-06-1[456]T/);
    expect(bday.solarReturnWindowStartUtc).toBeNull();
    expect(bday.solarReturnWindowEndUtc).toBeNull();
    expect(bday.nominalSnapshot).not.toBeNull();

    // Natal Sun longitude must match Solar Return Sun longitude to < 1e-8°
    expect(
      Math.abs(
        signedAngularDelta(reloc.nominalSnapshot!.sunLon, bday.nominalSnapshot!.sunLon),
      ),
    ).toBeLessThan(1e-8);

    const warsawEval = evaluateLocationForGoal(
      bday.nominalSnapshot!,
      bday.sampleSnapshots,
      "public-role",
      warsaw,
    );
    expect(warsawEval.band).toBe("inner");
    expect(warsawEval.nominalSeparationDeg).toBeGreaterThanOrEqual(0.6);
    expect(warsawEval.nominalSeparationDeg).toBeLessThanOrEqual(0.7);
  });

  it("cross-checks evaluateLocationForGoal against direct sweph computeHouseCusps (< 1e-9°) across cities and all 3 goals", () => {
    const cityIds = [
      "london-gb",
      "warsaw-pl",
      "tokyo-jp",
      "new-york-us",
      "sydney-au",
      "buenos-aires-ar",
      "reykjavik-is",
      "cape-town-za",
      "honolulu-us",
    ];
    const cities = cityIds.map((id) => findWorldCityById(id)!);

    for (const mode of ["relocation", "birthday"] as const) {
      const resp = computeDestinationMapForBirth({
        demo: true,
        mode,
        year: mode === "birthday" ? 2027 : undefined,
      });
      const snapshot = resp.nominalSnapshot!;
      const jd = snapshot.jd;

      const swephSun = calcPlanetPosition(jd, constants.SE_SUN).longitude;
      const swephVenus = calcPlanetPosition(jd, constants.SE_VENUS).longitude;
      const swephMoon = calcPlanetPosition(jd, constants.SE_MOON).longitude;

      for (const city of cities) {
        const directHouses = computeHouseCusps(jd, city.lat, city.lng, "W");
        const directMc = normalizeLongitudeDeg(directHouses.mc);
        const directIc = normalizeLongitudeDeg(directHouses.mc + 180);
        const directDsc = normalizeLongitudeDeg(directHouses.ascendant + 180);

        for (const goal of DESTINATION_GOALS) {
          const evaluated = evaluateLocationForGoal(snapshot, resp.sampleSnapshots, goal, city);
          const expectedPlanet =
            goal === "public-role"
              ? swephSun
              : goal === "partnership"
                ? swephVenus
                : swephMoon;
          const expectedAngle =
            goal === "public-role"
              ? directMc
              : goal === "partnership"
                ? directDsc
                : directIc;
          const expectedSep = shortestAngularSeparation(expectedPlanet, expectedAngle);

          expect(Math.abs(evaluated.nominalSeparationDeg - expectedSep)).toBeLessThan(1e-9);
          expect(
            Math.abs(signedAngularDelta(evaluated.localAngleLon, expectedAngle)),
          ).toBeLessThan(1e-9);
        }
      }
    }
  });

  it("solves solar return accurately for Feb 29, vernal equinox 0° wrap, and Jan 1 / Dec 31 boundaries", () => {
    const cases: Array<{ iso: string; targetYear: number; month: number; day: number }> = [
      { iso: "1992-02-29T12:00:00Z", targetYear: 2027, month: 2, day: 29 },
      { iso: "1992-02-29T12:00:00Z", targetYear: 2028, month: 2, day: 29 },
      { iso: "1990-03-21T00:05:00Z", targetYear: 2027, month: 3, day: 21 },
      { iso: "1990-01-01T12:00:00Z", targetYear: 2027, month: 1, day: 1 },
      { iso: "1990-12-31T12:00:00Z", targetYear: 2027, month: 12, day: 31 },
    ];

    for (const c of cases) {
      const birthJd = dateTimeToJd(DateTime.fromISO(c.iso, { zone: "utc" }));
      const natalSunLon = calcPlanetPosition(birthJd, constants.SE_SUN).longitude;
      const srJd = findSolarReturnJd(natalSunLon, c.targetYear, c.month, c.day);
      const srSunLon = calcPlanetPosition(srJd, constants.SE_SUN).longitude;
      const srIso = jdToUtcIso(srJd);

      expect(Math.abs(signedAngularDelta(natalSunLon, srSunLon))).toBeLessThan(1e-8);
      expect(srIso.startsWith(`${c.targetYear}-`)).toBe(true);
    }
  });

  it("keeps nominalCalculationUtc fixed across cities while updating when Birthday year changes", () => {
    const profile = makeProfile({
      birthDate: "1988-09-22",
      birthTime: "15:30",
      timezone: "Europe/Berlin",
    });

    const bday2026 = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2026,
      birthTimeInterval: { kind: "symmetric", halfWidthMinutes: 20 },
    });
    const bday2027 = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2027,
      birthTimeInterval: { kind: "symmetric", halfWidthMinutes: 20 },
    });

    // Evaluating different cities uses the same fixed calculation instant
    const london = findWorldCityById("london-gb")!;
    const tokyo = findWorldCityById("tokyo-jp")!;
    const rLondon = evaluateLocationForGoal(
      bday2027.nominalSnapshot!,
      bday2027.sampleSnapshots,
      "public-role",
      london,
    );
    const rTokyo = evaluateLocationForGoal(
      bday2027.nominalSnapshot!,
      bday2027.sampleSnapshots,
      "public-role",
      tokyo,
    );
    expect(rLondon.planetLon).toBe(rTokyo.planetLon);
    expect(bday2027.nominalCalculationUtc).toBe(bday2027.nominalSnapshot!.utc);

    // Changing year changes nominalCalculationUtc, window bounds, and sky snapshots
    expect(bday2026.nominalCalculationUtc).not.toBe(bday2027.nominalCalculationUtc);
    expect(bday2026.solarReturnWindowStartUtc).not.toBe(bday2027.solarReturnWindowStartUtc);
    expect(bday2026.solarReturnWindowEndUtc).not.toBe(bday2027.solarReturnWindowEndUtc);
    expect(bday2026.nominalSnapshot!.jd).not.toBe(bday2027.nominalSnapshot!.jd);
    expect(bday2026.nominalCalculationUtc).toMatch(/^2026-09-/);
    expect(bday2027.nominalCalculationUtc).toMatch(/^2027-09-/);
  });

  it("handles unknown birth time without interval vs with custom 10:00-12:00 interval (DEC-009)", () => {
    const profile = makeProfile({
      birthDate: "1990-06-15",
      birthTime: null,
      timeUnknown: true,
      timezone: "Europe/Berlin",
      currentPlace: "Warsaw, Poland",
      currentLat: 52.2297,
      currentLng: 21.0122,
    });

    // Without interval -> unavailable
    const unavailable = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2027,
    });
    expect(unavailable.unavailableReason).toBe("unknown_birth_time_no_interval");
    expect(unavailable.nominalSnapshot).toBeNull();
    expect(unavailable.sampleSnapshots).toEqual([]);
    expect(unavailable.nominalBirthUtc).toBeNull();
    expect(unavailable.nominalCalculationUtc).toBeNull();
    expect(unavailable.solarReturnWindowStartUtc).toBeNull();
    expect(unavailable.solarReturnWindowEndUtc).toBeNull();
    expect(unavailable.birthDate).toBe("1990-06-15");
    expect(unavailable.birthTimezone).toBe("Europe/Berlin");
    expect(unavailable.profileTimeUnknown).toBe(true);
    expect(unavailable.currentCity).toEqual({
      name: "Warsaw, Poland",
      lat: 52.2297,
      lng: 21.0122,
      timezone: "Europe/Warsaw",
      iata: "WAW",
      matchedCatalogCityId: "warsaw-pl",
    });

    // With custom interval 10:00–12:00 -> midpoint 11:00, 13 sample snapshots, non-empty SR window
    const withCustom = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2027,
      birthTimeInterval: { kind: "custom", startTime: "10:00", endTime: "12:00" },
    });
    expect(withCustom.unavailableReason).toBeNull();
    expect(withCustom.profileTimeUnknown).toBe(true);
    expect(withCustom.isBirthTimeUncertain).toBe(true);
    expect(withCustom.nominalBirthLocalTime).toBe("11:00");
    expect(withCustom.birthIntervalStartLocal).toBe("10:00");
    expect(withCustom.birthIntervalEndLocal).toBe("12:00");
    expect(withCustom.uncertaintyHalfMinutes).toBe(60);
    // Europe/Berlin in June is CEST (UTC+2), so 11:00 local = 09:00 UTC
    expect(withCustom.nominalBirthUtc).toBe("1990-06-15T09:00:00.000Z");
    expect(withCustom.birthIntervalStartUtc).toBe("1990-06-15T08:00:00.000Z");
    expect(withCustom.birthIntervalEndUtc).toBe("1990-06-15T10:00:00.000Z");
    expect(withCustom.sampleSnapshots).toHaveLength(13);
    expect(withCustom.nominalSnapshot).not.toBeNull();
    expect(withCustom.solarReturnWindowStartUtc).not.toBeNull();
    expect(withCustom.solarReturnWindowEndUtc).not.toBeNull();
    expect(Date.parse(withCustom.solarReturnWindowStartUtc!)).toBeLessThan(
      Date.parse(withCustom.nominalCalculationUtc!),
    );
    expect(Date.parse(withCustom.nominalCalculationUtc!)).toBeLessThan(
      Date.parse(withCustom.solarReturnWindowEndUtc!),
    );

    // Samples strictly sorted ascending
    for (let i = 1; i < withCustom.sampleSnapshots.length; i++) {
      expect(withCustom.sampleSnapshots[i].jd).toBeGreaterThan(
        withCustom.sampleSnapshots[i - 1].jd,
      );
    }

    // Degenerate custom interval start === end treated as exact
    const exactCustom = computeDestinationMapForBirth({
      profile,
      mode: "relocation",
      birthTimeInterval: { kind: "custom", startTime: "11:00", endTime: "11:00" },
    });
    expect(exactCustom.isBirthTimeUncertain).toBe(false);
    expect(exactCustom.sampleSnapshots).toHaveLength(1);
    expect(exactCustom.nominalBirthLocalTime).toBe("11:00");
  });

  it("defaults to ±birthEstimate.timeAccuracyMinutes when omitted and resolves currentCity", () => {
    const profile = makeProfile({
      birthDate: "1990-06-15",
      birthTime: "12:00",
      timezone: "UTC",
      birthEstimate: { source: "chart_image", timeAccuracyMinutes: 12 },
      currentPlace: "London",
      currentLat: 51.51,
      currentLng: -0.13,
    });

    const resp = computeDestinationMapForBirth({
      profile,
      mode: "relocation",
    });

    expect(resp.isBirthTimeUncertain).toBe(true);
    expect(resp.uncertaintyHalfMinutes).toBe(12);
    expect(resp.profileEstimatedHalfMinutes).toBe(12);
    expect(resp.birthIntervalStartUtc).toBe("1990-06-15T11:48:00.000Z");
    expect(resp.birthIntervalEndUtc).toBe("1990-06-15T12:12:00.000Z");
    expect(resp.sampleSnapshots).toHaveLength(13);
    expect(resp.currentCity).toEqual({
      name: "London",
      lat: 51.51,
      lng: -0.13,
      timezone: "Europe/London",
      iata: "LON",
      matchedCatalogCityId: "london-gb",
    });

    // Explicit exact override clears uncertainty
    const exactOverride = computeDestinationMapForBirth({
      profile,
      mode: "relocation",
      birthTimeInterval: { kind: "exact" },
    });
    expect(exactOverride.isBirthTimeUncertain).toBe(false);
    expect(exactOverride.uncertaintyHalfMinutes).toBe(0);
    expect(exactOverride.profileEstimatedHalfMinutes).toBe(12);
    expect(exactOverride.sampleSnapshots).toHaveLength(1);

    // Remote currentPlace (> 80 km from any catalog city) still resolves timezone, with null iata/catalog match
    const remoteResp = computeDestinationMapForBirth({
      profile: makeProfile({
        currentPlace: "Bozeman, MT",
        currentLat: 45.677,
        currentLng: -111.0429,
      }),
      mode: "relocation",
    });
    expect(remoteResp.currentCity).toEqual({
      name: "Bozeman, MT",
      lat: 45.677,
      lng: -111.0429,
      timezone: "America/Denver",
      iata: null,
      matchedCatalogCityId: null,
    });
  });

  it("rejects invalid mode, year, and birthTimeInterval values", () => {
    const profile = makeProfile();

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "birthday",
        year: 1850,
      }),
    ).toThrow(DestinationMapValidationError);

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "relocation",
        birthTimeInterval: { kind: "symmetric", halfWidthMinutes: 800 },
      }),
    ).toThrow(DestinationMapValidationError);

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "relocation",
        birthTimeInterval: { kind: "custom", startTime: "15:00", endTime: "10:00" },
      }),
    ).toThrow(DestinationMapValidationError);

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "relocation",
        birthTimeInterval: { kind: "custom", startTime: "25:00", endTime: "25:30" },
      }),
    ).toThrow(DestinationMapValidationError);

    // Sanity check computeSkySnapshot UTC conversion round-trip
    const snap = computeSkySnapshot(dateTimeToJd(DateTime.fromISO("1990-06-15T12:00:00Z")));
    expect(snap.utc).toBe("1990-06-15T12:00:00.000Z");
  });
});

// ---------------------------------------------------------------------------
// 2. Amadeus One-Way Trip Adapter Tests
// ---------------------------------------------------------------------------

describe("amadeusTrips one-way birthday trip verification", () => {
  const baseRequest: VerifyDestinationTripsRequest = {
    originCityId: "london-gb",
    departureDateFrom: "2027-06-14",
    departureDateTo: "2027-06-14",
    maxBudget: 300,
    currency: "EUR",
    nominalSolarReturnUtc: "2027-06-15T10:30:00.000Z",
    isBirthTimeUncertain: false,
    solarReturnWindowStartUtc: null,
    destinationCityIds: ["warsaw-pl"],
  };

  it("reports providerConfigured=false and unverified when credentials are unset", async () => {
    expect(isAmadeusConfigured({ AMADEUS_CLIENT_ID: "unset", AMADEUS_CLIENT_SECRET: "abc" })).toBe(
      false,
    );
    expect(isAmadeusConfigured({ AMADEUS_CLIENT_ID: "", AMADEUS_CLIENT_SECRET: "abc" })).toBe(
      false,
    );
    expect(isAmadeusConfigured(VALID_AMADEUS_ENV)).toBe(true);

    const fetchMock = vi.fn();
    const res = await verifyBirthdayTrips(
      {
        ...baseRequest,
        destinationCityIds: ["warsaw-pl", "andorra-la-vella-ad"],
      },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        env: { AMADEUS_CLIENT_ID: "unset", AMADEUS_CLIENT_SECRET: "unset" },
        nowIso: "2027-01-10T00:00:00.000Z",
      },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.provider).toBe("amadeus");
    expect(res.providerConfigured).toBe(false);
    expect(res.originIata).toBe("LON");
    expect(res.resultsByCityId["warsaw-pl"].status).toBe("unverified");
    expect(res.resultsByCityId["warsaw-pl"].reason).toBe("missing_provider");
    expect(res.resultsByCityId["warsaw-pl"].missingData).toEqual(
      expect.arrayContaining(["provider", "schedule", "fare"]),
    );
    expect(res.resultsByCityId["andorra-la-vella-ad"].status).toBe("unverified");
    expect(res.resultsByCityId["andorra-la-vella-ad"].missingData).toEqual(
      expect.arrayContaining(["provider", "destination_airport", "schedule", "fare"]),
    );
  });

  it("marks cities without destination IATA (Andorra) and missing origin IATA as unverified", async () => {
    const fetchMock = vi.fn();

    // Missing origin airport
    const missingOriginRes = await verifyBirthdayTrips(
      {
        ...baseRequest,
        originCityId: "andorra-la-vella-ad",
        originIata: null,
        destinationCityIds: ["warsaw-pl"],
      },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        env: VALID_AMADEUS_ENV,
      },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(missingOriginRes.originIata).toBeNull();
    expect(missingOriginRes.resultsByCityId["warsaw-pl"].status).toBe("unverified");
    expect(missingOriginRes.resultsByCityId["warsaw-pl"].reason).toBe("missing_origin_airport");
    expect(missingOriginRes.resultsByCityId["warsaw-pl"].missingData).toContain("origin_airport");

    // Missing destination airport & same-airport ineligible
    const missingDestRes = await verifyBirthdayTrips(
      {
        ...baseRequest,
        originIata: "LON",
        destinationCityIds: ["andorra-la-vella-ad", "london-gb"],
      },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        env: VALID_AMADEUS_ENV,
      },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(missingDestRes.resultsByCityId["andorra-la-vella-ad"].status).toBe("unverified");
    expect(missingDestRes.resultsByCityId["andorra-la-vella-ad"].reason).toBe(
      "missing_destination_airport",
    );
    expect(missingDestRes.resultsByCityId["andorra-la-vella-ad"].missingData).toContain(
      "destination_airport",
    );
    expect(missingDestRes.resultsByCityId["london-gb"].status).toBe("ineligible");
    expect(missingDestRes.resultsByCityId["london-gb"].reason).toBe("no_itineraries_found");
  });

  it("confirms valid one-way Amadeus offer arriving before solar return and caches OAuth token", async () => {
    let oauthCalls = 0;
    const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith("/v1/security/oauth2/token")) {
        oauthCalls += 1;
        return jsonResponse({ access_token: "tok-123", expires_in: 1799 });
      }
      if (url.includes("/v2/shopping/flight-offers")) {
        expect(url).toContain("originLocationCode=LON");
        expect(url).toContain("destinationLocationCode=WAW");
        expect(url).toContain("departureDate=2027-06-14");
        expect(url).toContain("adults=1");
        expect(url).toContain("currencyCode=EUR");
        return jsonResponse({
          data: [
            makeAmadeusOffer({
              id: "offer-1",
              departureIata: "LHR",
              departureAt: "2027-06-14T08:00:00",
              arrivalIata: "WAW",
              // 2027-06-14 11:30 Europe/Warsaw (CEST = UTC+2) -> 2027-06-14T09:30:00.000Z
              arrivalAt: "2027-06-14T11:30:00",
              carrierCode: "LO",
              grandTotal: "189.00",
              currency: "EUR",
            }),
          ],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const first = await verifyBirthdayTrips(baseRequest, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      env: VALID_AMADEUS_ENV,
      nowIso: "2027-06-01T00:00:00.000Z",
    });

    expect(first.providerConfigured).toBe(true);
    const waw = first.resultsByCityId["warsaw-pl"];
    expect(waw.status).toBe("confirmed");
    expect(waw.qualifies).toBe(true);
    expect(waw.reason).toBe("qualifying_confirmed");
    expect(waw.bestItinerary).not.toBeNull();
    expect(waw.bestItinerary!.arrivalUtc).toBe("2027-06-14T09:30:00.000Z");
    expect(waw.bestItinerary!.fareAmount).toBe(189);
    expect(waw.bestItinerary!.fareCurrency).toBe("EUR");
    expect(waw.bestItinerary!.carrierCode).toBe("LO");
    expect(waw.bestItinerary!.stops).toBe(0);

    // Second call with same fetchImpl within token TTL reuses cached OAuth token
    await verifyBirthdayTrips(baseRequest, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      env: VALID_AMADEUS_ENV,
      nowIso: "2027-06-01T00:05:00.000Z",
    });
    expect(oauthCalls).toBe(1);
  });

  it("distinguishes confirmed, conditional, and exact-boundary rejected arrivals under uncertain birth time (DEC-007)", async () => {
    // Warsaw in June is CEST (UTC+2)
    // solarReturnWindowStartUtc = 2027-06-15T09:30:00.000Z (11:30 local WAW)
    // nominalSolarReturnUtc     = 2027-06-15T10:30:00.000Z (12:30 local WAW)
    const uncertainReq: VerifyDestinationTripsRequest = {
      ...baseRequest,
      departureDateFrom: "2027-06-15",
      departureDateTo: "2027-06-15",
      isBirthTimeUncertain: true,
      solarReturnWindowStartUtc: "2027-06-15T09:30:00.000Z",
      nominalSolarReturnUtc: "2027-06-15T10:30:00.000Z",
    };

    const runWithArrivalLocal = async (arrivalAtLocal: string) => {
      const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url = String(input);
        if (url.endsWith("/v1/security/oauth2/token")) {
          return jsonResponse({ access_token: "tok-uncertain", expires_in: 1799 });
        }
        return jsonResponse({
          data: [
            makeAmadeusOffer({
              departureAt: "2027-06-15T06:00:00",
              arrivalAt: arrivalAtLocal,
              grandTotal: "150.00",
              currency: "EUR",
            }),
          ],
        });
      });

      const res = await verifyBirthdayTrips(uncertainReq, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        env: VALID_AMADEUS_ENV,
      });
      return res.resultsByCityId["warsaw-pl"];
    };

    // 11:00 CEST = 09:00 UTC < 09:30 UTC window start -> confirmed
    const beforeWindow = await runWithArrivalLocal("2027-06-15T11:00:00");
    expect(beforeWindow.status).toBe("confirmed");
    expect(beforeWindow.qualifies).toBe(true);

    // 11:45 CEST = 09:45 UTC inside [09:30, 10:30) -> conditional
    const insideWindow = await runWithArrivalLocal("2027-06-15T11:45:00");
    expect(insideWindow.status).toBe("conditional");
    expect(insideWindow.qualifies).toBe(true);
    expect(insideWindow.reason).toBe("qualifying_conditional");

    // 12:30 CEST = 10:30 UTC === nominalSolarReturnUtc -> rejected (ineligible)
    const atExactNominal = await runWithArrivalLocal("2027-06-15T12:30:00");
    expect(atExactNominal.status).toBe("ineligible");
    expect(atExactNominal.qualifies).toBe(false);
    expect(atExactNominal.reason).toBe("arrives_at_or_after_return");
  });

  it("marks incomplete offers (missing arrival time or missing price) as unverified naming schedule/fare", async () => {
    const runWithOffer = async (offer: ReturnType<typeof makeAmadeusOffer>) => {
      const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url = String(input);
        if (url.endsWith("/v1/security/oauth2/token")) {
          return jsonResponse({ access_token: "tok-inc", expires_in: 1799 });
        }
        return jsonResponse({ data: [offer] });
      });
      const res = await verifyBirthdayTrips(baseRequest, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        env: VALID_AMADEUS_ENV,
      });
      return res.resultsByCityId["warsaw-pl"];
    };

    const missingArrival = await runWithOffer(makeAmadeusOffer({ arrivalAt: null }));
    expect(missingArrival.status).toBe("unverified");
    expect(missingArrival.missingData).toContain("schedule");

    const missingPrice = await runWithOffer(
      makeAmadeusOffer({ grandTotal: null, total: null }),
    );
    expect(missingPrice.status).toBe("unverified");
    expect(missingPrice.missingData).toContain("fare");

    const zeroSeats = await runWithOffer(makeAmadeusOffer({ numberOfBookableSeats: 0 }));
    expect(zeroSeats.status).toBe("unverified");
    expect(zeroSeats.missingData).toContain("fare");
  });

  it("marks over-budget offers as ineligible and provider 500 errors as unverified", async () => {
    // Over budget
    const overBudgetFetch = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith("/v1/security/oauth2/token")) {
        return jsonResponse({ access_token: "tok-ob", expires_in: 1799 });
      }
      return jsonResponse({
        data: [makeAmadeusOffer({ grandTotal: "450.00", currency: "EUR" })],
      });
    });

    const overBudgetRes = await verifyBirthdayTrips(baseRequest, {
      fetchImpl: overBudgetFetch as unknown as typeof fetch,
      env: VALID_AMADEUS_ENV,
    });
    expect(overBudgetRes.resultsByCityId["warsaw-pl"].status).toBe("ineligible");
    expect(overBudgetRes.resultsByCityId["warsaw-pl"].reason).toBe("over_budget");

    // Provider 500 error -> unverified (never falsely ineligible)
    const serverErrorFetch = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith("/v1/security/oauth2/token")) {
        return jsonResponse({ access_token: "tok-err", expires_in: 1799 });
      }
      return jsonResponse({ errors: [{ status: 500, title: "Internal Error" }] }, 500);
    });

    const serverErrorRes = await verifyBirthdayTrips(baseRequest, {
      fetchImpl: serverErrorFetch as unknown as typeof fetch,
      env: VALID_AMADEUS_ENV,
    });
    expect(serverErrorRes.resultsByCityId["warsaw-pl"].status).toBe("unverified");
    expect(serverErrorRes.resultsByCityId["warsaw-pl"].missingData).toEqual(
      expect.arrayContaining(["schedule", "fare"]),
    );

    // Partial multi-date failure: day 1 fails (500), day 2 has confirmed offer -> still confirmed
    const partialWithConfirmedFetch = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith("/v1/security/oauth2/token")) {
        return jsonResponse({ access_token: "tok-part", expires_in: 1799 });
      }
      if (url.includes("departureDate=2027-06-13")) {
        return jsonResponse({ errors: [{ status: 500 }] }, 500);
      }
      return jsonResponse({
        data: [
          makeAmadeusOffer({
            departureAt: "2027-06-14T08:00:00",
            arrivalAt: "2027-06-14T11:30:00",
            grandTotal: "120.00",
            currency: "EUR",
          }),
        ],
      });
    });

    const partialConfirmedRes = await verifyBirthdayTrips(
      {
        ...baseRequest,
        departureDateFrom: "2027-06-13",
        departureDateTo: "2027-06-14",
      },
      {
        fetchImpl: partialWithConfirmedFetch as unknown as typeof fetch,
        env: VALID_AMADEUS_ENV,
      },
    );
    expect(partialConfirmedRes.resultsByCityId["warsaw-pl"].status).toBe("confirmed");

    // Partial multi-date failure: day 1 fails (500), day 2 returns [] -> unverified (NOT falsely ineligible)
    const partialWithEmptyFetch = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith("/v1/security/oauth2/token")) {
        return jsonResponse({ access_token: "tok-part2", expires_in: 1799 });
      }
      if (url.includes("departureDate=2027-06-13")) {
        return jsonResponse({ errors: [{ status: 500 }] }, 500);
      }
      return jsonResponse({ data: [] });
    });

    const partialEmptyRes = await verifyBirthdayTrips(
      {
        ...baseRequest,
        departureDateFrom: "2027-06-13",
        departureDateTo: "2027-06-14",
      },
      {
        fetchImpl: partialWithEmptyFetch as unknown as typeof fetch,
        env: VALID_AMADEUS_ENV,
      },
    );
    expect(partialEmptyRes.resultsByCityId["warsaw-pl"].status).toBe("unverified");
    expect(partialEmptyRes.resultsByCityId["warsaw-pl"].missingData).toEqual(
      expect.arrayContaining(["schedule", "fare"]),
    );

    // OAuth failure marks queried cities as unverified
    const oauthFailFetch = vi.fn(async () => jsonResponse({ error: "invalid_client" }, 500));
    const oauthFailRes = await verifyBirthdayTrips(baseRequest, {
      fetchImpl: oauthFailFetch as unknown as typeof fetch,
      env: VALID_AMADEUS_ENV,
    });
    expect(oauthFailRes.resultsByCityId["warsaw-pl"].status).toBe("unverified");
    expect(oauthFailRes.resultsByCityId["warsaw-pl"].missingData).toEqual(
      expect.arrayContaining(["schedule", "fare"]),
    );
  });

  it("parses multi-segment connecting offers, falls back to price.total, and bounds fetch concurrency to 4", async () => {
    let activeFetches = 0;
    let peakFetches = 0;

    const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith("/v1/security/oauth2/token")) {
        return jsonResponse({ access_token: "tok-conn", expires_in: 1799 });
      }
      activeFetches += 1;
      peakFetches = Math.max(peakFetches, activeFetches);
      await new Promise((resolve) => setTimeout(resolve, 15));
      activeFetches -= 1;

      return jsonResponse({
        data: [
          makeAmadeusOffer({
            id: "conn-1",
            departureIata: "LHR",
            departureAt: "2027-06-14T06:00:00",
            arrivalIata: "FRA",
            arrivalAt: "2027-06-14T08:30:00",
            carrierCode: "LH",
            extraSegments: [
              {
                departure: { iataCode: "FRA", at: "2027-06-14T09:45:00" },
                arrival: { iataCode: "WAW", at: "2027-06-14T11:30:00" },
                carrierCode: "LH",
              },
            ],
            grandTotal: null,
            total: "215.50",
            currency: "EUR",
          }),
        ],
      });
    });

    const res = await verifyBirthdayTrips(
      {
        ...baseRequest,
        departureDateFrom: "2027-06-13",
        departureDateTo: "2027-06-14",
        destinationCityIds: ["warsaw-pl", "paris-fr", "berlin-de", "prague-cz"],
      },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        env: VALID_AMADEUS_ENV,
      },
    );

    // 4 cities × 2 dates = 8 flight-offers requests; peak concurrency must stay <= 4
    expect(peakFetches).toBeGreaterThan(1);
    expect(peakFetches).toBeLessThanOrEqual(4);

    const waw = res.resultsByCityId["warsaw-pl"];
    expect(waw.status).toBe("confirmed");
    expect(waw.bestItinerary!.stops).toBe(1);
    expect(waw.bestItinerary!.fareAmount).toBe(215.5);
    expect(waw.bestItinerary!.originAirport).toBe("LHR");
    expect(waw.bestItinerary!.destinationAirport).toBe("WAW");
    expect(waw.bestItinerary!.arrivalUtc).toBe("2027-06-14T09:30:00.000Z");
  });

  it("validates date range, budget, currency, originIata, and caps destinationCityIds to 25", async () => {
    await expect(
      verifyBirthdayTrips(
        { ...baseRequest, departureDateFrom: "2027-06-16", departureDateTo: "2027-06-14" },
        { env: { AMADEUS_CLIENT_ID: "unset", AMADEUS_CLIENT_SECRET: "unset" } },
      ),
    ).rejects.toThrow(TripVerificationValidationError);

    await expect(
      verifyBirthdayTrips(
        { ...baseRequest, departureDateFrom: "2027-06-01", departureDateTo: "2027-06-08" },
        { env: { AMADEUS_CLIENT_ID: "unset", AMADEUS_CLIENT_SECRET: "unset" } },
      ),
    ).rejects.toThrow(TripVerificationValidationError);

    await expect(
      verifyBirthdayTrips(
        { ...baseRequest, maxBudget: 0 },
        { env: { AMADEUS_CLIENT_ID: "unset", AMADEUS_CLIENT_SECRET: "unset" } },
      ),
    ).rejects.toThrow(TripVerificationValidationError);

    await expect(
      verifyBirthdayTrips(
        { ...baseRequest, originIata: "INVALID" },
        { env: { AMADEUS_CLIENT_ID: "unset", AMADEUS_CLIENT_SECRET: "unset" } },
      ),
    ).rejects.toThrow(TripVerificationValidationError);

    // 30 city IDs are gracefully capped to 25
    const thirtyIds = Array.from({ length: 30 }, (_, i) => `city-${i}`);
    const capped = await verifyBirthdayTrips(
      { ...baseRequest, destinationCityIds: thirtyIds },
      { env: { AMADEUS_CLIENT_ID: "unset", AMADEUS_CLIENT_SECRET: "unset" } },
    );
    expect(Object.keys(capped.resultsByCityId)).toHaveLength(25);
  });
});

// ---------------------------------------------------------------------------
// 3. Cloud Functions Callables & Ownership Tests
// ---------------------------------------------------------------------------

describe("getDestinationMap & verifyDestinationTrips callables", () => {
  beforeEach(() => {
    h.fake.seed("profiles", "p-owned", {
      ownerUid: "u-owner",
      ownerDeviceId: "d-owner",
      name: "Owner Profile",
      birthDate: "1990-06-15",
      birthTime: "12:00",
      timeUnknown: false,
      birthPlace: "London",
      lat: 51.5074,
      lng: -0.1278,
      timezone: "UTC",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    h.fake.seed("profiles", "p-anon", {
      ownerDeviceId: "d-anon",
      name: "Anon Profile",
      birthDate: "1990-06-15",
      birthTime: "12:00",
      timeUnknown: false,
      birthPlace: "London",
      lat: 51.5074,
      lng: -0.1278,
      timezone: "UTC",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("allows demo=true without profileId or auth on both callables", async () => {
    const mapRes = (await callFn(getDestinationMap, {
      demo: true,
      mode: "relocation",
    })) as { isDemo: boolean; nominalCalculationUtc: string };
    expect(mapRes.isDemo).toBe(true);
    expect(mapRes.nominalCalculationUtc).toBe("1990-06-15T12:00:00.000Z");

    const prevId = process.env.AMADEUS_CLIENT_ID;
    const prevSecret = process.env.AMADEUS_CLIENT_SECRET;
    process.env.AMADEUS_CLIENT_ID = "unset";
    process.env.AMADEUS_CLIENT_SECRET = "unset";
    try {
      const tripRes = (await callFn(verifyDestinationTrips, {
        demo: true,
        originCityId: "london-gb",
        departureDateFrom: "2027-06-14",
        departureDateTo: "2027-06-14",
        maxBudget: 250,
        currency: "EUR",
        nominalSolarReturnUtc: "2027-06-15T10:30:00.000Z",
        isBirthTimeUncertain: false,
        destinationCityIds: ["warsaw-pl"],
      })) as { providerConfigured: boolean; resultsByCityId: Record<string, { status: string }> };

      expect(tripRes.providerConfigured).toBe(false);
      expect(tripRes.resultsByCityId["warsaw-pl"].status).toBe("unverified");
    } finally {
      if (prevId === undefined) delete process.env.AMADEUS_CLIENT_ID;
      else process.env.AMADEUS_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.AMADEUS_CLIENT_SECRET;
      else process.env.AMADEUS_CLIENT_SECRET = prevSecret;
    }
  });

  it("enforces ownership and not-found checks on getDestinationMap", async () => {
    // Missing profile -> not-found
    await expect(
      callFn(getDestinationMap, { profileId: "does-not-exist", mode: "relocation" }, "u-owner"),
    ).rejects.toMatchObject({ code: "not-found" });

    // Wrong uid -> permission-denied
    await expect(
      callFn(getDestinationMap, { profileId: "p-owned", mode: "relocation" }, "u-other"),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Claimed profile accessed by deviceId only -> permission-denied
    await expect(
      callFn(
        getDestinationMap,
        { profileId: "p-owned", ownerDeviceId: "d-owner", mode: "relocation" },
        null,
      ),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Correct owner uid -> succeeds
    const ownedRes = (await callFn(
      getDestinationMap,
      { profileId: "p-owned", mode: "birthday", year: 2027 },
      "u-owner",
    )) as { isDemo: boolean; year: number; nominalSnapshot: unknown };
    expect(ownedRes.isDemo).toBe(false);
    expect(ownedRes.year).toBe(2027);
    expect(ownedRes.nominalSnapshot).not.toBeNull();

    // Unclaimed profile accessed by matching deviceId -> succeeds
    const anonRes = (await callFn(
      getDestinationMap,
      { profileId: "p-anon", ownerDeviceId: "d-anon", mode: "relocation" },
      null,
    )) as { isDemo: boolean; nominalSnapshot: unknown };
    expect(anonRes.isDemo).toBe(false);
    expect(anonRes.nominalSnapshot).not.toBeNull();

    // Invalid mode -> invalid-argument
    await expect(
      callFn(getDestinationMap, { profileId: "p-owned", mode: "bogus" }, "u-owner"),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // Missing profileId when not demo -> invalid-argument
    await expect(
      callFn(getDestinationMap, { mode: "relocation" }, "u-owner"),
    ).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("enforces ownership, not-found, and validation on verifyDestinationTrips", async () => {
    const validTripPayload = {
      originCityId: "london-gb",
      departureDateFrom: "2027-06-14",
      departureDateTo: "2027-06-14",
      maxBudget: 250,
      currency: "EUR",
      nominalSolarReturnUtc: "2027-06-15T10:30:00.000Z",
      isBirthTimeUncertain: false,
      destinationCityIds: ["warsaw-pl"],
    };

    // Missing profile -> not-found
    await expect(
      callFn(
        verifyDestinationTrips,
        { profileId: "missing-prof", ...validTripPayload },
        "u-owner",
      ),
    ).rejects.toMatchObject({ code: "not-found" });

    // Wrong owner -> permission-denied
    await expect(
      callFn(verifyDestinationTrips, { profileId: "p-owned", ...validTripPayload }, "u-other"),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Invalid trip input on owned profile -> invalid-argument
    await expect(
      callFn(
        verifyDestinationTrips,
        { profileId: "p-owned", ...validTripPayload, maxBudget: -50 },
        "u-owner",
      ),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // Unclaimed profile accessed by matching deviceId succeeds
    const prevId = process.env.AMADEUS_CLIENT_ID;
    const prevSecret = process.env.AMADEUS_CLIENT_SECRET;
    process.env.AMADEUS_CLIENT_ID = "unset";
    process.env.AMADEUS_CLIENT_SECRET = "unset";
    try {
      const anonTrip = (await callFn(
        verifyDestinationTrips,
        { profileId: "p-anon", ownerDeviceId: "d-anon", ...validTripPayload },
        null,
      )) as { providerConfigured: boolean; resultsByCityId: Record<string, { status: string }> };
      expect(anonTrip.providerConfigured).toBe(false);
      expect(anonTrip.resultsByCityId["warsaw-pl"].status).toBe("unverified");
    } finally {
      if (prevId === undefined) delete process.env.AMADEUS_CLIENT_ID;
      else process.env.AMADEUS_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.AMADEUS_CLIENT_SECRET;
      else process.env.AMADEUS_CLIENT_SECRET = prevSecret;
    }
  });
});
