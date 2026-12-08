import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import type { DestinationMapResponse } from "@astroweb/chart-core";

vi.mock("@/api/destinationMap", () => ({
  fetchDestinationMap: vi.fn(),
}));

import { GlobalDestinationMapView } from "@/components/map/GlobalDestinationMapView";
import { resolveTabParam } from "@/lib/profileTabs";
import type { Profile } from "@/types";

const WEB = join(__dirname, "..", "..", "..", "..");
const SRC = join(WEB, "src");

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

/**
 * Words that belong to the removed ticket search (remove-ticket-search REQ-006). Matched on whole words so that
 * class names and unrelated words (e.g. "strip") do not count.
 */
const TRIP_WORDS_EN =
  /\b(trips?|flights?|fares?|tickets?|budget|departure|arrival|itinerar\w*|airlines?|provider|one-way|unverified|not verified)\b/i;
const TRIP_WORDS_RU =
  /рейс|перел[её]т|билет|тариф|бюджет|вылет|прил[её]т|авиа|провайдер|расписани|не проверено|в одну сторону/i;

function renderBirthdayWarsaw(): string {
  return renderToStaticMarkup(
    <GlobalDestinationMapView
      profile={sampleProfile}
      ownerDeviceId="dev-1"
      initialData={demoBirthdayUncertainResponse}
      initialMode="birthday"
      initialGoal="public-role"
      initialSelectedCityId="warsaw-pl"
      initialDemo
    />,
  );
}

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

  it("renders Birthday mode (RU) with Warsaw ~0.65°, the local nominal solar return, its window, and uncertain stability", async () => {
    await i18next.changeLanguage("ru");
    const html = renderBirthdayWarsaw();

    expect(html).toContain("Варшава");
    expect(html).toContain("0,65°");
    expect(html).toContain("Europe/Warsaw");
    expect(html).toContain("Номинальный соляр");
    expect(html).toContain("Начало возможного окна");
    expect(html).toContain("Конец возможного окна");
    // Local Warsaw time in summer (CEST, UTC+2): nominal 12:33, window 12:23 .. 12:43
    expect(html).toContain("12:33");
    expect(html).toContain("12:23");
    expect(html).toContain("12:43");
    expect(html).toContain("Устойчиво по интервалу");
    expect(html).not.toContain("{{");
    expect(html).not.toContain("destinationMap.");
  });

  it("shows no ticket search in Birthday mode: no trip inputs, statuses or texts (EN and RU, REQ-006)", async () => {
    for (const [lang, words] of [
      ["en", TRIP_WORDS_EN],
      ["ru", TRIP_WORDS_RU],
    ] as const) {
      await i18next.changeLanguage(lang);
      const html = renderBirthdayWarsaw();

      // The card still shows the nominal return and its possible window in Warsaw time.
      expect(html, lang).toContain("12:33");
      expect(html, lang).toContain("12:23");
      expect(html, lang).toContain("12:43");
      // No departure dates, departure city, budget or currency inputs: the year is the only select.
      expect(html, lang).not.toContain('type="date"');
      expect(html.match(/<select\b/g), lang).toHaveLength(1);
      expect(html, lang).not.toMatch(/<input\b[^>]*type="number"[^>]*value="500"/);
      // No plane icon (trip heading, trip pills) and no trip words anywhere, attributes included.
      expect(html, lang).not.toContain("lucide-plane");
      expect(html, lang).not.toMatch(words);
      expect(html, lang).not.toContain("{{");
      expect(html, lang).not.toContain("destinationMap.");
    }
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

describe("no ticket search on the destination map (remove-ticket-search REQ-006)", () => {
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return name === "__tests__" ? [] : sourceFiles(full);
      return /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
  }

  it("the web API module exposes no trip call and no web code calls the trip callable", () => {
    const api = readFileSync(join(SRC, "api", "destinationMap.ts"), "utf-8");
    const exported = [...api.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map((m) => m[1]);
    expect(exported).toEqual(["fetchDestinationMap"]);
    const callers = sourceFiles(SRC).filter((file) =>
      /verifyDestinationTrips|TripEvaluation|VerifyDestinationTrips/.test(readFileSync(file, "utf-8")),
    );
    expect(callers).toEqual([]);
  });

  it("locale values in EN and RU mention no flights, fares, tickets, trip budgets or a missing provider", () => {
    /** Values that use these words in an unrelated sense. */
    const unrelated: Record<string, string> = {
      // Subscription plans of the Daily Horoscope ("тарифы" = price plans).
      "help.astrologer.period": "price plans",
      // Transit-calendar advice about a household budget and a daily timetable.
      "calendar.watch.Saturn.harmonious.p3": "household budget",
    };
    const words =
      /рейс|перел[её]т|билет|тариф|бюджет|вылет|прил[её]т|авиа|провайдер|flight|\bfares?\b|ticket|budget|departure|arrival|itinerar|airline|provider/i;
    /** The map's own texts must also not speak of schedules, one-way travel or trips in any sense. */
    const mapWords = /расписани|в одну сторону|не проверено|schedule|one-way|unverified|\btrips?\b/i;

    function leaves(tree: unknown, prefix = ""): Array<[string, string]> {
      if (typeof tree === "string") return [[prefix, tree]];
      return Object.entries(tree as Record<string, unknown>).flatMap(([key, value]) =>
        leaves(value, prefix ? `${prefix}.${key}` : key),
      );
    }

    for (const [lang, locale] of [
      ["en", en],
      ["ru", ru],
    ] as const) {
      const offenders = leaves(locale)
        .filter(([key, value]) => {
          if (words.test(value) && !(key in unrelated)) return true;
          const mapText =
            key.startsWith("destinationMap.") ||
            key.startsWith("help.destinationMap.") ||
            key === "help.tabs.places";
          return mapText && mapWords.test(value);
        })
        .map(([key]) => key);
      expect(offenders, lang).toEqual([]);
    }
    expect(Object.keys(ru)).toEqual(Object.keys(en));
  });

  it("an old link that still carries trip settings opens the map without an error", async () => {
    // The map never stored trip settings: they lived in component state only. An old link with such parameters
    // still opens the Places tab, and nothing in the URL or storage feeds the map.
    const page = readFileSync(join(SRC, "pages", "ProfileDetail.tsx"), "utf-8");
    const validTabs = JSON.parse(`[${/const validTabs = \[([^\]]*)\]/.exec(page)![1]}]`) as string[];
    const oldLink = new URLSearchParams(
      "tab=places&origin=london-gb&departureFrom=2027-06-12&departureTo=2027-06-15&budget=500&currency=USD&tripFilter=1",
    );
    expect(resolveTabParam(oldLink.get("tab"), validTabs)).toBe("places");
    expect(page).toContain("<GlobalDestinationMapView");

    const mapSources = readdirSync(join(SRC, "components", "map"))
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => readFileSync(join(SRC, "components", "map", name), "utf-8"));
    for (const source of mapSources) {
      expect(source).not.toMatch(/localStorage|sessionStorage|useSearchParams|location\.(search|hash)/);
    }

    await i18next.changeLanguage("en");
    expect(renderBirthdayWarsaw()).toContain("Warsaw");
  });
});
