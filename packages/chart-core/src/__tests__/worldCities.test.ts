import { describe, expect, it } from "vitest";
import {
  WORLD_CITIES,
  WORLD_REGIONS,
  findNearestWorldCity,
  findWorldCityById,
  formatCityLabel,
  searchWorldCities,
  type WorldCity,
  type WorldRegion,
} from "../worldCities";

const VALID_REGIONS = new Set<string>(WORLD_REGIONS);

const PROTOTYPE_CITIES: readonly WorldCity[] = [
  {
    id: "london-gb",
    nameEn: "London",
    nameRu: "Лондон",
    countryEn: "United Kingdom",
    countryRu: "Великобритания",
    region: "europe",
    lat: 51.5074,
    lng: -0.1278,
    timezone: "Europe/London",
    iata: "LON",
  },
  {
    id: "valencia-es",
    nameEn: "Valencia",
    nameRu: "Валенсия",
    countryEn: "Spain",
    countryRu: "Испания",
    region: "europe",
    lat: 39.4699,
    lng: -0.3763,
    timezone: "Europe/Madrid",
    iata: "VLC",
  },
  {
    id: "accra-gh",
    nameEn: "Accra",
    nameRu: "Аккра",
    countryEn: "Ghana",
    countryRu: "Гана",
    region: "africa",
    lat: 5.6037,
    lng: -0.187,
    timezone: "Africa/Accra",
    iata: "ACC",
  },
  {
    id: "paris-fr",
    nameEn: "Paris",
    nameRu: "Париж",
    countryEn: "France",
    countryRu: "Франция",
    region: "europe",
    lat: 48.8566,
    lng: 2.3522,
    timezone: "Europe/Paris",
    iata: "PAR",
  },
  {
    id: "warsaw-pl",
    nameEn: "Warsaw",
    nameRu: "Варшава",
    countryEn: "Poland",
    countryRu: "Польша",
    region: "europe",
    lat: 52.2297,
    lng: 21.0122,
    timezone: "Europe/Warsaw",
    iata: "WAW",
  },
  {
    id: "skopje-mk",
    nameEn: "Skopje",
    nameRu: "Скопье",
    countryEn: "North Macedonia",
    countryRu: "Северная Македония",
    region: "europe",
    lat: 41.9981,
    lng: 21.4254,
    timezone: "Europe/Skopje",
    iata: "SKP",
  },
  {
    id: "athens-gr",
    nameEn: "Athens",
    nameRu: "Афины",
    countryEn: "Greece",
    countryRu: "Греция",
    region: "europe",
    lat: 37.9838,
    lng: 23.7275,
    timezone: "Europe/Athens",
    iata: "ATH",
  },
  {
    id: "kananga-cd",
    nameEn: "Kananga",
    nameRu: "Кананга",
    countryEn: "DR Congo",
    countryRu: "ДР Конго",
    region: "africa",
    lat: -5.8962,
    lng: 22.4166,
    timezone: "Africa/Lubumbashi",
    iata: "KGA",
  },
];

