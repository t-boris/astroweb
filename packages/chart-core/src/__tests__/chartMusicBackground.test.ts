import { describe, expect, it } from "vitest";
import {
  BACKGROUND_ELEMENTS,
  BACKGROUND_SAMPLE_BARS,
  BARS_PER_CYCLE,
  BEATS_PER_CYCLE,
  DEFAULT_ASPECT_TYPES,
  DEFAULT_MUSIC_SETTINGS,
  FULL_CYCLE_DURATION_SEC,
  LONG_VERSION_CYCLES,
  LONG_VERSION_TAIL_SEC,
  MUSICAL_SCALE_IDS,
  MUSIC_BACKGROUND_IDS,
  PLANET_MUSIC_IDS,
  ZODIAC_SIGNS,
  buildBackgroundSampleScore,
  buildChordPlan,
  buildDuetScore,
  buildPlanetSampleScore,
  buildSingleChartScore,
  chordScaleSteps,
  cyclePositionSec,
  getAngles,
  getPlaybackVisualState,
  musicalScaleIntervals,
  musicalScaleLength,
  resolveSectionStartBars,
  scaleStepMidi,
  suggestedBackground,
  sweepOnsetTime,
  wheelRotation,
  type BackgroundNoteEvent,
  type BaseMusicalScore,
  type ChartAngles,
  type ChartPosition,
  type ChartResult,
  type MusicBackgroundStyleId,
  type MusicalScaleId,
  type PlanetMusicId,
  type ScoreForm,
} from "../index";
import { loadFixtures } from "./chartFixtures";

const { charts } = loadFixtures();
const FILTERS = new Set(DEFAULT_ASPECT_TYPES);
const STYLES = MUSIC_BACKGROUND_IDS.filter((id): id is MusicBackgroundStyleId => id !== "none");
const CYCLE = FULL_CYCLE_DURATION_SEC;
const BEAT = CYCLE / BEATS_PER_CYCLE;
const BAR = CYCLE / BARS_PER_CYCLE;

/** A chart with exact planet longitudes (signs derived from them), a left edge and optional angles. */
function makeChart(options: {
  rotationDeg?: number;
  angles?: ChartAngles | null;
  planetLons?: Partial<Record<PlanetMusicId, number>>;
}): ChartResult {
  const angles = options.angles ?? null;
  const timeEstimated = angles === null;
  const rotation = options.rotationDeg ?? (angles ? angles.asc : 0);
  const positions: ChartPosition[] = PLANET_MUSIC_IDS.map((id, idx) => {
    const lon = options.planetLons?.[id] ?? (idx * 37) % 360;
    return {
      id,
      kind: "planet",
      lon,
      sign: ZODIAC_SIGNS[Math.floor(lon / 30) % 12],
      degreeInSign: lon % 30,
      house: timeEstimated ? null : 1,
      retrograde: false,
      speed: 1,
    };
  });
  return {
    meta: { houseSystem: "placidus", zodiac: "tropical", timeUsed: timeEstimated ? null : "12:00", timezoneUsed: "UTC" },
    points: [],
    houses: {
      system: "placidus",
      cusps: timeEstimated ? [] : Array.from({ length: 12 }, (_, i) => (rotation + i * 30) % 360),
      asc: angles?.asc ?? null,
      mc: angles?.mc ?? null,
    },
    aspects: [],
    context: {
      calcVersion: 2,
      requestedHouseSystem: "placidus",
      usedHouseSystem: "placidus",
      utc: "2000-01-01T12:00:00.000Z",
      lat: 0,
      lng: 0,
      timezone: "UTC",
      timeEstimated,
      conventions: { node: "mean", lilith: "mean", fortune: "by-horizon" },
      chironAvailable: false,
    },
    positions,
    angles,
    sharedAspects: [],
  };
}

/** Pitch class (0-11) of a frequency rounded to 0.01 Hz. */
function pitchClassOf(hz: number): number {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return ((midi % 12) + 12) % 12;
}

