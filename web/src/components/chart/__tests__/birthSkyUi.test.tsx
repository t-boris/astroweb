import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import NatalChart from "@/components/chart/NatalChart";
import BirthSkyFlow from "@/components/chart/BirthSkyFlow";
import BirthSkyStage from "@/components/chart/BirthSkyStage";
import { ChartTooltipContent } from "@/components/chart/ChartTooltip";
import {
  DEFAULT_ASPECT_TYPES,
  buildBirthSkyModel,
  formatDegreeMinute,
  getAngles,
  getPositions,
  getSharedAspects,
  splitLongitude,
} from "@astroweb/chart-core";
import { loadFixtures, type FixtureName } from "@astroweb/chart-core/test-fixtures";
import type { ChartResult } from "@/types";

const { charts } = loadFixtures();
const WEB = join(__dirname, "..", "..", "..", "..");

function readLocale(lang: "en" | "ru"): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(WEB, "public", "locales", lang, "translation.json"), "utf-8"),
  ) as Record<string, unknown>;
}

const en = readLocale("en");
const ru = readLocale("ru");

beforeAll(async () => {
  await i18next.use(initReactI18next).init({
    lng: "en",
    fallbackLng: "en",
    interpolation: { escapeValue: false },
    resources: { en: { translation: en }, ru: { translation: ru } },
  });
});

type Attrs = Record<string, string>;

function tagsWith(html: string, tag: string, attr: string): Attrs[] {
  const found: Attrs[] = [];
  for (const m of html.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, "g"))) {
    const attrs: Attrs = {};
    for (const a of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    if (attr in attrs) found.push(attrs);
  }
  return found;
}

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const DEFAULT_FILTERS = new Set<string>(DEFAULT_ASPECT_TYPES);

describe("Birth sky entry & availability (AC1, AC12, AC14)", () => {
  it("shows the Birth sky entry button for known-birth-time natal and relocation wheels", () => {
    for (const name of ["A", "B", "C", "D"] as FixtureName[]) {
      const natalHtml = renderToStaticMarkup(<NatalChart chart={charts[name]} />);
      expect(natalHtml, name).toContain('data-open-birth-sky="true"');
      expect(natalHtml, name).toContain("Birth sky");
      // Birth sky flow stays unmounted while closed so NatalChart keeps a single role="img".
      expect((natalHtml.match(/role="img"/g) ?? []).length, name).toBe(1);
    }

    // Relocation wheel with known birth time still offers Birth sky entry (AC1).
    const relocatedChart: ChartResult = {
      ...charts.C,
      context: { ...charts.C.context!, lat: 55.7558, lng: 37.6173 },
    };
    const relocHtml = renderToStaticMarkup(
      <NatalChart
        chart={relocatedChart}
        birthSky={{
          available: true,
          birthChart: charts.A,
          birthPlaceName: "Cape Town",
          birthDate: "2002-03-30",
          birthTime: "03:30",
          relocatedFrom: "Moscow",
        }}
      />,
    );
    expect(relocHtml).toContain('data-open-birth-sky="true"');
    expect((relocHtml.match(/role="img"/g) ?? []).length).toBe(1);
  });

  it("hides the Birth sky entry button in both natal and relocation modes when birth time is unknown, keeping the local-noon notice", () => {
    const unknownNatal = renderToStaticMarkup(<NatalChart chart={charts.unknownTime} />);
    expect(unknownNatal).not.toContain("data-open-birth-sky");
    expect(unknownNatal).toContain('data-wheel-note="time-estimated"');
    expect(unknownNatal).toContain("local noon");

    const unknownReloc = renderToStaticMarkup(
      <NatalChart
        chart={charts.unknownTime}
        birthSky={{
          available: false,
          birthChart: null,
          relocatedFrom: "Moscow",
        }}
      />,
    );
    expect(unknownReloc).not.toContain("data-open-birth-sky");
    expect(unknownReloc).toContain('data-wheel-note="time-estimated"');
  });
});