describe("WORLD_CITIES catalog integrity", () => {
  it("contains at least 240 curated global cities", () => {
    expect(WORLD_CITIES.length).toBeGreaterThanOrEqual(240);
    expect(WORLD_CITIES.length).toBeLessThanOrEqual(320);
  });

  it("has unique IDs, unique non-null IATA codes, valid coordinates, regions, and names", () => {
    const seenIds = new Set<string>();
    const seenIata = new Set<string>();

    for (const city of WORLD_CITIES) {
      expect(city.id).toMatch(/^[a-z0-9-]+$/);
      expect(seenIds.has(city.id), `Duplicate city id: ${city.id}`).toBe(false);
      seenIds.add(city.id);

      expect(city.nameEn.trim().length, `Empty nameEn for ${city.id}`).toBeGreaterThan(0);
      expect(city.nameRu.trim().length, `Empty nameRu for ${city.id}`).toBeGreaterThan(0);
      expect(city.countryEn.trim().length, `Empty countryEn for ${city.id}`).toBeGreaterThan(0);
      expect(city.countryRu.trim().length, `Empty countryRu for ${city.id}`).toBeGreaterThan(0);

      expect(VALID_REGIONS.has(city.region), `Invalid region for ${city.id}`).toBe(true);

      expect(Number.isFinite(city.lat)).toBe(true);
      expect(city.lat).toBeGreaterThanOrEqual(-90);
      expect(city.lat).toBeLessThanOrEqual(90);

      expect(Number.isFinite(city.lng)).toBe(true);
      expect(city.lng).toBeGreaterThanOrEqual(-180);
      expect(city.lng).toBeLessThanOrEqual(180);

      if (city.iata !== null) {
        expect(city.iata, `Invalid IATA for ${city.id}`).toMatch(/^[A-Z]{3}$/);
        expect(seenIata.has(city.iata), `Duplicate IATA code ${city.iata} on ${city.id}`).toBe(
          false,
        );
        seenIata.add(city.iata);
      }
    }
  });

  it("uses valid IANA timezone identifiers accepted by Intl.DateTimeFormat for every city", () => {
    for (const city of WORLD_CITIES) {
      expect(
        () => new Intl.DateTimeFormat("en", { timeZone: city.timezone }),
        `Invalid IANA timezone "${city.timezone}" for ${city.id}`,
      ).not.toThrow();
    }
  });

  it("covers all 7 world regions and all four hemispheres", () => {
    const counts = new Map<WorldRegion, number>();
    for (const region of WORLD_REGIONS) {
      counts.set(region, 0);
    }

    let north = 0;
    let south = 0;
    let east = 0;
    let west = 0;

    for (const city of WORLD_CITIES) {
      counts.set(city.region, (counts.get(city.region) ?? 0) + 1);
      if (city.lat >= 0) north++;
      else south++;
      if (city.lng >= 0) east++;
      else west++;
    }

    for (const region of WORLD_REGIONS) {
      expect(counts.get(region), `Region ${region} should have cities`).toBeGreaterThanOrEqual(10);
    }
    expect(north).toBeGreaterThan(100);
    expect(south).toBeGreaterThan(30);
    expect(east).toBeGreaterThan(100);
    expect(west).toBeGreaterThan(80);
  });

  it("includes all 8 prototype/spec cities with exact metadata and coordinates", () => {
    for (const expected of PROTOTYPE_CITIES) {
      const actual = findWorldCityById(expected.id);
      expect(actual, `Missing prototype city ${expected.id}`).not.toBeNull();
      expect(actual).toEqual(expected);
    }
  });

  it("includes small towns without IATA airport codes for fallback flows", () => {
    for (const id of ["andorra-la-vella-ad", "san-marino-sm", "vaduz-li"]) {
      const city = findWorldCityById(id);
      expect(city, `Missing no-airport city ${id}`).not.toBeNull();
      expect(city?.iata).toBeNull();
    }
  });
});

describe("formatCityLabel / findWorldCityById", () => {
  it("formats city labels in English and Russian", () => {
    const london = findWorldCityById("london-gb");
    expect(london).not.toBeNull();
    expect(formatCityLabel(london!, "en")).toBe("London, United Kingdom");
    expect(formatCityLabel(london!, "ru")).toBe("Лондон, Великобритания");
  });

  it("returns null for unknown city IDs", () => {
    expect(findWorldCityById("unknown-city-xx")).toBeNull();
    expect(findWorldCityById("")).toBeNull();
  });
});