function scalePitchClasses(scale: MusicalScaleId): Set<number> {
  return new Set(musicalScaleIntervals(scale).map((semitone) => semitone % 12));
}

/** Index of a pitch class within the scale (its scale step), for step distances. */
function scaleIndexOf(scale: MusicalScaleId, pitchClass: number): number {
  return musicalScaleIntervals(scale).findIndex((semitone) => semitone % 12 === pitchClass);
}

function isOnGrid(timeSec: number, gridSec: number): boolean {
  const ratio = timeSec / gridSec;
  return Math.abs(ratio - Math.round(ratio)) < 1e-6;
}

function single(chart: ChartResult, background: string, form: ScoreForm = "once", scale: MusicalScaleId = "lydian") {
  return buildSingleChartScore(chart, FILTERS, {
    settings: { background: background as MusicBackgroundStyleId, scale },
    form,
  });
}

describe("chart music backgrounds: vocabulary and suggestion (DEC-002)", () => {
  it("offers no background first, then the four backgrounds, each tied to an element", () => {
    expect(MUSIC_BACKGROUND_IDS).toEqual(["none", "cosmos", "pulse", "harp", "tide"]);
    expect(BACKGROUND_ELEMENTS).toEqual({ cosmos: "earth", pulse: "fire", harp: "air", tide: "water" });
    expect(DEFAULT_MUSIC_SETTINGS.background).toBe("none");
    expect(buildSingleChartScore(charts.A, FILTERS).backgroundEvents).toEqual([]);
  });

  it("suggests the background of the element holding most of the ten planets, and nothing on a tie", () => {
    // Fire signs: Aries 0-30, Leo 120-150, Sagittarius 240-270; water: Cancer 90-120, Scorpio 210-240, Pisces 330-360.
    const fiery = makeChart({
      planetLons: { Sun: 5, Moon: 125, Mercury: 245, Venus: 15, Mars: 135, Jupiter: 95, Saturn: 215, Uranus: 45, Neptune: 75, Pluto: 165 },
    });
    expect(suggestedBackground([fiery])).toEqual({ background: "pulse", element: "fire" });

    const watery = makeChart({
      planetLons: { Sun: 95, Moon: 215, Mercury: 335, Venus: 100, Mars: 220, Jupiter: 340, Saturn: 5, Uranus: 45, Neptune: 75, Pluto: 165 },
    });
    expect(suggestedBackground([watery])).toEqual({ background: "tide", element: "water" });

    // 3 fire, 3 earth, 2 air, 2 water: a tie for first place suggests nothing.
    const tied = makeChart({
      planetLons: { Sun: 5, Moon: 125, Mercury: 245, Venus: 35, Mars: 155, Jupiter: 275, Saturn: 65, Uranus: 185, Neptune: 95, Pluto: 215 },
    });
    expect(suggestedBackground([tied])).toBeNull();
    expect(suggestedBackground([])).toBeNull();
  });

  it("uses the planets of both charts in the duet", () => {
    const fiery = makeChart({
      planetLons: { Sun: 5, Moon: 125, Mercury: 245, Venus: 15, Mars: 135, Jupiter: 95, Saturn: 215, Uranus: 45, Neptune: 75, Pluto: 165 },
    });
    // Six water planets and four earth planets in the partner chart.
    const watery = makeChart({
      planetLons: { Sun: 95, Moon: 215, Mercury: 335, Venus: 100, Mars: 220, Jupiter: 340, Saturn: 35, Uranus: 155, Neptune: 275, Pluto: 40 },
    });
    // Fire 5 + 0, water 2 + 6: water leads only when both charts count.
    expect(suggestedBackground([fiery])?.element).toBe("fire");
    expect(suggestedBackground([fiery, watery])).toEqual({ background: "tide", element: "water" });
  });
});

