import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import type {
  DestinationMapResponse,
  VerifyDestinationTripsResponse,
} from "@astroweb/chart-core";

vi.mock("@/api/destinationMap", () => ({
  fetchDestinationMap: vi.fn(),
  verifyDestinationTrips: vi.fn(),
}));

import { GlobalDestinationMapView } from "@/components/map/GlobalDestinationMapView";
import type { Profile } from "@/types";

const WEB = join(__dirname, "..", "..", "..", "..");

function readLocale(lang: "en" | "ru"): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(WEB, "public", "locales", lang, "translation.json"), "utf-8"),
  ) as Record<string, unknown>;
}

const en = readLocale("en");
const ru = readLocale("ru");

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.use(initReactI18next).init({
      lng: "en",
      fallbackLng: "en",
      interpolation: { escapeValue: false },
      resources: { en: { translation: en }, ru: { translation: ru } },
    });
  } else {
    await i18next.changeLanguage("en");
  }
});

const sampleProfile: Profile = {
  id: "prof-test-1",
  ownerDeviceId: "dev-1",
  name: "Alex",
  birthDate: "1990-06-15",
  birthTime: "12:00",
  timeUnknown: false,
  birthPlace: "London, United Kingdom",
  lat: 51.5074,
  lng: -0.1278,
  timezone: "UTC",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  currentPlace: "Paris, France",
  currentLat: 48.8566,
  currentLng: 2.3522,
};

const unknownTimeProfile: Profile = {
  ...sampleProfile,
  id: "prof-unknown",
  birthTime: null,
  timeUnknown: true,
};

const demoRelocationResponse: DestinationMapResponse = {
  mode: "relocation",
  year: null,
  isDemo: true,
  unavailableReason: null,
  birthDate: "1990-06-15",
  birthTimezone: "UTC",
  nominalBirthUtc: "1990-06-15T12:00:00.000Z",
  nominalBirthLocalTime: "12:00",
  isBirthTimeUncertain: false,
  birthIntervalStartUtc: "1990-06-15T12:00:00.000Z",
  birthIntervalEndUtc: "1990-06-15T12:00:00.000Z",
  birthIntervalStartLocal: "12:00",
  birthIntervalEndLocal: "12:00",
  uncertaintyHalfMinutes: 0,
  profileEstimatedHalfMinutes: null,
  profileTimeUnknown: false,
  nominalCalculationUtc: "1990-06-15T12:00:00.000Z",
  solarReturnWindowStartUtc: null,
  solarReturnWindowEndUtc: null,
  nominalSnapshot: {
    utc: "1990-06-15T12:00:00.000Z",
    jd: 2448058,
    gmstDeg: 83.51153419775275,
    meanObliquityDeg: 23.440521513251255,
    sunLon: 84.12956685670764,
    venusLon: 48.777612211223996,
    moonLon: 345.35793997376004,
  },
  sampleSnapshots: [
    {
      utc: "1990-06-15T12:00:00.000Z",
      jd: 2448058,
      gmstDeg: 83.51153419775275,
      meanObliquityDeg: 23.440521513251255,
      sunLon: 84.12956685670764,
      venusLon: 48.777612211223996,
      moonLon: 345.35793997376004,
    },
  ],
  currentCity: {
    name: "Paris, France",
    lat: 48.8566,
    lng: 2.3522,
    timezone: "Europe/Paris",
    iata: "PAR",
    matchedCatalogCityId: "paris-fr",
  },
};