describe("searchWorldCities", () => {
  it("returns empty array for blank queries or non-positive limits", () => {
    expect(searchWorldCities("")).toEqual([]);
    expect(searchWorldCities("    \t\n  ")).toEqual([]);
    expect(searchWorldCities("London", 0)).toEqual([]);
    expect(searchWorldCities("London", -5)).toEqual([]);
  });

  it("matches cities in English and Russian", () => {
    const en = searchWorldCities("London");
    expect(en[0]?.id).toBe("london-gb");

    const ru = searchWorldCities("Варшава");
    expect(ru[0]?.id).toBe("warsaw-pl");

    // Russian ё/е equivalence via NFD stripping
    const cologne = searchWorldCities("Кельн");
    expect(cologne[0]?.id).toBe("cologne-de");
  });

  it("performs diacritic-insensitive matching", () => {
    const saoPaulo = searchWorldCities("Sao Paulo");
    expect(saoPaulo[0]?.id).toBe("sao-paulo-br");

    const zurich = searchWorldCities("Zurich");
    expect(zurich[0]?.id).toBe("zurich-ch");

    const tromso = searchWorldCities("Tromso");
    expect(tromso[0]?.id).toBe("tromso-no");

    const chisinau = searchWorldCities("Chisinau");
    expect(chisinau[0]?.id).toBe("chisinau-md");
  });

  it("matches by IATA code case-insensitively", () => {
    expect(searchWorldCities("WAW")[0]?.id).toBe("warsaw-pl");
    expect(searchWorldCities("waw")[0]?.id).toBe("warsaw-pl");
    expect(searchWorldCities("KGA")[0]?.id).toBe("kananga-cd");
  });

  it("matches by country name and full City, Country label", () => {
    const polish = searchWorldCities("Poland");
    expect(polish.map((c) => c.id)).toEqual(["gdansk-pl", "krakow-pl", "warsaw-pl"]);

    const polishRu = searchWorldCities("Польша");
    expect(polishRu.map((c) => c.id)).toEqual(["gdansk-pl", "krakow-pl", "warsaw-pl"]);

    const fullLabel = searchWorldCities("London, United Kingdom");
    expect(fullLabel[0]?.id).toBe("london-gb");

    const fullLabelRu = searchWorldCities("Лондон, Великобритания");
    expect(fullLabelRu[0]?.id).toBe("london-gb");
  });

  it("ranks exact > prefix > word-start > substring > country/IATA and breaks ties alphabetically", () => {
    // Exact name match ("Porto") beats prefix match ("Porto Alegre")
    const porto = searchWorldCities("Porto");
    expect(porto[0]?.id).toBe("porto-pt");
    expect(porto[1]?.id).toBe("porto-alegre-br");

    // Prefix ("Marrakesh", "Marseille", alphabetical) > word-start ("San Marino")
    // > substring ("Samarkand") > country match ("Copenhagen"/Denmark, "Yangon"/Myanmar)
    const mar = searchWorldCities("mar", 50);
    const marrakeshIdx = mar.findIndex((c) => c.id === "marrakesh-ma");
    const marseilleIdx = mar.findIndex((c) => c.id === "marseille-fr");
    const sanMarinoIdx = mar.findIndex((c) => c.id === "san-marino-sm");
    const samarkandIdx = mar.findIndex((c) => c.id === "samarkand-uz");
    const copenhagenIdx = mar.findIndex((c) => c.id === "copenhagen-dk");
    const yangonIdx = mar.findIndex((c) => c.id === "yangon-mm");

    expect(marrakeshIdx).toBe(0);
    expect(marseilleIdx).toBe(1);
    expect(sanMarinoIdx).toBeGreaterThan(marseilleIdx);
    expect(samarkandIdx).toBeGreaterThan(sanMarinoIdx);
    expect(copenhagenIdx).toBeGreaterThan(samarkandIdx);
    expect(yangonIdx).toBeGreaterThan(copenhagenIdx);

    // "san" matches San ... prefixes (sorted alphabetically) before Busan (substring)
    const san = searchWorldCities("san", 50);
    const sanDiegoIdx = san.findIndex((c) => c.id === "san-diego-us");
    const sanFranciscoIdx = san.findIndex((c) => c.id === "san-francisco-us");
    const busanIdx = san.findIndex((c) => c.id === "busan-kr");
    expect(sanDiegoIdx).toBeGreaterThanOrEqual(0);
    expect(sanFranciscoIdx).toBeGreaterThan(sanDiegoIdx);
    expect(busanIdx).toBeGreaterThan(sanFranciscoIdx);

    // Word-start matches work cleanly for multi-word city names
    expect(searchWorldCities("paulo")[0]?.id).toBe("sao-paulo-br");
    expect(searchWorldCities("york")[0]?.id).toBe("new-york-us");
  });

  it("respects the limit parameter", () => {
    const results = searchWorldCities("a", 5);
    expect(results).toHaveLength(5);
  });
});

describe("findNearestWorldCity", () => {
  it("finds London for nearby coordinates (51.51, -0.13)", () => {
    const nearest = findNearestWorldCity(51.51, -0.13);
    expect(nearest?.id).toBe("london-gb");
  });

  it("returns null for mid-ocean coordinates (0, -140)", () => {
    expect(findNearestWorldCity(0, -140)).toBeNull();
  });

  it("respects the maxKm threshold", () => {
    // ~45 km north of London (near Luton/Stevenage)
    expect(findNearestWorldCity(51.9, -0.2, 80)?.id).toBe("london-gb");
    expect(findNearestWorldCity(51.9, -0.2, 10)).toBeNull();
  });

  it("handles antimeridian proximity and invalid inputs safely", () => {
    // Close to Suva, Fiji (-18.1416, 178.4419)
    expect(findNearestWorldCity(-18.15, 178.45)?.id).toBe("suva-fj");
    expect(findNearestWorldCity(Number.NaN, 0)).toBeNull();
    expect(findNearestWorldCity(0, Number.POSITIVE_INFINITY)).toBeNull();
    expect(findNearestWorldCity(51.51, -0.13, -1)).toBeNull();
  });
});