describe("chart music backgrounds: the chord plan follows the chart's angles (DEC-001)", () => {
  it("starts sections at bar 0 and at the bars nearest to the beam crossing IC, DSC and MC", () => {
    for (const chart of [charts.A, charts.B, charts.C, charts.D]) {
      const angles = getAngles(chart)!;
      const startLon = wheelRotation(chart);
      const expectedBars = [angles.ic, angles.dsc, angles.mc].map((lon) =>
        Math.round(sweepOnsetTime(lon, startLon, CYCLE) / BAR),
      );
      for (const scale of MUSICAL_SCALE_IDS) {
        const plan = buildChordPlan(chart, scale, CYCLE);
        expect(plan.map((s) => s.angle)).toEqual(["ASC", "IC", "DSC", "MC"]);
        expect(plan.map((s) => s.startBar)).toEqual([0, ...expectedBars]);
        expect(plan.map((s) => s.endBar)).toEqual([...expectedBars, BARS_PER_CYCLE]);
        const lons = [angles.asc, angles.ic, angles.dsc, angles.mc];
        plan.forEach((section, i) => {
          const sign = Math.floor((((lons[i] % 360) + 360) % 360) / 30);
          expect(section.signIndex).toBe(sign);
          expect(section.degree).toBe(sign % musicalScaleLength(scale));
        });
      }
    }
  });

  it("resolves clashing angles deterministically: strictly increasing bars, each section at least one bar", () => {
    // IC and DSC fall in the first bars, MC near the end of the cycle (bar 8 when rounded).
    const early = makeChart({ angles: { asc: 0, ic: 10, dsc: 20, mc: 355 } });
    expect(buildChordPlan(early).map((s) => s.startBar)).toEqual([0, 1, 2, 7]);

    // Every angle crowds the end of the cycle.
    const late = makeChart({ angles: { asc: 0, ic: 300, dsc: 330, mc: 350 } });
    expect(buildChordPlan(late).map((s) => s.startBar)).toEqual([0, 5, 6, 7]);

    // Property check over many desired positions (deterministic pseudo-random input).
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let n = 0; n < 500; n += 1) {
      const desired = [0, Math.round(next() * 8), Math.round(next() * 8), Math.round(next() * 8)].sort((a, b) => a - b);
      const bars = resolveSectionStartBars(desired);
      expect(bars[0]).toBe(0);
      for (let i = 1; i < bars.length; i += 1) expect(bars[i]).toBeGreaterThan(bars[i - 1]);
      expect(bars[bars.length - 1]).toBeLessThanOrEqual(BARS_PER_CYCLE - 1);
      expect(resolveSectionStartBars(desired)).toEqual(bars);
      const alreadyValid = desired.every((bar, i) => i === 0 || (bar > desired[i - 1] && bar <= BARS_PER_CYCLE - 1));
      if (alreadyValid) expect(bars).toEqual(desired);
    }
  });

  it("uses four equal sections at the signs under the sweep when the birth time is unknown", () => {
    for (const scale of MUSICAL_SCALE_IDS) {
      const plan = buildChordPlan(charts.unknownTime, scale);
      expect(plan.map((s) => s.startBar)).toEqual([0, 2, 4, 6]);
      expect(plan.map((s) => s.angle)).toEqual([null, null, null, null]);
      // The left edge is 0° Aries, so bars 0, 2, 4, 6 sweep over 0°, 90°, 180°, 270°.
      expect(plan.map((s) => s.signIndex)).toEqual([0, 3, 6, 9]);
      expect(plan.map((s) => s.degree)).toEqual([0, 3, 6, 9].map((sign) => sign % musicalScaleLength(scale)));
    }
  });

  it("builds diatonic triads: three notes of the scale on the degree, never a diminished fifth", () => {
    for (const scale of MUSICAL_SCALE_IDS) {
      const intervals = musicalScaleIntervals(scale);
      const pcs = scalePitchClasses(scale);
      for (let degree = 0; degree < intervals.length; degree += 1) {
        const steps = chordScaleSteps(intervals, degree);
        expect(steps[0]).toBe(degree);
        const midis = steps.map((step) => scaleStepMidi(intervals, step, 3));
        for (const midi of midis) expect(pcs.has(midi % 12)).toBe(true);
        expect(midis[1]).toBeGreaterThan(midis[0]);
        expect(midis[2]).toBeGreaterThan(midis[1]);
        expect(midis[2] - midis[0]).not.toBe(6);
      }
    }
  });
});

