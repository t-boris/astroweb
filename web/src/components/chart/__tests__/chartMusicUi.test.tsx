import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ComponentProps } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import {
  ASPECT_COLORS,
  CHART_LAYOUT,
  DEFAULT_ASPECT_TYPES,
  MUSICAL_SCALE_IDS,
  MUSIC_BACKGROUND_IDS,
  PLANET_GLYPHS,
  PLANET_MUSIC_IDS,
  buildSingleChartScore,
  cyclePositionSec,
  getPlaybackVisualState,
  suggestedBackground,
} from "@astroweb/chart-core";
import { loadFixtures, type FixtureName } from "@astroweb/chart-core/test-fixtures";
import { buildWheelModel } from "@/components/chart/wheelModel";
import WheelSvg from "@/components/chart/WheelSvg";
import WheelMusicOverlay from "@/components/chart/WheelMusicOverlay";
import ChartMusicBar from "@/components/chart/ChartMusicBar";
import ChartMusicDownload from "@/components/chart/ChartMusicDownload";
import ChartSoundGuide from "@/components/chart/ChartSoundGuide";
import NatalChart from "@/components/chart/NatalChart";
import type { WheelMusicOverlayData } from "@/lib/chartAudioTypes";

// Static renders never encode: the MP3 work is replaced, the file names stay the engine's own.
vi.mock("@/lib/chartAudioMp3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chartAudioMp3")>()),
  downloadChartMusic: vi.fn(),
  shareOrDownloadChartMusic: vi.fn(),
}));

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

const defaultFilters = new Set(DEFAULT_ASPECT_TYPES);

/** The bar of chart A in its first state: idle, ensemble, no background, endless play off. */
function barProps(overrides: Partial<ComponentProps<typeof ChartMusicBar>> = {}): ComponentProps<typeof ChartMusicBar> {
  return {
    status: "idle",
    currentTimeSec: 0,
    durationSec: 24,
    scale: "lydian",
    soloPlanetId: null,
    background: "none",
    backgroundSuggestion: null,
    loop: false,
    onPlayPause: noop,
    onStop: noop,
    onSelectScale: noop,
    onSelectSolo: noop,
    onSelectBackground: noop,
    onToggleLoop: noop,
    buildDownloadScore: (form) => buildSingleChartScore(charts.A, defaultFilters, { form }),
    ...overrides,
  };
}

