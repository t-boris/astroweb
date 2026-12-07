import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import {
  ASPECT_COLORS,
  CHART_LAYOUT,
  DEFAULT_ASPECT_TYPES,
  MUSICAL_SCALE_IDS,
  PLANET_GLYPHS,
  PLANET_MUSIC_IDS,
  buildSingleChartScore,
  getPlaybackVisualState,
} from "@astroweb/chart-core";
import { loadFixtures, type FixtureName } from "@astroweb/chart-core/test-fixtures";
import { buildWheelModel } from "@/components/chart/wheelModel";
import WheelSvg from "@/components/chart/WheelSvg";
import WheelMusicOverlay from "@/components/chart/WheelMusicOverlay";
import ChartMusicBar from "@/components/chart/ChartMusicBar";
import ChartSoundGuide from "@/components/chart/ChartSoundGuide";
import NatalChart from "@/components/chart/NatalChart";
import type { WheelMusicOverlayData } from "@/lib/chartAudioTypes";

const { charts } = loadFixtures();
const { cx, cy, outerRadius } = CHART_LAYOUT;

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

const noop = () => {};

describe("WheelMusicOverlay", () => {
  const defaultFilters = new Set(DEFAULT_ASPECT_TYPES);
  const modelA = buildWheelModel(charts.A, defaultFilters);

  it("places the beam at 0° on the left (9 o'clock) axis and at 90° at the bottom (6 o'clock)", () => {
    const overlay0: WheelMusicOverlayData = {
      beamOffsetDeg: 0,
      activePlanetIds: new Set(),
      activeNatalAccents: [],
      soloPlanetId: null,
    };
    const html0 = renderToStaticMarkup(
      <svg viewBox="0 0 1000 1000">
        <WheelMusicOverlay model={modelA} overlay={overlay0} />
      </svg>,
    );
    const beam0 = tagsWith(html0, "line", "data-music-beam")[0];
    expect(beam0).toBeDefined();
    expect(beam0["data-beam-offset"]).toBe("0.00");
    expect(Number(beam0.x1)).toBeCloseTo(cx, 3);
    expect(Number(beam0.y1)).toBeCloseTo(cy, 3);
    expect(Number(beam0.x2)).toBeCloseTo(cx - outerRadius, 3);
    expect(Number(beam0.x2)).toBeLessThan(cx);
    expect(Number(beam0.y2)).toBeCloseTo(cy, 3);
    expect(html0).toContain('data-layer="music-overlay"');
    expect(html0).toContain('aria-hidden="true"');
    expect(html0).not.toContain('role="img"');

    const overlay90: WheelMusicOverlayData = {
      beamOffsetDeg: 90,
      activePlanetIds: new Set(),
      activeNatalAccents: [],
      soloPlanetId: null,
    };
    const html90 = renderToStaticMarkup(
      <svg viewBox="0 0 1000 1000">
        <WheelMusicOverlay model={modelA} overlay={overlay90} />
      </svg>,
    );
    const beam90 = tagsWith(html90, "line", "data-music-beam")[0];
    expect(beam90).toBeDefined();
    expect(beam90["data-beam-offset"]).toBe("90.00");
    expect(Number(beam90.x2)).toBeCloseTo(cx, 3);
    expect(Number(beam90.y2)).toBeCloseTo(cy + outerRadius, 3);
    expect(Number(beam90.y2)).toBeGreaterThan(cy);
    expect(html90).not.toContain("NaN");
    expect(html90).not.toContain("undefined");
  });

  it("renders active planet halos, solo highlight ring, and glowing active natal aspect chords cleanly", () => {
    const score = buildSingleChartScore(charts.A, defaultFilters);
    const sampleAccent = score.accents[0];
    expect(sampleAccent).toBeDefined();

    const visual = getPlaybackVisualState(score, sampleAccent.accentTimeSec, "A");
    const overlay: WheelMusicOverlayData = {
      beamOffsetDeg: visual.beamOffsetDeg,
      activePlanetIds: new Set(["Sun", "Moon", sampleAccent.aPlanet, sampleAccent.bPlanet]),
      activeNatalAccents: [sampleAccent],
      soloPlanetId: "Venus",
    };

    const html = renderToStaticMarkup(
      <svg viewBox="0 0 1000 1000">
        <WheelMusicOverlay model={modelA} overlay={overlay} />
      </svg>,
    );

    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).not.toContain('role="img"');

    const activePlanetGroups = tagsWith(html, "g", "data-music-active-planet").map(
      (g) => g["data-music-active-planet"],
    );
    expect(activePlanetGroups).toContain("Sun");
    expect(activePlanetGroups).toContain("Moon");

    const soloRings = tagsWith(html, "circle", "data-music-solo-ring");
    expect(soloRings).toHaveLength(1);
    expect(soloRings[0]["data-music-solo-ring"]).toBe("Venus");

    const activeChords = tagsWith(html, "line", "data-music-active-aspect");
    expect(activeChords).toHaveLength(1);
    expect(activeChords[0]["data-music-active-aspect"]).toBe(sampleAccent.aspectType);
    expect(activeChords[0].stroke).toBe(ASPECT_COLORS[sampleAccent.aspectType]);
  });

  it("guards against non-finite beam offsets without producing NaN", () => {
    const overlay: WheelMusicOverlayData = {
      beamOffsetDeg: Number.NaN,
      activePlanetIds: new Set(["Sun"]),
      activeNatalAccents: [],
      soloPlanetId: null,
    };
    const html = renderToStaticMarkup(
      <svg viewBox="0 0 1000 1000">
        <WheelMusicOverlay model={modelA} overlay={overlay} />
      </svg>,
    );
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(tagsWith(html, "line", "data-music-beam")[0]["data-beam-offset"]).toBe("0.00");
  });
});