describe("chart music backgrounds: notes in scale, on the beat grid, variants and endings (DEC-001, DEC-004)", () => {
  it("keeps every background note of every background, variant and chart in the chosen scale", () => {
    for (const scale of MUSICAL_SCALE_IDS) {
      const pcs = scalePitchClasses(scale);
      for (const background of STYLES) {
        const scores: BaseMusicalScore[] = [
          single(charts.A, background, "loop", scale),
          single(charts.unknownTime, background, "long", scale),
          buildDuetScore(charts.A, charts.B, FILTERS, { settings: { background, scale }, form: "loop" }),
          buildBackgroundSampleScore(background, scale),
        ];
        for (const score of scores) {
          expect(score.backgroundEvents.length).toBeGreaterThan(0);
          for (const event of score.backgroundEvents) {
            expect(pcs.has(pitchClassOf(event.frequencyHz)), `${scale} ${background} ${event.id} ${event.frequencyHz}`).toBe(true);
          }
        }
      }
    }
  });

  it("fits exactly 8 bars of 4 beats into a cycle: thumps on every beat, harp on every 8th, all onsets on the 8th grid", () => {
    for (const cycleDurationSec of [24, 30]) {
      const beat = cycleDurationSec / BEATS_PER_CYCLE;
      for (const background of STYLES) {
        const score = buildSingleChartScore(charts.A, FILTERS, {
          settings: { background, cycleDurationSec },
          form: "loop",
        });
        expect(score.durationSec).toBe(2 * cycleDurationSec);
        for (const event of score.backgroundEvents) {
          expect(isOnGrid(event.timeSec, beat / 2), `${background} ${event.id} at ${event.timeSec}`).toBe(true);
          expect(event.timeSec).toBeGreaterThanOrEqual(0);
          expect(event.timeSec).toBeLessThan(score.durationSec);
        }
        if (background === "pulse") {
          for (const [variant, cycle] of [["A", 0], ["B", 1]] as const) {
            const onBeats = score.backgroundEvents.filter(
              (e) => e.voice === "pulse" && e.variant === variant && isOnGrid(e.timeSec, beat),
            );
            expect(onBeats).toHaveLength(BEATS_PER_CYCLE);
            expect(onBeats.map((e) => Math.round((e.timeSec - cycle * cycleDurationSec) / beat))).toEqual(
              Array.from({ length: BEATS_PER_CYCLE }, (_, i) => i),
            );
          }
          // Variant A's bass is on beats 1 and 3 of every bar (plus the lead-in on the final beat).
          const bassA = score.backgroundEvents.filter((e) => e.voice === "bass" && e.variant === "A");
          const beatsInBar = new Set(bassA.map((e) => Math.round(e.timeSec / beat) % 4));
          expect([...beatsInBar].sort()).toEqual([0, 2, 3]);
          expect(bassA.filter((e) => Math.round(e.timeSec / beat) % 4 === 3).map((e) => Math.round(e.timeSec / beat))).toEqual([31]);
        }
        if (background === "harp") {
          for (const variant of ["A", "B"] as const) {
            const notes = score.backgroundEvents.filter((e) => e.variant === variant);
            expect(notes).toHaveLength(BEATS_PER_CYCLE * 2);
            expect(notes.every((e) => e.voice === "harp")).toBe(true);
          }
        }
      }
    }
  });

  it("changes chords on the section bars: pads start at section starts or on the lead-in beat", () => {
    const plan = buildChordPlan(charts.A);
    const sectionStarts = new Set(plan.map((s) => s.startBar * 4 * BEAT));
    for (const background of ["cosmos", "tide"] as const) {
      const score = single(charts.A, background);
      for (const pad of score.backgroundEvents.filter((e) => e.voice === "pad")) {
        expect(sectionStarts.has(pad.timeSec) || Math.abs(pad.timeSec - (CYCLE - BEAT)) < 1e-6, pad.id).toBe(true);
      }
      const swells = score.backgroundEvents.filter((e) => e.voice === "tide");
      if (background === "tide") expect(swells.map((e) => e.timeSec)).toEqual([...sectionStarts]);
    }
  });

  it("plays variant A then variant B, which differ in pattern and register yet stay in the scale", () => {
    for (const background of STYLES) {
      const score = single(charts.A, background, "loop");
      const a = score.backgroundEvents.filter((e) => e.variant === "A");
      const b = score.backgroundEvents.filter((e) => e.variant === "B");
      expect(a.every((e) => e.timeSec < CYCLE)).toBe(true);
      expect(b.every((e) => e.timeSec >= CYCLE)).toBe(true);
      const shape = (events: BackgroundNoteEvent[], offset: number) =>
        events.map((e) => `${e.voice}@${(e.timeSec - offset).toFixed(4)}:${e.frequencyHz}`).sort().join(",");
      expect(shape(b, CYCLE)).not.toBe(shape(a, 0));
    }
    const maxPad = (events: readonly BackgroundNoteEvent[], variant: "A" | "B") =>
      Math.max(...events.filter((e) => e.voice === "pad" && e.variant === variant).map((e) => e.frequencyHz));
    const cosmos = single(charts.A, "cosmos", "loop").backgroundEvents;
    expect(maxPad(cosmos, "B")).toBeGreaterThan(maxPad(cosmos, "A") * 1.9);
    // Pulse B syncopates: some of its onsets fall between the beats.
    const pulse = single(charts.A, "pulse", "loop").backgroundEvents;
    expect(pulse.some((e) => e.variant === "B" && !isOnGrid(e.timeSec, BEAT))).toBe(true);
    expect(pulse.every((e) => e.variant === "B" || isOnGrid(e.timeSec, BEAT))).toBe(true);
    // Tide B swells every 2 bars: more swells than A's one per section.
    const tide = single(charts.A, "tide", "loop").backgroundEvents;
    const swells = (variant: "A" | "B") => tide.filter((e) => e.voice === "tide" && e.variant === variant).length;
    expect(swells("B")).toBeGreaterThan(swells("A"));
  });

  it("leads the last beat of each cycle into the next cycle's first chord: the triad one scale step above it", () => {
    const check = (score: BaseMusicalScore, scale: MusicalScaleId, nextFirstDegreeOf: (cycle: number) => number) => {
      const intervals = musicalScaleIntervals(scale);
      const len = intervals.length;
      const pcOfStep = (step: number) => scaleStepMidi(intervals, step, 0) % 12;
      const cycles = Math.round((score.durationSec - (score.form === "long" ? LONG_VERSION_TAIL_SEC : 0)) / CYCLE);
      for (let cycle = 0; cycle < cycles; cycle += 1) {
        const firstDegree = nextFirstDegreeOf(cycle);
        const leadDegree = (firstDegree + 1) % len;
        const leadSteps = chordScaleSteps(intervals, leadDegree);
        // The lead-in triad, plus its 9th in the raised pad of variant B (a tone of the first chord).
        const allowed = new Set([...leadSteps.map(pcOfStep), pcOfStep(leadDegree + len + 1)]);
        const finalBeatStart = (cycle + 1) * CYCLE - BEAT;
        const finalBeat = score.backgroundEvents.filter(
          (e) => e.timeSec >= finalBeatStart - 1e-6 && e.timeSec < (cycle + 1) * CYCLE - 1e-6,
        );
        expect(finalBeat.length, `cycle ${cycle}`).toBeGreaterThan(0);
        for (const event of finalBeat) {
          expect(allowed.has(pitchClassOf(event.frequencyHz)), `${event.id} ${event.frequencyHz}`).toBe(true);
        }
        // Every lead-in tone is a common tone or one scale step from a tone of the first chord.
        const firstChord = chordScaleSteps(intervals, firstDegree).map((step) => step % len);
        for (const event of finalBeat) {
          const index = scaleIndexOf(scale, pitchClassOf(event.frequencyHz));
          const distance = Math.min(
            ...firstChord.map((target) => {
              const d = Math.abs(index - target) % len;
              return Math.min(d, len - d);
            }),
          );
          expect(distance, `${event.id} ${event.frequencyHz}`).toBeLessThanOrEqual(1);
        }
        // Where the background has a bass or drone, the lowest note is the lead-in root, which then falls by one
        // scale step onto the first chord's root.
        if (score.settings.background !== "harp") {
          const lowest = finalBeat.reduce((low, e) => (e.frequencyHz < low.frequencyHz ? e : low));
          const rootIndex = scaleIndexOf(scale, pitchClassOf(lowest.frequencyHz));
          expect(rootIndex, lowest.id).toBe(leadDegree);
          expect((rootIndex - (firstDegree % len) + len) % len).toBe(1);
        }
      }
    };
    for (const scale of MUSICAL_SCALE_IDS) {
      for (const background of STYLES) {
        const firstA = buildChordPlan(charts.A, scale)[0].degree;
        const firstB = buildChordPlan(charts.B, scale)[0].degree;
        check(single(charts.A, background, "loop", scale), scale, () => firstA);
        check(single(charts.A, background, "long", scale), scale, () => firstA);
        // The duet alternates chart A (even cycles) and chart B (odd cycles).
        const duet = buildDuetScore(charts.A, charts.B, FILTERS, { settings: { background, scale }, form: "loop" });
        check(duet, scale, (cycle) => (cycle % 2 === 0 ? firstB : firstA));
      }
    }
  });
});