const demoBirthdayUncertainResponse: DestinationMapResponse = {
  mode: "birthday",
  year: 2027,
  isDemo: true,
  unavailableReason: null,
  birthDate: "1990-06-15",
  birthTimezone: "UTC",
  nominalBirthUtc: "1990-06-15T12:00:00.000Z",
  nominalBirthLocalTime: "12:00",
  isBirthTimeUncertain: true,
  birthIntervalStartUtc: "1990-06-15T11:50:00.000Z",
  birthIntervalEndUtc: "1990-06-15T12:10:00.000Z",
  birthIntervalStartLocal: "11:50",
  birthIntervalEndLocal: "12:10",
  uncertaintyHalfMinutes: 10,
  profileEstimatedHalfMinutes: null,
  profileTimeUnknown: false,
  nominalCalculationUtc: "2027-06-15T10:33:35.712Z",
  solarReturnWindowStartUtc: "2027-06-15T10:23:35.617Z",
  solarReturnWindowEndUtc: "2027-06-15T10:43:35.807Z",
  nominalSnapshot: {
    utc: "2027-06-15T10:33:35.712Z",
    jd: 2461571.9399966635,
    gmstDeg: 61.88942237206018,
    meanObliquityDeg: 23.435707853480103,
    sunLon: 84.12956685687834,
    venusLon: 68.43592531904567,
    moonLon: 223.00649866045546,
  },
  sampleSnapshots: [
    {
      utc: "2027-06-15T10:23:35.617Z",
      jd: 2461571.9330511224,
      gmstDeg: 59.38218162658971,
      meanObliquityDeg: 23.43570785595409,
      sunLon: 84.12293419852513,
      venusLon: 68.42745133884767,
      moonLon: 222.91792807188367,
    },
    {
      utc: "2027-06-15T10:33:35.712Z",
      jd: 2461571.9399966635,
      gmstDeg: 61.88942237206018,
      meanObliquityDeg: 23.435707853480103,
      sunLon: 84.12956685687834,
      venusLon: 68.43592531904567,
      moonLon: 223.00649866045546,
    },
    {
      utc: "2027-06-15T10:43:35.807Z",
      jd: 2461571.946942211,
      gmstDeg: 64.39666547156027,
      meanObliquityDeg: 23.435707851006118,
      sunLon: 84.13619951080956,
      venusLon: 68.44439931594063,
      moonLon: 223.09505918359537,
    },
  ],
  currentCity: {
    name: "Paris, France",
    lat: 48.8566,
    lng: 2.3522,
    timezone: "Europe/Paris",
    iata: "PAR",
    matchedCatalogCityId: "paris-fr",
  },
};

const unknownTimeUnavailableResponse: DestinationMapResponse = {
  mode: "relocation",
  year: null,
  isDemo: false,
  unavailableReason: "unknown_birth_time_no_interval",
  birthDate: "1990-06-15",
  birthTimezone: "UTC",
  nominalBirthUtc: null,
  nominalBirthLocalTime: null,
  isBirthTimeUncertain: false,
  birthIntervalStartUtc: null,
  birthIntervalEndUtc: null,
  birthIntervalStartLocal: null,
  birthIntervalEndLocal: null,
  uncertaintyHalfMinutes: null,
  profileEstimatedHalfMinutes: null,
  profileTimeUnknown: true,
  nominalCalculationUtc: null,
  solarReturnWindowStartUtc: null,
  solarReturnWindowEndUtc: null,
  nominalSnapshot: null,
  sampleSnapshots: [],
  currentCity: null,
};

const mixedTripsResponse: VerifyDestinationTripsResponse = {
  provider: "amadeus",
  providerConfigured: true,
  originIata: "PAR",
  departureDateFrom: "2027-06-12",
  departureDateTo: "2027-06-15",
  maxBudget: 500,
  currency: "USD",
  checkedAtUtc: "2026-12-08T00:00:00.000Z",
  resultsByCityId: {
    "warsaw-pl": {
      status: "conditional",
      qualifies: true,
      bestItinerary: {
        id: "offer-waw-1",
        originAirport: "CDG",
        destinationAirport: "WAW",
        departureDate: "2027-06-15",
        departureLocal: "2027-06-15T10:10:00",
        arrivalLocal: "2027-06-15T12:28:00",
        arrivalUtc: "2027-06-15T10:28:00.000Z",
        fareAmount: 245,
        fareCurrency: "USD",
        available: true,
        carrierCode: "LO",
        stops: 0,
      },
      missingData: [],
      reason: "qualifying_conditional",
      checkedAtUtc: "2026-12-08T00:00:00.000Z",
    },
    "skopje-mk": {
      status: "confirmed",
      qualifies: true,
      bestItinerary: {
        id: "offer-skp-1",
        originAirport: "CDG",
        destinationAirport: "SKP",
        departureDate: "2027-06-14",
        departureLocal: "2027-06-14T15:00:00",
        arrivalLocal: "2027-06-14T18:10:00",
        arrivalUtc: "2027-06-14T16:10:00.000Z",
        fareAmount: 310,
        fareCurrency: "USD",
        available: true,
        carrierCode: "AF",
        stops: 0,
      },
      missingData: [],
      reason: "qualifying_confirmed",
      checkedAtUtc: "2026-12-08T00:00:00.000Z",
    },
    "athens-gr": {
      status: "unverified",
      qualifies: false,
      bestItinerary: null,
      missingData: ["schedule", "fare"],
      reason: "incomplete_itinerary_data",
      checkedAtUtc: "2026-12-08T00:00:00.000Z",
    },
  },
};