describe("WheelSvg musicOverlay integration", () => {
  const modelA = buildWheelModel(charts.A, new Set(DEFAULT_ASPECT_TYPES));

  it("omits all overlay markup when musicOverlay is omitted or null (image export safety)", () => {
    const omitted = renderToStaticMarkup(
      <WheelSvg model={modelA} showSymbols ariaLabel="Natal chart wheel" />,
    );
    const explicitNull = renderToStaticMarkup(
      <WheelSvg model={modelA} showSymbols ariaLabel="Natal chart wheel" musicOverlay={null} />,
    );
    for (const html of [omitted, explicitNull]) {
      expect(html).not.toContain("wheel-music-overlay");
      expect(html).not.toContain('data-layer="music-overlay"');
      expect(html).not.toContain("data-music-beam");
      expect((html.match(/role="img"/g) ?? []).length).toBe(1);
    }
  });

  it("renders the overlay inside the wheel when musicOverlay is provided without adding role=img", () => {
    const html = renderToStaticMarkup(
      <WheelSvg
        model={modelA}
        showSymbols
        ariaLabel="Natal chart wheel"
        musicOverlay={{
          beamOffsetDeg: 45,
          activePlanetIds: new Set(["Sun"]),
          activeNatalAccents: [],
          soloPlanetId: "Sun",
        }}
      />,
    );
    expect(html).toContain('data-layer="music-overlay"');
    expect(html).toContain('data-beam-offset="45.00"');
    expect(html).toContain('data-music-active-planet="Sun"');
    expect(html).toContain('data-music-solo-ring="Sun"');
    expect((html.match(/role="img"/g) ?? []).length).toBe(1);
  });
});