describe("chart music backgrounds: forms, cycles and the duet (DEC-004, DEC-005, DEC-006)", () => {
  it("sizes each form and repeats the planet notes for every cycle with unique ids", () => {
    const once = single(charts.A, "none");
    const cases: Array<[string, ScoreForm, number, number]> = [
      ["none", "once", CYCLE, 1],
      ["cosmos", "once", CYCLE, 1],
      ["none", "loop", CYCLE, 1],
      ["harp", "loop", 2 * CYCLE, 2],
      ["none", "long", LONG_VERSION_CYCLES * CYCLE + LONG_VERSION_TAIL_SEC, LONG_VERSION_CYCLES],
      ["tide", "long", LONG_VERSION_CYCLES * CYCLE + LONG_VERSION_TAIL_SEC, LONG_VERSION_CYCLES],
    ];
    for (const [background, form, duration, cycles] of cases) {
      const score = single(charts.A, background, form);
      expect(score.form).toBe(form);
      expect(score.loop).toBe(form === "loop");
      expect(score.durationSec).toBe(duration);
      expect(score.fullCycleDurationSec).toBe(CYCLE);
      expect(score.planets).toEqual(once.planets);
      expect(score.accents).toEqual(once.accents);
      expect(score.events).toHaveLength(once.events.length * cycles);
      expect(new Set(score.events.map((e) => e.id)).size).toBe(score.events.length);
      expect(new Set(score.backgroundEvents.map((e) => e.id)).size).toBe(score.backgroundEvents.length);
      for (let cycle = 0; cycle < cycles; cycle += 1) {
        const inCycle = score.events.filter((e) => e.timeSec >= cycle * CYCLE && e.timeSec < (cycle + 1) * CYCLE);
        expect(inCycle.map((e) => [e.planetId, e.kind, +(e.timeSec - cycle * CYCLE).toFixed(6)])).toEqual(
          once.events.map((e) => [e.planetId, e.kind, e.timeSec]),
        );
        if (cycle > 0) expect(inCycle.every((e) => e.id.endsWith(`@${cycle}`))).toBe(true);
      }
      if (background !== "none") {
        const variants = Array.from({ length: cycles }, (_, cycle) =>
          [...new Set(score.backgroundEvents.filter((e) => Math.floor(e.timeSec / CYCLE) === cycle).map((e) => e.variant))],
        );
        expect(variants).toEqual(Array.from({ length: cycles }, (_, cycle) => [cycle % 2 === 0 ? "A" : "B"]));
      }
    }
    // One cycle with the default options is today's score plus the new fields.
    expect(once.events).toEqual(buildSingleChartScore(charts.A, FILTERS).events);
  });

  it("plays the background under a soloed planet", () => {
    const ensemble = single(charts.A, "cosmos");
    const solo = buildSingleChartScore(charts.A, FILTERS, { settings: { background: "cosmos" }, soloPlanetId: "Venus" });
    expect(solo.events.map((e) => e.planetId)).toEqual(["Venus"]);
    expect(solo.backgroundEvents).toEqual(ensemble.backgroundEvents);
    const soloLoop = buildSingleChartScore(charts.A, FILTERS, { settings: { background: "pulse" }, soloPlanetId: "Venus", form: "loop" });
    expect(soloLoop.events).toHaveLength(2);
    expect(soloLoop.backgroundEvents.length).toBeGreaterThan(0);
  });

  it("follows chart A in variant A and chart B in variant B in the duet; one cycle uses chart A", () => {
    const signature = (events: readonly BackgroundNoteEvent[], from: number, to: number, offset: number) =>
      events
        .filter((e) => e.timeSec >= from - 1e-9 && e.timeSec < to - 1e-9)
        .map((e) => `${e.voice}@${(e.timeSec - offset).toFixed(4)}:${e.frequencyHz}:${e.durationSec}`)
        .sort();
    for (const background of STYLES) {
      const duet = buildDuetScore(charts.A, charts.B, FILTERS, { settings: { background }, form: "loop" });
      const soloA = single(charts.A, background, "loop");
      const soloB = single(charts.B, background, "loop");
      // Before the lead-in beat each duet cycle matches the chart it follows.
      expect(signature(duet.backgroundEvents, 0, CYCLE - BEAT, 0)).toEqual(signature(soloA.backgroundEvents, 0, CYCLE - BEAT, 0));
      expect(signature(duet.backgroundEvents, CYCLE, 2 * CYCLE - BEAT, CYCLE)).toEqual(
        signature(soloB.backgroundEvents, CYCLE, 2 * CYCLE - BEAT, CYCLE),
      );
      const duetOnce = buildDuetScore(charts.A, charts.B, FILTERS, { settings: { background } });
      expect(duetOnce.durationSec).toBe(CYCLE);
      expect(duetOnce.backgroundEvents).toEqual(single(charts.A, background).backgroundEvents);
    }
    const duetLong = buildDuetScore(charts.A, charts.B, FILTERS, { settings: { background: "harp" }, form: "long" });
    expect(duetLong.durationSec).toBe(LONG_VERSION_CYCLES * CYCLE + LONG_VERSION_TAIL_SEC);
    expect(duetLong.events).toHaveLength(buildDuetScore(charts.A, charts.B, FILTERS).events.length * LONG_VERSION_CYCLES);
  });

  it("renders the same score for the same chart and settings, and a different background for another chart", () => {
    for (const background of STYLES) {
      for (const form of ["once", "loop", "long"] as const) {
        expect(single(charts.A, background, form)).toEqual(single(charts.A, background, form));
      }
      const a = single(charts.A, background).backgroundEvents.map((e) => e.frequencyHz);
      const b = single(charts.B, background).backgroundEvents.map((e) => e.frequencyHz);
      expect(a).not.toEqual(b);
    }
  });
});