describe("ASC tooltip & 'Show in sky' button (AC7, AC8, AC13)", () => {
  it("renders angle details, aspects, and the 'Show in sky' button for ASC when birth sky is available", () => {
    const ascLon = getAngles(charts.A)!.asc;
    const ascAspects = getSharedAspects(charts.A).filter((a) => a.a === "ASC" || a.b === "ASC");
    expect(ascAspects.length).toBeGreaterThan(0);

    const html = renderToStaticMarkup(
      <ChartTooltipContent
        target={{ id: "ASC", lon: ascLon, house: null, retrograde: false }}
        aspects={ascAspects}
        onShowInSky={() => {}}
      />,
    );
    const text = textOf(html);
    expect(text).toContain("Ascendant");
    expect(text).toContain("24°58′ Aquarius");
    expect(html).toContain('data-show-in-sky="true"');
    expect(text).toContain("Show in sky");
  });

  it("hides 'Show in sky' when birth sky is unavailable (unknown time) and on non-ASC targets", () => {
    const ascLon = getAngles(charts.A)!.asc;
    const noSkyHtml = renderToStaticMarkup(
      <ChartTooltipContent
        target={{ id: "ASC", lon: ascLon, house: null, retrograde: false }}
        aspects={[]}
      />,
    );
    expect(noSkyHtml).not.toContain("data-show-in-sky");
    expect(textOf(noSkyHtml)).not.toContain("Show in sky");

    const mcHtml = renderToStaticMarkup(
      <ChartTooltipContent
        target={{ id: "MC", lon: getAngles(charts.A)!.mc, house: null, retrograde: false }}
        aspects={[]}
        onShowInSky={() => {}}
      />,
    );
    expect(mcHtml).not.toContain("data-show-in-sky");

    const sun = getPositions(charts.A).find((p) => p.id === "Sun")!;
    const sunHtml = renderToStaticMarkup(
      <ChartTooltipContent
        target={{ id: "Sun", lon: sun.lon, house: sun.house, retrograde: false }}
        aspects={[]}
        onShowInSky={() => {}}
      />,
    );
    expect(sunHtml).not.toContain("data-show-in-sky");
  });

  it("translates 'Show in sky' to Russian ('Показать на небе')", async () => {
    await i18next.changeLanguage("ru");
    try {
      const html = renderToStaticMarkup(
        <ChartTooltipContent
          target={{ id: "ASC", lon: getAngles(charts.A)!.asc, house: null, retrograde: false }}
          aspects={[]}
          onShowInSky={() => {}}
        />,
      );
      expect(html).toContain('data-show-in-sky="true"');
      expect(textOf(html)).toContain("Показать на небе");
    } finally {
      await i18next.changeLanguage("en");
    }
  });
});