describe("ChartMusicBar", () => {
  it("renders ensemble mode with all 10 planet pills, scale options, and proper ARIA", () => {
    const html = renderToStaticMarkup(
      <ChartMusicBar
        status="idle"
        currentTimeSec={0}
        durationSec={24}
        scale="lydian"
        soloPlanetId={null}
        onPlayPause={noop}
        onStop={noop}
        onSelectScale={noop}
        onSelectSolo={noop}
      />,
    );

    expect(html).not.toContain("chartMusic.");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).not.toContain('role="img"');

    // Play button has no aria-pressed (its label switches between Play/Pause/Resume)
    const playBtn = tagsWith(html, "button", "data-music-play")[0];
    expect(playBtn).toBeDefined();
    expect(playBtn["data-music-status"]).toBe("idle");
    expect(playBtn["aria-pressed"]).toBeUndefined();
    expect(html).toContain("Play chart");

    // Stop button is disabled when idle at 0:00
    const stopBtn = tagsWith(html, "button", "data-music-stop")[0];
    expect(stopBtn).toBeDefined();
    expect(stopBtn.disabled).toBe("");

    // Progress bar & tabular time readout
    expect(html).toContain("data-music-progress");
    expect(html).toContain("0:00 / 0:24");

    // Scale selector has all 3 scales, with lydian pressed
    const scaleButtons = tagsWith(html, "button", "data-music-scale-option");
    expect(scaleButtons.map((b) => b["data-music-scale-option"])).toEqual([...MUSICAL_SCALE_IDS]);
    expect(scaleButtons.find((b) => b["data-music-scale-option"] === "lydian")?.["aria-pressed"]).toBe(
      "true",
    );
    expect(
      scaleButtons.find((b) => b["data-music-scale-option"] === "pentatonic")?.["aria-pressed"],
    ).toBe("false");

    // Ensemble button is pressed; all 10 planet pills are present and unpressed
    const ensembleBtn = tagsWith(html, "button", "data-music-mode")[0];
    expect(ensembleBtn["data-music-mode"]).toBe("ensemble");
    expect(ensembleBtn["aria-pressed"]).toBe("true");

    const soloButtons = tagsWith(html, "button", "data-music-solo");
    expect(soloButtons.map((b) => b["data-music-solo"])).toEqual([...PLANET_MUSIC_IDS]);
    expect(soloButtons.every((b) => b["aria-pressed"] === "false")).toBe(true);
    for (const id of PLANET_MUSIC_IDS) {
      expect(html).toContain(PLANET_GLYPHS[id]);
    }
    expect(soloButtons.find((b) => b["data-music-solo"] === "Sun")?.title).toBe("Golden Horn");
    expect(soloButtons.find((b) => b["data-music-solo"] === "Saturn")?.title).toBe("Warm Cello");

    // No return-to-ensemble button or error banner in default ensemble idle mode
    expect(html).not.toContain("data-music-return-ensemble");
    expect(html).not.toContain("data-music-error");
  });

  it("renders solo mode with active solo status pill, return-to-ensemble button, and updated aria-pressed", () => {
    const html = renderToStaticMarkup(
      <ChartMusicBar
        status="playing"
        currentTimeSec={6.4}
        durationSec={24}
        scale="nocturne"
        soloPlanetId="Venus"
        onPlayPause={noop}
        onStop={noop}
        onSelectScale={noop}
        onSelectSolo={noop}
      />,
    );

    expect(html).not.toContain("chartMusic.");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");

    // Playing state shows Pause label and enabled Stop button
    expect(tagsWith(html, "button", "data-music-play")[0]["data-music-status"]).toBe("playing");
    expect(html).toContain("Pause");
    const stopBtn = tagsWith(html, "button", "data-music-stop")[0];
    expect(stopBtn).toBeDefined();
    expect(stopBtn.disabled).toBeUndefined();
    expect(html).toContain("0:06 / 0:24");

    // Ensemble is unpressed; only Venus is pressed
    expect(tagsWith(html, "button", "data-music-mode")[0]["aria-pressed"]).toBe("false");
    const soloButtons = tagsWith(html, "button", "data-music-solo");
    expect(
      soloButtons.filter((b) => b["aria-pressed"] === "true").map((b) => b["data-music-solo"]),
    ).toEqual(["Venus"]);

    // Solo banner and explicit return-to-ensemble button
    expect(html).toContain("data-music-solo-status");
    expect(html).toContain("Solo: Venus (Velvet Rhodes)");
    expect(html).toContain("data-music-return-ensemble");
    expect(html).toContain("Return to ensemble");
  });

  it("renders Resume label when paused and an accessible alert banner on audio error", () => {
    const pausedHtml = renderToStaticMarkup(
      <ChartMusicBar
        status="paused"
        currentTimeSec={11}
        durationSec={24}
        scale="pentatonic"
        soloPlanetId={null}
        onPlayPause={noop}
        onStop={noop}
        onSelectScale={noop}
        onSelectSolo={noop}
      />,
    );
    expect(pausedHtml).toContain("Resume");
    expect(pausedHtml).toContain("0:11 / 0:24");

    const errorHtml = renderToStaticMarkup(
      <ChartMusicBar
        status="error"
        currentTimeSec={0}
        durationSec={24}
        errorMessage="Web Audio blocked"
        scale="lydian"
        soloPlanetId={null}
        onPlayPause={noop}
        onStop={noop}
        onSelectScale={noop}
        onSelectSolo={noop}
      />,
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain("data-music-error");
    expect(errorHtml).toContain("Web Audio blocked");
  });
});