describe("chart music backgrounds: position within the cycle and wheel highlights (DEC-004)", () => {
  it("maps buffer time to the position within the cycle for each form", () => {
    const once = single(charts.A, "none");
    const loop = single(charts.A, "cosmos", "loop");
    const long = single(charts.A, "cosmos", "long");
    expect(cyclePositionSec(once, 10)).toBe(10);
    expect(cyclePositionSec(once, CYCLE)).toBe(CYCLE);
    expect(cyclePositionSec(once, -3)).toBe(0);
    expect(cyclePositionSec(loop, 10)).toBe(10);
    expect(cyclePositionSec(loop, CYCLE + 6.5)).toBeCloseTo(6.5, 9);
    expect(cyclePositionSec(loop, 2 * CYCLE)).toBe(0);
    expect(cyclePositionSec(long, 3 * CYCLE + 1.25)).toBeCloseTo(1.25, 9);
    // The ring-out tail of the long version stays at the end of the cycle.
    expect(cyclePositionSec(long, LONG_VERSION_CYCLES * CYCLE + 1)).toBe(CYCLE);
  });

  it("turns the beam and lights the same planets in every cycle; the background never lights anything", () => {
    const once = single(charts.A, "none");
    const loop = single(charts.A, "tide", "loop");
    for (const planet of once.planets) {
      const t = planet.onsetSec + 0.05;
      const first = getPlaybackVisualState(once, t);
      const second = getPlaybackVisualState(loop, CYCLE + t);
      expect(second.beamOffsetDeg).toBeCloseTo(first.beamOffsetDeg, 6);
      expect([...second.activePlanetIds].sort()).toEqual([...first.activePlanetIds].sort());
      expect(second.activeNatalAccents.map((a) => a.key)).toEqual(first.activeNatalAccents.map((a) => a.key));
    }
    // A background adds notes but no highlight.
    const withBackground = single(charts.A, "pulse");
    for (let t = 0; t < CYCLE; t += 0.5) {
      const plain = getPlaybackVisualState(once, t);
      const visual = getPlaybackVisualState(withBackground, t);
      expect([...visual.activePlanetIds].sort()).toEqual([...plain.activePlanetIds].sort());
    }
    // The last planet's highlight wraps over the end of a loop buffer.
    const synthetic = makeChart({ angles: { asc: 0, ic: 90, dsc: 180, mc: 270 }, planetLons: { Pluto: 359.5 } });
    const wrapLoop = buildSingleChartScore(synthetic, FILTERS, { settings: { background: "harp" }, form: "loop" });
    const lastPluto = wrapLoop.events.filter((e) => e.planetId === "Pluto").at(-1)!;
    expect(lastPluto.timeSec).toBeGreaterThan(wrapLoop.durationSec - 0.1);
    expect(getPlaybackVisualState(wrapLoop, 0.05).activePlanetIds.has("Pluto")).toBe(true);
  });
});