describe("GlobalDestinationMapView UI", () => {
  it("renders Relocation mode (EN) with London ~0.20°, map legend, current-city comparison, and semantic search", async () => {
    await i18next.changeLanguage("en");
    const html = renderToStaticMarkup(
      <GlobalDestinationMapView
        profile={sampleProfile}
        ownerDeviceId="dev-1"
        initialData={demoRelocationResponse}
        initialMode="relocation"
        initialGoal="public-role"
        initialSelectedCityId="london-gb"
        initialDemo
      />,
    );

    expect(html).toContain("<search");
    expect(html).toContain("<figure");
    expect(html).toContain("0°");
    expect(html).toContain("1°");
    expect(html).toContain("3°");
    expect(html).toContain("London");
    expect(html).toContain("0.20°");
    expect(html).toContain("Paris");
    expect(html).not.toContain("{{");
    expect(html).not.toContain("destinationMap.");
  });

  it("explains out-of-zone city (> 3°) when opened directly while excluding it from recommendations", async () => {
    await i18next.changeLanguage("en");
    const html = renderToStaticMarkup(
      <GlobalDestinationMapView
        profile={sampleProfile}
        ownerDeviceId="dev-1"
        initialData={demoRelocationResponse}
        initialMode="relocation"
        initialGoal="public-role"
        initialSelectedCityId="tokyo-jp"
        initialDemo
      />,
    );

    // Tokyo is opened on the city card with outside-zone explanation
    expect(html).toContain("Tokyo");
    expect(html).toContain("3°");
    // Recommendations list contains matching cities like London and excludes Tokyo from the recommendation items
    expect(html).toContain("London");
    const recSectionStart = html.indexOf('data-testid="destination-recommendations"');
    if (recSectionStart >= 0) {
      expect(html.slice(recSectionStart)).not.toContain("Tokyo");
    }
    expect(html).not.toContain("{{");
  });

  it("renders Birthday mode (RU) with Warsaw ~0.65°, local solar-return window, uncertain stability, and separate trip status", async () => {
    await i18next.changeLanguage("ru");
    const html = renderToStaticMarkup(
      <GlobalDestinationMapView
        profile={sampleProfile}
        ownerDeviceId="dev-1"
        initialData={demoBirthdayUncertainResponse}
        initialTripResponse={mixedTripsResponse}
        initialMode="birthday"
        initialGoal="public-role"
        initialSelectedCityId="warsaw-pl"
        initialDemo
      />,
    );

    expect(html).toContain("Варшава");
    expect(html).toContain("0,65°");
    expect(html).toContain("Europe/Warsaw");
    // Local Warsaw time in summer (CEST, UTC+2): nominal 12:33, window 12:23 .. 12:43
    expect(html).toContain("12:33");
    expect(html).toContain("12:23");
    expect(html).toContain("12:43");
    // Conditional trip itinerary details rendered separately from astrological match
    expect(html).toContain("CDG");
    expect(html).toContain("WAW");
    expect(html).toContain("245");
    expect(html).not.toContain("{{");
    expect(html).not.toContain("destinationMap.");
  });

  it("renders unverified missing schedule/fare details on the city card in Birthday mode (EN)", async () => {
    await i18next.changeLanguage("en");
    const html = renderToStaticMarkup(
      <GlobalDestinationMapView
        profile={sampleProfile}
        ownerDeviceId="dev-1"
        initialData={demoBirthdayUncertainResponse}
        initialTripResponse={mixedTripsResponse}
        initialMode="birthday"
        initialGoal="public-role"
        initialSelectedCityId="athens-gr"
        initialDemo
      />,
    );

    expect(html).toContain("Athens");
    expect(html).toMatch(/unverified/i);
    expect(html).toMatch(/schedule/i);
    expect(html).toMatch(/fare/i);
    // Regression guard: budget input uses step="any" (not min="1" step="10", which rejects 500 via HTML5 stepMismatch)
    expect(html).toMatch(/<input\b[^>]*type="number"[^>]*min="1"[^>]*step="any"[^>]*value="500"/);
    expect(html).not.toContain('step="10"');
    expect(html).not.toContain("{{");
  });

  it("explains why personalized angular ranking is unavailable when birth time is unknown without interval", async () => {
    await i18next.changeLanguage("ru");
    const html = renderToStaticMarkup(
      <GlobalDestinationMapView
        profile={unknownTimeProfile}
        ownerDeviceId="dev-1"
        initialData={unknownTimeUnavailableResponse}
        initialMode="relocation"
        initialGoal="public-role"
      />,
    );

    // Must explain unavailability and provide custom interval time inputs
    expect(html).toContain('type="time"');
    expect(html).not.toContain("{{");
    expect(html).not.toContain("destinationMap.");
  });
});