describe("NatalChart music integration", () => {
  it("renders music playback controls alongside AspectFilters with one role=img and no raw keys or NaN", () => {
    for (const name of Object.keys(charts) as FixtureName[]) {
      const html = renderToStaticMarkup(<NatalChart chart={charts[name]} />);
      expect(html, name).toContain("data-chart-music");
      expect(html, name).toContain("data-music-play");
      expect(html, name).toContain("data-music-solo-bar");
      expect(html, name).toContain('data-music-sound-guide="single"');
      expect(html, name).toContain("data-aspect-filter");
      // Idle wheel carries no playback overlay markup
      expect(html, name).not.toContain('data-layer="music-overlay"');
      // Critical compatibility invariants
      expect((html.match(/role="img"/g) ?? []).length, name).toBe(1);
      expect(html, name).not.toContain("natalWheel.");
      expect(html, name).not.toContain("chartMusic.");
      expect(html, name).not.toContain("NaN");
      expect(html, name).not.toContain("undefined");
    }
  });
});

describe("ChartSoundGuide popup and sound rules", () => {
  it("renders a visible trigger button and keeps dialog content unmounted while closed", () => {
    const html = renderToStaticMarkup(<ChartSoundGuide context="single" scale="lydian" />);
    const trigger = tagsWith(html, "button", "data-music-sound-guide")[0];
    expect(trigger).toBeDefined();
    expect(trigger["data-music-sound-guide"]).toBe("single");
    expect(trigger["aria-label"]).toBe("What do the sounds mean?");
    expect(html).toContain('data-sound-guide-dialog="closed"');
    expect(html).not.toContain("data-sound-guide-planet");
    // Native modal <dialog>: never duplicates role="dialog" or aria-modal, and scopes flex to open:flex
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
    expect(html).toMatch(/class="[^"]*\bopen:flex\b/);
    expect(html).not.toContain('role="img"');
  });

  it("renders all 4 sound rules and all 10 planet voices with audition buttons when open (EN and RU)", async () => {
    const enHtml = renderToStaticMarkup(
      <ChartSoundGuide context="single" scale="lydian" initialOpen />,
    );
    expect(enHtml).toContain('data-sound-guide-dialog="open"');
    expect(enHtml).toContain("What each sound means");
    expect(tagsWith(enHtml, "div", "data-sound-guide-rule").map((d) => d["data-sound-guide-rule"])).toEqual([
      "beam",
      "pitch",
      "aspects",
      "duet",
    ]);
    expect(
      tagsWith(enHtml, "li", "data-sound-guide-planet").map((li) => li["data-sound-guide-planet"]),
    ).toEqual([...PLANET_MUSIC_IDS]);
    expect(
      tagsWith(enHtml, "button", "data-sound-sample").map((b) => b["data-sound-sample"]),
    ).toEqual([...PLANET_MUSIC_IDS]);
    expect(enHtml).not.toContain("chartMusic.");
    expect(enHtml).not.toContain("NaN");
    expect(enHtml).not.toContain("undefined");

    // In duet context, the duet rule leads the list
    const duetHtml = renderToStaticMarkup(
      <ChartSoundGuide context="duet" scale="pentatonic" initialOpen />,
    );
    expect(
      tagsWith(duetHtml, "div", "data-sound-guide-rule").map((d) => d["data-sound-guide-rule"])[0],
    ).toBe("duet");

    // Russian translations render cleanly with zero raw keys
    await i18next.changeLanguage("ru");
    try {
      const ruHtml = renderToStaticMarkup(
        <ChartSoundGuide context="single" scale="lydian" initialOpen />,
      );
      expect(ruHtml).toContain("Что означает каждый звук");
      expect(ruHtml).toContain("Луч и момент вступления");
      expect(ruHtml).toContain("Акценты аспектов (парное звучание)");
      expect(ruHtml).toContain("Золотой горн");
      expect(ruHtml).toContain("Глубокий гонг");
      expect(ruHtml).not.toContain("chartMusic.");
    } finally {
      await i18next.changeLanguage("en");
    }
  });
});