describe("chart music backgrounds: samples for the sound guide", () => {
  it("builds about 6 seconds of each background alone over two chords", () => {
    for (const scale of MUSICAL_SCALE_IDS) {
      for (const background of STYLES) {
        const sample = buildBackgroundSampleScore(background, scale);
        expect(sample.form).toBe("once");
        expect(sample.loop).toBe(false);
        expect(sample.events).toEqual([]);
        expect(sample.settings.background).toBe(background);
        expect(sample.durationSec).toBeGreaterThan(5.5);
        expect(sample.durationSec).toBeLessThan(7.5);
        expect(sample.backgroundEvents.length).toBeGreaterThan(0);
        expect(sample.backgroundEvents.every((e) => e.timeSec < BACKGROUND_SAMPLE_BARS * BAR)).toBe(true);
        expect(buildBackgroundSampleScore(background, scale)).toEqual(sample);
        if (background !== "harp" && background !== "pulse") {
          const chordStarts = new Set(sample.backgroundEvents.filter((e) => e.voice === "pad").map((e) => e.timeSec));
          expect([...chordStarts].sort((x, y) => x - y)).toEqual([0, BAR]);
        }
      }
    }
    expect(buildBackgroundSampleScore("none").backgroundEvents).toEqual([]);
  });

  it("gives the planet sample the new score fields", () => {
    const sample = buildPlanetSampleScore("Moon", "nocturne");
    expect(sample.form).toBe("once");
    expect(sample.loop).toBe(false);
    expect(sample.backgroundEvents).toEqual([]);
    expect(sample.settings.background).toBe("none");
  });
});