describe("BirthSkyStage: both hemispheres, horizon, below-horizon planets & morph (AC3, AC4, AC5, AC6, AC9)", () => {
  it("shows both celestial hemispheres, the local horizon, and clearly distinguishes below-horizon planets on opening", () => {
    for (const name of ["A", "B", "C", "D"] as FixtureName[]) {
      const model = buildBirthSkyModel(charts[name])!;
      const html = renderToStaticMarkup(
        <BirthSkyStage
          birthChart={charts[name]}
          initialFocus="overview"
          activeFilters={DEFAULT_FILTERS}
          showSymbols
        />,
      );

      expect(html, name).toContain('data-birth-sky-svg="true"');
      expect(html, name).toContain('data-hemisphere-zone="above"');
      expect(html, name).toContain('data-hemisphere-zone="below"');
      expect(html, name).toContain('data-sky-horizon="true"');
      expect(html, name).toContain('data-sky-horizon-axis="true"');
      expect(html, name).toContain('data-ecliptic-half="above"');
      expect(html, name).toContain('data-ecliptic-half="below"');
      expect(html, name).toContain('data-birth-sky-slider="true"');
      expect(html, name).toContain('data-birth-sky-toggle-morph="true"');

      const skyPoints = tagsWith(html, "g", "data-sky-point");
      expect(skyPoints.length, name).toBe(model.skyPoints.length);
      const belowPoints = skyPoints.filter((p) => p["data-hemisphere"] === "below");
      const abovePoints = skyPoints.filter((p) => p["data-hemisphere"] === "above");
      expect(belowPoints.length, name).toBeGreaterThan(0);
      expect(abovePoints.length, name).toBeGreaterThan(0);

      // Every below-horizon point carries its distinct below-horizon visual badge.
      for (const bp of belowPoints) {
        expect(html, `${name} ${bp["data-sky-point"]}`).toContain(
          `data-below-horizon-badge="${bp["data-sky-point"]}"`,
        );
      }

      // Single role="img" on opening, no raw keys, no NaN/undefined.
      expect((html.match(/role="img"/g) ?? []).length, name).toBe(1);
      expect(html, name).not.toContain("birthSky.");
      expect(html, name).not.toContain("natalWheel.");
      expect(html, name).not.toContain("NaN");
      expect(html, name).not.toContain("undefined");
    }
  });

  it("keeps a below-horizon selected planet identifiable at morph=0, mid-morph=0.5, and settled wheel morph=1 (AC6)", () => {
    const model = buildBirthSkyModel(charts.A)!;
    const belowPlanet = model.skyPoints.find((p) => p.belowHorizon)!;
    expect(belowPlanet).toBeDefined();

    // At morph = 0 (sky view): tracked halo, card, and below-horizon hemisphere tag are shown.
    const atSky = renderToStaticMarkup(
      <BirthSkyStage
        birthChart={charts.A}
        initialFocus="overview"
        initialMorph={0}
        initialTrackedPlanetId={belowPlanet.id}
        activeFilters={DEFAULT_FILTERS}
        showSymbols
      />,
    );
    expect(atSky).toContain(`data-sky-point="${belowPlanet.id}"`);
    expect(atSky).toContain('data-tracked="true"');
    expect(atSky).toContain(`data-tracked-planet-card="${belowPlanet.id}"`);

    // At morph = 0.5 (mid-transition): planet keeps tracked state and motion trail.
    const atMid = renderToStaticMarkup(
      <BirthSkyStage
        birthChart={charts.A}
        initialFocus="overview"
        initialMorph={0.5}
        initialTrackedPlanetId={belowPlanet.id}
        activeFilters={DEFAULT_FILTERS}
        showSymbols
      />,
    );
    expect(atMid).toContain(`data-tracked-trail="${belowPlanet.id}"`);
    expect(atMid).toContain(`data-tracked-planet-card="${belowPlanet.id}"`);

    // At morph = 1 (settled natal wheel): renders the real existing WheelStage with the same planet present & tracked card intact.
    const atWheel = renderToStaticMarkup(
      <BirthSkyStage
        birthChart={charts.A}
        initialFocus="overview"
        initialMorph={1}
        initialTrackedPlanetId={belowPlanet.id}
        activeFilters={DEFAULT_FILTERS}
        showSymbols
      />,
    );
    expect(atWheel).not.toContain('data-birth-sky-svg="true"');
    expect(atWheel).toContain(`data-point="${belowPlanet.id}"`);
    expect(atWheel).toContain('data-angle="ASC"');
    expect(atWheel).toContain(`data-tracked-planet-card="${belowPlanet.id}"`);
    expect((atWheel.match(/role="img"/g) ?? []).length).toBe(1);
  });

  it("opens at the eastern horizon and highlights the ecliptic crossing at the birthplace Ascendant when initialFocus='asc' (AC9)", () => {
    const ascLon = getAngles(charts.A)!.asc;
    const { sign } = splitLongitude(ascLon);
    const html = renderToStaticMarkup(
      <BirthSkyStage
        birthChart={charts.A}
        initialFocus="asc"
        initialMorph={0}
        activeFilters={DEFAULT_FILTERS}
        showSymbols
      />,
    );
    expect(html).toContain('data-asc-highlighted="true"');
    expect(html).toContain('data-asc-crossing-highlight="true"');
    expect(html).toContain('data-asc-crossing-card="true"');
    expect(textOf(html)).toContain(formatDegreeMinute(ascLon));
    expect(textOf(html)).toContain(sign);
  });
});