/** Text of an element found by its start tag, with the tags inside removed. */
function textOfElement(html: string, tag: string, attr: string): string | null {
  const m = html.match(new RegExp(`<${tag}\\b[^>]*\\b${attr}(?:="[^"]*")?[^>]*>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() : null;
}

describe("WheelMusicOverlay", () => {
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
    const html = renderToStaticMarkup(<ChartMusicBar {...barProps()} />);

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
      <ChartMusicBar {...barProps({ status: "playing", currentTimeSec: 6.4, scale: "nocturne", soloPlanetId: "Venus" })} />,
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
      <ChartMusicBar {...barProps({ status: "paused", currentTimeSec: 11, scale: "pentatonic" })} />,
    );
    expect(pausedHtml).toContain("Resume");
    expect(pausedHtml).toContain("0:11 / 0:24");

    const errorHtml = renderToStaticMarkup(
      <ChartMusicBar {...barProps({ status: "error", errorMessage: "Web Audio blocked" })} />,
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

    for (const [markup, expected] of [[enHtml, "voices"], [duetHtml, "rules"]]) {
      const selected = tagsWith(markup, "button", "aria-controls").filter(button => button["aria-pressed"] === "true");
      expect(selected).toHaveLength(1);
      const pageId = selected[0]["aria-controls"];
      expect(pageId.endsWith(`-${expected}`)).toBe(true);
      const pages = tagsWith(markup, "section", "id");
      expect(pages.filter(page => !("hidden" in page)).map(page => page.id)).toEqual([pageId]);
    }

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

describe("Background, endless play and the MP3 download in the music bar (chart music REQ-003..REQ-005)", () => {
  const pressedOf = (chips: Attrs[]) =>
    chips.filter((c) => c["aria-pressed"] === "true").map((c) => c["data-music-background-option"]);

  it("offers No background, Cosmos, Pulse, Star harp and Tide, with No background pressed by default", () => {
    const html = renderToStaticMarkup(<ChartMusicBar {...barProps()} />);
    const chips = tagsWith(html, "button", "data-music-background-option");
    expect(chips.map((c) => c["data-music-background-option"])).toEqual([...MUSIC_BACKGROUND_IDS]);
    expect(chips.map((c) => c["data-music-background-option"])).toEqual(["none", "cosmos", "pulse", "harp", "tide"]);
    expect(pressedOf(chips)).toEqual(["none"]);
    expect(textOfElement(html, "button", 'data-music-background-option="none"')).toBe("No background");
    expect(textOfElement(html, "button", 'data-music-background-option="harp"')).toBe("Star harp");
    expect(html).toContain(">Background<");
    // The chips look like the scale chips.
    const scaleChip = tagsWith(html, "button", "data-music-scale-option")[0];
    expect(chips[0].class).toBe(scaleChip.class);
    // Without a suggestion nothing is marked.
    expect(html).not.toContain("data-music-background-suggested");
    expect(html).not.toContain("data-music-background-suggestion");
    expect(html).not.toContain("✦");

    const chosen = renderToStaticMarkup(<ChartMusicBar {...barProps({ background: "pulse" })} />);
    expect(pressedOf(tagsWith(chosen, "button", "data-music-background-option"))).toEqual(["pulse"]);
  });

  it("marks the background whose element leads the chart with the reason, and switches nothing on (DEC-002)", () => {
    // Chart C has 4 of the 10 music planets in water signs, more than in any other element.
    const suggestion = suggestedBackground([charts.C]);
    expect(suggestion).toEqual({ background: "tide", element: "water" });
    const html = renderToStaticMarkup(<ChartMusicBar {...barProps({ backgroundSuggestion: suggestion })} />);
    const chips = tagsWith(html, "button", "data-music-background-option");
    expect(chips.filter((c) => "data-music-background-suggested" in c).map((c) => c["data-music-background-option"])).toEqual([
      "tide",
    ]);
    expect(textOfElement(html, "button", 'data-music-background-option="tide"')).toBe("Tide✦");
    expect(pressedOf(chips)).toEqual(["none"]);
    expect(textOfElement(html, "p", "data-music-background-suggestion")).toBe(
      "✦ Suits your chart · Most of your planets are in Water signs",
    );
    // The marked chip points screen readers to the reason.
    const tide = chips.find((c) => c["data-music-background-option"] === "tide")!;
    expect(tide["aria-describedby"]).toBeTruthy();
    expect(html).toContain(`id="${tide["aria-describedby"]}"`);
  });

  it("marks nothing when two elements share the lead", () => {
    // Chart A has 4 planets in fire signs and 4 in air signs.
    expect(suggestedBackground([charts.A])).toBeNull();
    const html = renderToStaticMarkup(<NatalChart chart={charts.A} />);
    expect(html).toContain("data-music-background-option");
    expect(html).not.toContain("data-music-background-suggested");
    expect(html).not.toContain("data-music-background-suggestion");
    expect(html).not.toContain("✦");
  });

  it("puts the repeat toggle next to Play and shows the endless marker while it is on (DEC-004)", () => {
    const off = renderToStaticMarkup(<ChartMusicBar {...barProps()} />);
    const toggleOff = tagsWith(off, "button", "data-music-repeat")[0];
    expect(toggleOff["aria-pressed"]).toBe("false");
    expect(textOfElement(off, "button", "data-music-repeat")).toBe("Play without stopping");
    expect(off).not.toContain("data-music-endless");
    expect(off).not.toContain("∞");
    // Play, Stop and the toggle sit together in the transport row.
    expect(off.indexOf("data-music-play")).toBeLessThan(off.indexOf("data-music-repeat"));
    expect(off.indexOf("data-music-stop")).toBeLessThan(off.indexOf("data-music-repeat"));
    expect(off.indexOf("data-music-repeat")).toBeLessThan(off.indexOf("data-music-progress"));

    // While repeating, the time is the position within the cycle and carries the endless marker.
    const on = renderToStaticMarkup(<ChartMusicBar {...barProps({ status: "playing", currentTimeSec: 6.5, loop: true })} />);
    expect(tagsWith(on, "button", "data-music-repeat")[0]["aria-pressed"]).toBe("true");
    expect(on).toContain("data-music-endless");
    expect(textOfElement(on, "span", "data-music-time")).toBe("0:06 / 0:24∞");
    expect(on).toContain("repeats without stopping");
    const progress = tagsWith(on, "div", "role").find((d) => d.role === "progressbar")!;
    expect(progress["aria-valuemax"]).toBe("24");
    expect(progress["aria-valuenow"]).toBe("7");
  });

  it("shows the position within the cycle while an endless score plays its second cycle", () => {
    const score = buildSingleChartScore(charts.C, defaultFilters, { settings: { background: "cosmos" }, form: "loop" });
    // Two cycles in the buffer (variant A, then B); the clock counts each from 0:00.
    expect(score.durationSec).toBeCloseTo(2 * score.fullCycleDurationSec, 6);
    expect(cyclePositionSec(score, score.fullCycleDurationSec + 5.2)).toBeCloseTo(5.2, 6);
  });

  it("renders the background row, the repeat toggle and the download in the chart's panel", () => {
    const html = renderToStaticMarkup(<NatalChart chart={charts.C} />);
    expect(pressedOf(tagsWith(html, "button", "data-music-background-option"))).toEqual(["none"]);
    expect(tagsWith(html, "button", "data-music-background-option").find((c) => "data-music-background-suggested" in c)?.[
      "data-music-background-option"
    ]).toBe("tide");
    expect(tagsWith(html, "button", "data-music-repeat")[0]["aria-pressed"]).toBe("false");
    expect(textOfElement(html, "button", "data-music-download")).toBe("Download MP3");
    expect(textOfElement(html, "span", "data-music-time")).toBe("0:00 / 0:24");
    expect(html).not.toContain("chartMusic.");
    expect(html).not.toContain("NaN");
  });
});

describe("ChartMusicDownload (chart music REQ-005, DEC-005)", () => {
  const build = (form: "once" | "long") => buildSingleChartScore(charts.A, defaultFilters, { form });

  it("is one button that opens two lengths, One cycle and the Long version, labelled from the cycle", () => {
    const closed = renderToStaticMarkup(<ChartMusicDownload kind="chart" cycleSec={24} buildScore={build} />);
    const closedButton = tagsWith(closed, "button", "data-music-download")[0];
    expect(closedButton["data-music-download"]).toBe("chart");
    expect(closedButton["aria-expanded"]).toBe("false");
    expect(textOfElement(closed, "button", "data-music-download")).toBe("Download MP3");
    expect(closed).not.toContain("data-music-download-choices");

    const open = renderToStaticMarkup(<ChartMusicDownload kind="chart" cycleSec={24} buildScore={build} initialOpen />);
    const openButton = tagsWith(open, "button", "data-music-download")[0];
    expect(openButton["aria-expanded"]).toBe("true");
    expect(open).toContain(`id="${openButton["aria-controls"]}"`);
    expect(tagsWith(open, "button", "data-music-download-form").map((b) => b["data-music-download-form"])).toEqual([
      "once",
      "long",
    ]);
    expect(textOfElement(open, "button", 'data-music-download-form="once"')).toBe("One cycle · 0:24");
    expect(textOfElement(open, "button", 'data-music-download-form="long"')).toBe("Long version · ~2:00");

    // The lengths come from the score's cycle, not from fixed texts.
    const longer = renderToStaticMarkup(<ChartMusicDownload kind="chart" cycleSec={30} buildScore={build} initialOpen />);
    expect(textOfElement(longer, "button", 'data-music-download-form="once"')).toBe("One cycle · 0:30");
    expect(textOfElement(longer, "button", 'data-music-download-form="long"')).toBe("Long version · ~2:30");
  });

  it("shows the progress in the button while the file is prepared and offers no second start", () => {
    const html = renderToStaticMarkup(
      <ChartMusicDownload
        kind="chart"
        cycleSec={24}
        buildScore={build}
        initialOpen
        initialStatus={{ kind: "preparing", form: "long", percent: 45 }}
      />,
    );
    const button = tagsWith(html, "button", "data-music-download")[0];
    expect(textOfElement(html, "button", "data-music-download")).toBe("Preparing MP3… 45%");
    expect(button["aria-disabled"]).toBe("true");
    expect(button["aria-busy"]).toBe("true");
    // Focus stays on the button: it is aria-disabled, not disabled.
    expect(button.disabled).toBeUndefined();
    expect(html).not.toContain("data-music-download-choices");
    expect(html).not.toContain('role="alert"');
  });

  it("says when the file is saved and shows a plain alert when it fails, in English and Russian", async () => {
    const done = renderToStaticMarkup(
      <ChartMusicDownload
        kind="chart"
        cycleSec={24}
        buildScore={build}
        initialStatus={{ kind: "done", method: "download", fileName: "natal-chart-music.mp3" }}
      />,
    );
    expect(textOfElement(done, "p", "data-music-download-done")).toBe("Saved natal-chart-music.mp3");
    expect(done).toContain('role="status"');

    const failed = renderToStaticMarkup(
      <ChartMusicDownload kind="chart" cycleSec={24} buildScore={build} initialStatus={{ kind: "error" }} />,
    );
    expect(failed).toContain('role="alert"');
    expect(textOfElement(failed, "p", "data-music-download-error")).toBe("Could not prepare the MP3. Please try again.");
    // The button is ready for the next try.
    expect(textOfElement(failed, "button", "data-music-download")).toBe("Download MP3");

    await i18next.changeLanguage("ru");
    try {
      const ruOpen = renderToStaticMarkup(<ChartMusicDownload kind="chart" cycleSec={24} buildScore={build} initialOpen />);
      expect(textOfElement(ruOpen, "button", "data-music-download")).toBe("Скачать MP3");
      expect(textOfElement(ruOpen, "button", 'data-music-download-form="once"')).toBe("Один круг · 0:24");
      expect(textOfElement(ruOpen, "button", 'data-music-download-form="long"')).toBe("Длинная версия · ~2:00");
      const ruPreparing = renderToStaticMarkup(
        <ChartMusicDownload
          kind="chart"
          cycleSec={24}
          buildScore={build}
          initialStatus={{ kind: "preparing", form: "once", percent: 45 }}
        />,
      );
      expect(textOfElement(ruPreparing, "button", "data-music-download")).toBe("Готовлю MP3… 45%");
      const ruFailed = renderToStaticMarkup(
        <ChartMusicDownload kind="chart" cycleSec={24} buildScore={build} initialStatus={{ kind: "error" }} />,
      );
      expect(textOfElement(ruFailed, "p", "data-music-download-error")).toBe("Не удалось подготовить MP3. Попробуйте ещё раз.");
      const ruBar = renderToStaticMarkup(
        <ChartMusicBar {...barProps({ loop: true, backgroundSuggestion: suggestedBackground([charts.unknownTime]) })} />,
      );
      expect(textOfElement(ruBar, "button", "data-music-repeat")).toBe("Без остановки");
      expect(textOfElement(ruBar, "button", 'data-music-background-option="none"')).toBe("Без фона");
      expect(textOfElement(ruBar, "button", 'data-music-background-option="harp"')).toBe("Звёздная арфа");
      expect(textOfElement(ruBar, "p", "data-music-background-suggestion")).toBe(
        "✦ Подходит вашей карте · Больше всего планет в знаках Земли",
      );
      expect(ruBar).toContain(">Фон<");
      expect(ruBar).not.toContain("chartMusic.");
    } finally {
      await i18next.changeLanguage("en");
    }
  });
});

describe("ChartSoundGuide backgrounds, endless play and download (chart music REQ-003)", () => {
  it("explains each background with its element and a sample, the angles, endless play and the MP3 (EN and RU)", async () => {
    const en = renderToStaticMarkup(<ChartSoundGuide context="single" scale="nocturne" initialOpen />);
    expect(en).toContain("data-sound-guide-backgrounds");
    expect(tagsWith(en, "li", "data-sound-guide-background").map((li) => li["data-sound-guide-background"])).toEqual([
      "cosmos",
      "pulse",
      "harp",
      "tide",
    ]);
    const samples = tagsWith(en, "button", "data-sound-sample-background");
    expect(samples.map((b) => b["data-sound-sample-background"])).toEqual(["cosmos", "pulse", "harp", "tide"]);
    expect(samples[2]["aria-label"]).toBe("Play sample of the Star harp background");
    expect(en).toContain(">Backgrounds<");
    for (const element of ["Earth", "Fire", "Air", "Water"]) expect(en).toContain(`Suits charts strong in ${element}.`);
    expect(en).toContain("It follows your chart’s angles");
    expect(en).toContain("Play without stopping repeats the music");
    expect(en).toContain("Download MP3 saves exactly what you hear");
    expect(en).not.toContain("chartMusic.");

    await i18next.changeLanguage("ru");
    try {
      const ru = renderToStaticMarkup(<ChartSoundGuide context="duet" scale="lydian" initialOpen />);
      expect(ru).toContain(">Фоны<");
      expect(ru).toContain("Подходит картам с сильной Землёй.");
      expect(ru).toContain("Подходит картам с сильным Огнём.");
      expect(ru).toContain("Подходит картам с сильным Воздухом.");
      expect(ru).toContain("Подходит картам с сильной Водой.");
      expect(ru).toContain("Он следует углам вашей карты");
      expect(ru).toContain("«Без остановки» повторяет музыку");
      expect(ru).toContain("«Скачать MP3» сохраняет ровно то, что вы слышите");
      expect(tagsWith(ru, "button", "data-sound-sample-background")[0]["aria-label"]).toBe("Послушать фон «Космос»");
      expect(ru).not.toContain("chartMusic.");
    } finally {
      await i18next.changeLanguage("en");
    }
  });
});