describe("BirthSkyFlow: birthplace context, relocation preservation, and RU parity (AC2, AC10, AC11)", () => {
  it("shows birthplace coordinates, relocation-preserved banner, and 'Return to relocation wheel' exit when opened from relocation mode", () => {
    const html = renderToStaticMarkup(
      <BirthSkyFlow
        birthChart={charts.A}
        birthPlaceName="Cape Town"
        birthDate="2002-03-30"
        birthTime="03:30"
        relocatedFrom="Moscow"
        initialFocus="asc"
        activeFilters={DEFAULT_FILTERS}
        showSymbols
        onExit={() => {}}
      />,
    );
    const text = textOf(html);
    expect(html).toContain('data-birth-sky-flow="true"');
    expect(html).toContain('data-birth-sky-origin="relocation"');
    expect(html).toContain('data-birth-sky-relocation-banner="true"');
    expect(html).toContain('data-birth-sky-exit="relocation"');
    expect(text).toContain("Cape Town");
    expect(text).toContain("33°56′S 18°25′E");
    expect(text).toContain("Moscow");
    expect(text).toContain("Return to relocation wheel");
    expect(text).toContain("24°58′");
  });

  it("omits the relocation banner and labels exit 'Back to natal wheel' when opened from natal mode", () => {
    const html = renderToStaticMarkup(
      <BirthSkyFlow
        birthChart={charts.C}
        birthPlaceName="New York"
        birthDate="1990-06-15"
        birthTime="08:00"
        relocatedFrom={null}
        initialFocus="overview"
        activeFilters={DEFAULT_FILTERS}
        showSymbols
        onExit={() => {}}
      />,
    );
    expect(html).toContain('data-birth-sky-origin="natal"');
    expect(html).not.toContain("data-birth-sky-relocation-banner");
    expect(html).toContain('data-birth-sky-exit="natal"');
    expect(textOf(html)).toContain("Back to natal wheel");
  });

  it("renders loading and error retry states cleanly when birthplace chart is loading or failed", () => {
    const loadingHtml = renderToStaticMarkup(
      <BirthSkyFlow
        birthChart={null}
        loading
        relocatedFrom="Moscow"
        initialFocus="overview"
        activeFilters={DEFAULT_FILTERS}
        showSymbols
        onExit={() => {}}
      />,
    );
    expect(loadingHtml).toContain('data-birth-sky-loading="true"');
    expect(textOf(loadingHtml)).toContain("Loading birthplace chart");

    const errorHtml = renderToStaticMarkup(
      <BirthSkyFlow
        birthChart={null}
        error="Failed"
        onRetry={() => {}}
        relocatedFrom="Moscow"
        initialFocus="overview"
        activeFilters={DEFAULT_FILTERS}
        showSymbols
        onExit={() => {}}
      />,
    );
    expect(errorHtml).toContain('data-birth-sky-error="true"');
    expect(errorHtml).toContain('data-birth-sky-retry="true"');
  });

  it("renders cleanly in Russian and has complete EN/RU key parity in birthSky", async () => {
    type Tree = { [key: string]: string | Tree };
    function leaves(tree: Tree, prefix = ""): Array<[string, string]> {
      return Object.entries(tree).flatMap(([key, value]): Array<[string, string]> =>
        typeof value === "string" ? [[`${prefix}${key}`, value]] : leaves(value, `${prefix}${key}.`),
      );
    }
    const enSky = leaves(en.birthSky as Tree);
    const ruSky = leaves(ru.birthSky as Tree);
    expect(ruSky.map(([k]) => k).sort()).toEqual(enSky.map(([k]) => k).sort());
    expect([...enSky, ...ruSky].filter(([, v]) => v.trim() === "")).toEqual([]);

    await i18next.changeLanguage("ru");
    try {
      const html = renderToStaticMarkup(
        <BirthSkyFlow
          birthChart={charts.A}
          birthPlaceName="Кейптаун"
          birthDate="2002-03-30"
          birthTime="03:30"
          relocatedFrom="Москва"
          initialFocus="asc"
          activeFilters={DEFAULT_FILTERS}
          showSymbols
          onExit={() => {}}
        />,
      );
      expect(html).not.toContain("birthSky.");
      expect(html).not.toContain("natalWheel.");
      expect(html).not.toContain("NaN");
      expect(html).not.toContain("undefined");
      expect(textOf(html)).toContain("Небо рождения");
      expect(textOf(html)).toContain((ru.birthSky as { returnToRelocation: string }).returnToRelocation);
    } finally {
      await i18next.changeLanguage("en");
    }
  });
});
