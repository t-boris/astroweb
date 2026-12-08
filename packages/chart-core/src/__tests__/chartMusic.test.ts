import { describe, expect, it } from "vitest";
import {
  ALL_ASPECT_TYPES,
  DEFAULT_ASPECT_TYPES,
  FULL_CYCLE_DURATION_SEC,
  PLANET_MUSIC_IDS,
  PLANET_TIMBRES,
  SHARED_ASPECT_DEFINITIONS,
  beamSvgAngleAtTime,
  beamSweepOffsetAtTime,
  buildDuetScore,
  buildPlanetSampleScore,
  buildSingleChartScore,
  computeCrossChartAspects,
  detectCrossChartAspect,
  getPlaybackVisualState,
  getSharedAspects,
  planetFrequencyHz,
  sweepAngularDistance,
  sweepOnsetTime,
  wheelRotation,
  type ChartPosition,
  type ChartResult,
  type PlanetMusicId,
  type SharedAspect,
} from "../index";
import { loadFixtures } from "./chartFixtures";

const { charts } = loadFixtures();

/** Build a synthetic chart with exact planet longitudes, custom left-edge rotation (house 1 cusp), and optional aspects. */
function makeSyntheticChart(
  rotationDeg: number,
  planetLons: Partial<Record<PlanetMusicId, number>>,
  sharedAspects: SharedAspect[] = [],
  timeEstimated = false,
): ChartResult {
  const positions: ChartPosition[] = PLANET_MUSIC_IDS.map((id, idx) => {
    const lon = planetLons[id] ?? ((idx * 37) % 360);
    return {
      id,
      kind: "planet",
      lon,
      sign: "Aries",
      degreeInSign: lon % 30,
      house: timeEstimated ? null : 1,
      retrograde: false,
      speed: 1,
    };
  });
  const cusps = timeEstimated
    ? []
    : Array.from({ length: 12 }, (_, i) => (rotationDeg + i * 30) % 360);

  return {
    meta: {
      houseSystem: "whole-sign",
      zodiac: "tropical",
      timeUsed: timeEstimated ? null : "12:00",
      timezoneUsed: "UTC",
    },
    points: positions.map((p) => ({
      body: p.id,
      lon: p.lon,
      sign: p.sign,
      degreeInSign: p.degreeInSign,
      house: p.house,
    })),
    houses: {
      system: "whole-sign",
      cusps,
      asc: timeEstimated ? null : rotationDeg,
      mc: timeEstimated ? null : (rotationDeg + 270) % 360,
    },
    aspects: [],
    context: {
      calcVersion: 2,
      requestedHouseSystem: "whole-sign",
      usedHouseSystem: "whole-sign",
      utc: "2000-01-01T12:00:00.000Z",
      lat: 0,
      lng: 0,
      timezone: "UTC",
      timeEstimated,
      conventions: { node: "mean", lilith: "mean", fortune: "by-horizon" },
      chironAvailable: false,
    },
    positions,
    angles: timeEstimated
      ? null
      : {
          asc: rotationDeg,
          dsc: (rotationDeg + 180) % 360,
          mc: (rotationDeg + 270) % 360,
          ic: (rotationDeg + 90) % 360,
        },
    sharedAspects,
  };
}

describe("chartMusic: timbres and deterministic scheduling (REQ-001)", () => {
  it("gives each of the 10 planets a unique timbreId and distinct sonic signature", () => {
    const timbreIds = PLANET_MUSIC_IDS.map((id) => PLANET_TIMBRES[id].timbreId);
    expect(new Set(timbreIds).size).toBe(PLANET_MUSIC_IDS.length);
    const signatures = PLANET_MUSIC_IDS.map((id) => {
      const t = PLANET_TIMBRES[id];
      return `${t.waveform}:${t.baseOctave}:${t.harmonics.join(",")}:${t.fmRatio}`;
    });
    expect(new Set(signatures).size).toBe(PLANET_MUSIC_IDS.length);
  });

  it("maps planet main onset times from left-edge rotation in counter-clockwise sweep direction", () => {
    const chart = charts.A;
    const rot = wheelRotation(chart);
    const score = buildSingleChartScore(chart, new Set(DEFAULT_ASPECT_TYPES));

    expect(score.rotationDeg).toBe(rot);
    expect(score.durationSec).toBe(FULL_CYCLE_DURATION_SEC);
    expect(score.planets).toHaveLength(10);

    for (const entry of score.planets) {
      const expectedAngle = sweepAngularDistance(entry.lon, rot);
      const expectedTime = sweepOnsetTime(entry.lon, rot, FULL_CYCLE_DURATION_SEC);
      expect(entry.sweepAngleDeg).toBeCloseTo(expectedAngle, 6);
      expect(entry.onsetSec).toBeCloseTo(expectedTime, 6);
      const mainEvent = score.events.find((e) => e.kind === "main" && e.planetId === entry.planetId);
      expect(mainEvent).toBeDefined();
      expect(mainEvent!.timeSec).toBeCloseTo(expectedTime, 6);
      expect(mainEvent!.timbreId).toBe(PLANET_TIMBRES[entry.planetId].timbreId);
    }

    // Beam starts at left edge (SVG angle 180) at t=0 and sweeps counter-clockwise
    expect(beamSvgAngleAtTime(0, FULL_CYCLE_DURATION_SEC)).toBe(180);
    expect(beamSvgAngleAtTime(FULL_CYCLE_DURATION_SEC / 4, FULL_CYCLE_DURATION_SEC)).toBe(270);
    expect(beamSweepOffsetAtTime(0, FULL_CYCLE_DURATION_SEC)).toBe(0);
    expect(beamSweepOffsetAtTime(FULL_CYCLE_DURATION_SEC / 2, FULL_CYCLE_DURATION_SEC)).toBe(180);
  });

  it("replays the exact same musical sequence for the same chart and musical settings", () => {
    const filters = new Set(DEFAULT_ASPECT_TYPES);
    const first = buildSingleChartScore(charts.A, filters, { settings: { scale: "lydian", cycleDurationSec: 24 } });
    const second = buildSingleChartScore(charts.A, filters, { settings: { scale: "lydian", cycleDurationSec: 24 } });
    expect(second).toEqual(first);
    expect(planetFrequencyHz("Sun", 9.16, "lydian")).toBe(planetFrequencyHz("Sun", 9.16, "lydian"));
  });

  it("sounds both timbres together at the later main onset for an enabled aspect (DEC-001)", () => {
    const trine: SharedAspect = {
      a: "Sun",
      b: "Moon",
      type: "trine",
      major: true,
      orb: 0,
      signedOrb: 0,
      maxOrb: 10,
      exactness: 1,
      applying: false,
    };
    const chart = makeSyntheticChart(0, { Sun: 30, Moon: 150 }, [trine]);
    const score = buildSingleChartScore(chart, new Set(["trine"]));

    const sunMain = score.events.find((e) => e.kind === "main" && e.planetId === "Sun")!;
    const moonMain = score.events.find((e) => e.kind === "main" && e.planetId === "Moon")!;
    expect(sunMain.timeSec).toBeCloseTo(2, 5); // 30° / 360° * 24s = 2s
    expect(moonMain.timeSec).toBeCloseTo(10, 5); // 150° / 360° * 24s = 10s

    const accentEvents = score.events.filter((e) => e.kind === "aspect-accent");
    expect(accentEvents).toHaveLength(1);
    expect(accentEvents[0].timeSec).toBeCloseTo(moonMain.timeSec, 6);
    // Earlier planet's timbre sounds briefly together with the later planet's main onset
    expect(accentEvents[0].planetId).toBe("Sun");
    expect(accentEvents[0].timbreId).toBe(PLANET_TIMBRES.Sun.timbreId);
    expect(accentEvents[0].partnerPlanetId).toBe("Moon");
    expect(accentEvents[0].aspectType).toBe("trine");
  });

  it("uses the shared main onset without an extra trigger when an aspect pair enters simultaneously (DEC-001)", () => {
    const conj: SharedAspect = {
      a: "Sun",
      b: "Mercury",
      type: "conjunction",
      major: true,
      orb: 0,
      signedOrb: 0,
      maxOrb: 10,
      exactness: 1,
      applying: false,
    };
    const chart = makeSyntheticChart(0, { Sun: 90, Mercury: 90 }, [conj]);
    const score = buildSingleChartScore(chart, new Set(["conjunction"]));

    expect(score.accents).toHaveLength(1);
    expect(score.accents[0].coincident).toBe(true);
    expect(score.accents[0].extraTrigger).toBe(false);
    expect(score.accents[0].accentTimeSec).toBeCloseTo(6, 5); // 90° / 360° * 24s = 6s
    // Both timbres sound at t=6 via their main onsets, with zero extra accent trigger
    expect(score.events.filter((e) => e.kind === "aspect-accent")).toHaveLength(0);
    const simultaneousMains = score.events.filter((e) => e.kind === "main" && Math.abs(e.timeSec - 6) < 1e-5);
    expect(simultaneousMains.map((e) => e.planetId).sort()).toEqual(["Mercury", "Sun"]);
  });

  it("disabling an aspect removes its accent and re-enabling restores it while preserving all main onset times (DEC-007)", () => {
    const chart = charts.A;
    // Find a planet-to-planet aspect type present in chart A
    const planetAspect = getSharedAspects(chart).find(
      (a) =>
        a.major &&
        (PLANET_MUSIC_IDS as readonly string[]).includes(a.a) &&
        (PLANET_MUSIC_IDS as readonly string[]).includes(a.b),
    )!;
    expect(planetAspect).toBeDefined();

    const enabled = buildSingleChartScore(chart, new Set(DEFAULT_ASPECT_TYPES));
    const withoutType = new Set(DEFAULT_ASPECT_TYPES.filter((t) => t !== planetAspect.type));
    const disabled = buildSingleChartScore(chart, withoutType);
    const reenabled = buildSingleChartScore(chart, new Set(DEFAULT_ASPECT_TYPES));

    expect(enabled.accents.some((a) => a.aspectType === planetAspect.type)).toBe(true);
    expect(disabled.accents.some((a) => a.aspectType === planetAspect.type)).toBe(false);
    expect(disabled.events.some((e) => e.aspectType === planetAspect.type)).toBe(false);
    expect(reenabled).toEqual(enabled);

    // Every planet's main onset time is strictly identical whether enabled or disabled
    const mainTimes = (s: typeof enabled) =>
      s.events.filter((e) => e.kind === "main").map((e) => [e.planetId, e.timeSec]);
    expect(mainTimes(disabled)).toEqual(mainTimes(enabled));
  });

  it("isolates only the selected planet voice in solo mode and restores full ensemble on return (REQ-001 AC #7)", () => {
    const filters = new Set(ALL_ASPECT_TYPES);
    const ensemble = buildSingleChartScore(charts.A, filters);
    const soloMoon = buildSingleChartScore(charts.A, filters, { soloPlanetId: "Moon" });
    const returned = buildSingleChartScore(charts.A, filters, { soloPlanetId: null });

    expect(soloMoon.soloPlanetId).toBe("Moon");
    expect(soloMoon.events).toHaveLength(1);
    expect(soloMoon.events[0].kind).toBe("main");
    expect(soloMoon.events[0].planetId).toBe("Moon");
    expect(soloMoon.events[0].timbreId).toBe(PLANET_TIMBRES.Moon.timbreId);
    expect(soloMoon.accents).toHaveLength(0);
    expect(returned).toEqual(ensemble);
  });
});

describe("chartMusic: duet synchronization across rotated rings (REQ-002, DEC-004)", () => {
  it("aligns differently rotated rings by directional distance from each left edge, not raw zodiac longitude", () => {
    // Chart A: left edge at 0° Aries. Sun at 90° (distance 90°), Mars at 120° (distance 120°).
    // Chart B: left edge at 30° Taurus. Moon at 120° (distance 90° -> SAME distance as A's Sun despite different zodiac lon!),
    //          Venus at 90° (distance 60° -> DIFFERENT distance from A's Sun despite SAME zodiac lon 90°!).
    const chartA = makeSyntheticChart(0, { Sun: 90, Mars: 120 });
    const chartB = makeSyntheticChart(30, { Moon: 120, Venus: 90 });

    const duet = buildDuetScore(chartA, chartB, new Set(DEFAULT_ASPECT_TYPES));

    expect(duet.rotationADeg).toBe(0);
    expect(duet.rotationBDeg).toBe(30);

    const aSun = duet.planets.find((p) => p.chartSlot === "A" && p.planetId === "Sun")!;
    const bMoon = duet.planets.find((p) => p.chartSlot === "B" && p.planetId === "Moon")!;
    const bVenus = duet.planets.find((p) => p.chartSlot === "B" && p.planetId === "Venus")!;

    // Equal directional distance from left edge (90° each), different zodiac longitudes (90° vs 120°) -> simultaneous!
    expect(aSun.lon).not.toBe(bMoon.lon);
    expect(aSun.sweepAngleDeg).toBeCloseTo(90, 6);
    expect(bMoon.sweepAngleDeg).toBeCloseTo(90, 6);
    expect(aSun.onsetSec).toBeCloseTo(bMoon.onsetSec, 6);

    // Same zodiac longitude (90° each), different directional distances (90° vs 60°) -> different entry times!
    expect(aSun.lon).toBe(bVenus.lon);
    expect(aSun.sweepAngleDeg).toBeCloseTo(90, 6);
    expect(bVenus.sweepAngleDeg).toBeCloseTo(60, 6);
    expect(aSun.onsetSec).not.toBeCloseTo(bVenus.onsetSec, 2);
  });

  it("handles unknown birth time rings (left edge at 0° Aries) alongside rotated known-time rings", () => {
    const duet = buildDuetScore(charts.A, charts.unknownTime, new Set(DEFAULT_ASPECT_TYPES));
    expect(duet.rotationADeg).toBe(wheelRotation(charts.A));
    expect(duet.rotationBDeg).toBe(0);
    expect(duet.planets).toHaveLength(20);
  });
});

describe("chartMusic: cross-chart aspects, filter control, and the whole duet cycle (REQ-002, DEC-008, DEC-009)", () => {
  it("detects cross-chart pairs from zodiac longitudes using the natal wheel aspect definitions and luminary orbs", () => {
    // Non-luminary sextile has orb 4°; luminary sextile has luminaryOrb 6°
    const sextileDef = SHARED_ASPECT_DEFINITIONS.find((d) => d.type === "sextile")!;
    expect(sextileDef.orb).toBe(4);
    expect(sextileDef.luminaryOrb).toBe(6);

    // 5° off exact sextile (65° separation): qualifies with Sun (luminaryOrb 6°), rejected between Mars & Venus (orb 4°)
    expect(detectCrossChartAspect(0, "Sun", 65, "Venus")?.type).toBe("sextile");
    expect(detectCrossChartAspect(0, "Mars", 65, "Venus")).toBeNull();
    // 3.5° off exact sextile qualifies for Mars & Venus
    expect(detectCrossChartAspect(0, "Mars", 63.5, "Venus")?.type).toBe("sextile");
    // Minor aspect (quincunx = 150°, orb 2.5°)
    expect(detectCrossChartAspect(10, "Jupiter", 162, "Saturn")?.type).toBe("quincunx");
    // Wrap-around across 0° Aries (355° to 3° = 8° conjunction for luminary)
    expect(detectCrossChartAspect(355, "Moon", 3, "Mars")?.type).toBe("conjunction");

    const cross = computeCrossChartAspects(charts.A, charts.B);
    expect(cross.length).toBeGreaterThan(0);
    // Every cross-chart aspect pairs one planet from A and one planet from B
    for (const aspect of cross) {
      expect(PLANET_MUSIC_IDS).toContain(aspect.a);
      expect(PLANET_MUSIC_IDS).toContain(aspect.b);
      expect(aspect.orb).toBeLessThanOrEqual(aspect.maxOrb);
    }
  });

  it("retains natal accents from both charts and adds cross-chart accents at later entry on shared timeline", () => {
    const natalA: SharedAspect = {
      a: "Sun",
      b: "Venus",
      type: "sextile",
      major: true,
      orb: 0,
      signedOrb: 0,
      maxOrb: 6,
      exactness: 1,
      applying: false,
    };
    const natalB: SharedAspect = {
      a: "Mars",
      b: "Jupiter",
      type: "square",
      major: true,
      orb: 0,
      signedOrb: 0,
      maxOrb: 7,
      exactness: 1,
      applying: false,
    };
    // Cross-chart trine: Chart A Sun (lon 20°, rot 0° -> dist 20°, t=1.333s) and Chart B Moon (lon 140°, rot 0° -> dist 140°, t=9.333s)
    // Put other planets well away so we inspect exact pairs cleanly
    const chartA = makeSyntheticChart(
      0,
      {
        Sun: 20,
        Venus: 80,
        Moon: 200,
        Mercury: 215,
        Mars: 230,
        Jupiter: 245,
        Saturn: 260,
        Uranus: 275,
        Neptune: 290,
        Pluto: 305,
      },
      [natalA],
    );
    const chartB = makeSyntheticChart(
      0,
      {
        Moon: 140,
        Mars: 50,
        Jupiter: 140,
        Sun: 320,
        Mercury: 335,
        Venus: 350,
        Saturn: 10,
        Uranus: 170,
        Neptune: 185,
        Pluto: 195,
      },
      [natalB],
    );

    const duet = buildDuetScore(chartA, chartB, new Set(["sextile", "square", "trine"]));

    expect(duet.accents.some((a) => a.scope === "natal-A" && a.aPlanet === "Sun" && a.bPlanet === "Venus")).toBe(true);
    expect(duet.accents.some((a) => a.scope === "natal-B" && a.aPlanet === "Mars" && a.bPlanet === "Jupiter")).toBe(true);

    const crossTrine = duet.accents.find(
      (a) => a.scope === "cross-chart" && a.aPlanet === "Sun" && a.bPlanet === "Moon" && a.aspectType === "trine",
    );
    expect(crossTrine).toBeDefined();
    expect(crossTrine!.coincident).toBe(false);
    expect(crossTrine!.extraTrigger).toBe(true);
    const laterTime = sweepOnsetTime(140, 0, FULL_CYCLE_DURATION_SEC);
    expect(crossTrine!.accentTimeSec).toBeCloseTo(laterTime, 6);

    // The scheduled cross-chart accent event fires at laterTime in earlier planet's timbre (Sun)
    const crossEvent = duet.events.find(
      (e) =>
        e.kind === "aspect-accent" &&
        e.scope === "cross-chart" &&
        e.planetId === "Sun" &&
        e.partnerPlanetId === "Moon",
    );
    expect(crossEvent).toBeDefined();
    expect(crossEvent!.timeSec).toBeCloseTo(laterTime, 6);
    expect(crossEvent!.timbreId).toBe(PLANET_TIMBRES.Sun.timbreId);
  });

  it("handles simultaneous cross-chart pair entry without an extra trigger (REQ-002 AC #14)", () => {
    // Chart A rot=0, Sun at 60° (dist 60° -> t=4s).
    // Chart B rot=120, Moon at 180° (dist 60° -> t=4s!). Zodiac separation |180 - 60| = 120° = exact TRINE!
    const chartA = makeSyntheticChart(0, { Sun: 60 });
    const chartB = makeSyntheticChart(120, { Moon: 180 });
    const duet = buildDuetScore(chartA, chartB, new Set(["trine"]));

    const crossTrine = duet.accents.find(
      (a) => a.scope === "cross-chart" && a.aPlanet === "Sun" && a.bPlanet === "Moon" && a.aspectType === "trine",
    )!;
    expect(crossTrine).toBeDefined();
    expect(crossTrine.coincident).toBe(true);
    expect(crossTrine.extraTrigger).toBe(false);
    expect(crossTrine.accentTimeSec).toBeCloseTo(4, 6);

    // No extra accent event was added for this simultaneous cross-chart pair
    const extraForPair = duet.events.filter(
      (e) =>
        e.kind === "aspect-accent" &&
        e.scope === "cross-chart" &&
        ((e.planetId === "Sun" && e.partnerPlanetId === "Moon") ||
          (e.planetId === "Moon" && e.partnerPlanetId === "Sun")),
    );
    expect(extraForPair).toHaveLength(0);
  });

  it("suppresses and restores both natal and cross-chart accents via the shared filter without moving main entries (REQ-002 AC #10-#12)", () => {
    const full = buildDuetScore(charts.A, charts.B, new Set(ALL_ASPECT_TYPES));
    // Pick an aspect type that appears in BOTH natal and cross-chart accents
    const aspectType = ALL_ASPECT_TYPES.find(
      (type) =>
        full.accents.some((a) => (a.scope === "natal-A" || a.scope === "natal-B") && a.aspectType === type) &&
        full.accents.some((a) => a.scope === "cross-chart" && a.aspectType === type),
    )!;
    expect(aspectType).toBeDefined();

    const filtered = buildDuetScore(
      charts.A,
      charts.B,
      new Set(ALL_ASPECT_TYPES.filter((t) => t !== aspectType)),
    );
    const restored = buildDuetScore(charts.A, charts.B, new Set(ALL_ASPECT_TYPES));

    expect(filtered.accents.some((a) => a.aspectType === aspectType)).toBe(false);
    expect(filtered.events.some((e) => e.aspectType === aspectType)).toBe(false);
    expect(restored).toEqual(full);

    // Main entry times are strictly invariant
    const mainEntries = (s: typeof full) =>
      s.events.filter((e) => e.kind === "main").map((e) => [e.chartSlot, e.planetId, e.timeSec]);
    expect(mainEntries(filtered)).toEqual(mainEntries(full));
  });

  it("spans the whole cycle from 0:00 and keeps every eligible accent of the cycle, past the former 15-second limit (DEC-009)", () => {
    const fullDuet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));

    // The duet score that playback and the shared audio render covers the whole 24-second cycle.
    expect(fullDuet.durationSec).toBe(FULL_CYCLE_DURATION_SEC);
    expect(fullDuet.fullCycleDurationSec).toBe(FULL_CYCLE_DURATION_SEC);
    expect(fullDuet.settings.cycleDurationSec).toBe(FULL_CYCLE_DURATION_SEC);

    // Every event and accent lies inside [0, cycle) and nothing is dropped after 15 s.
    expect(fullDuet.events.every((e) => e.timeSec >= 0 && e.timeSec < FULL_CYCLE_DURATION_SEC)).toBe(true);
    expect(
      fullDuet.accents.every((a) => a.accentTimeSec >= 0 && a.accentTimeSec < FULL_CYCLE_DURATION_SEC),
    ).toBe(true);
    expect(fullDuet.events.some((e) => e.kind === "main" && e.timeSec >= 15)).toBe(true);
    const lateAccents = fullDuet.accents.filter((a) => a.accentTimeSec >= 15);
    expect(lateAccents.some((a) => a.scope === "cross-chart")).toBe(true);
    expect(lateAccents.some((a) => a.scope === "natal-A" || a.scope === "natal-B")).toBe(true);

    // Each accent with an extra trigger has exactly one accent event at its accent timestamp, across the whole cycle.
    for (const accent of fullDuet.accents.filter((a) => a.extraTrigger)) {
      const events = fullDuet.events.filter((e) => e.id === `accent:${accent.key}`);
      expect(events.map((e) => e.timeSec), accent.key).toEqual([accent.accentTimeSec]);
    }

    // A longer configured cycle is covered whole as well.
    const longDuet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES), {
      settings: { cycleDurationSec: 30 },
    });
    expect(longDuet.durationSec).toBe(30);
    expect(longDuet.fullCycleDurationSec).toBe(30);
  });

  it("falls back to the default cycle when the configured cycle is shorter than 15 seconds", () => {
    const shortDuet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES), {
      settings: { cycleDurationSec: 10 },
    });
    expect(shortDuet.durationSec).toBe(FULL_CYCLE_DURATION_SEC);
    expect(shortDuet.settings.cycleDurationSec).toBe(FULL_CYCLE_DURATION_SEC);
  });

  it("computes synchronized playback visual highlights for both rings", () => {
    const duet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    const firstCross = duet.accents.find((a) => a.scope === "cross-chart")!;
    expect(firstCross).toBeDefined();

    const visualA = getPlaybackVisualState(duet, firstCross.accentTimeSec + 0.05, "A");
    const visualB = getPlaybackVisualState(duet, firstCross.accentTimeSec + 0.05, "B");
    // Both beams share the exact same angular offset from their respective left edges
    expect(visualA.beamOffsetDeg).toBeCloseTo(visualB.beamOffsetDeg, 6);
    expect(visualA.activePlanetIds.has(firstCross.aPlanet)).toBe(true);
    expect(visualB.activePlanetIds.has(firstCross.bPlanet)).toBe(true);
    expect(visualA.activeCrossChartAccents.some((a) => a.key === firstCross.key)).toBe(true);
  });

  it("builds a short deterministic single-planet sample score for every planet timbre", () => {
    for (const planetId of PLANET_MUSIC_IDS) {
      const sample = buildPlanetSampleScore(planetId, "lydian");
      expect(sample.events).toHaveLength(1);
      expect(sample.events[0].planetId).toBe(planetId);
      expect(sample.events[0].timbreId).toBe(PLANET_TIMBRES[planetId].timbreId);
      expect(sample.durationSec).toBeGreaterThan(0.5);
      expect(sample.durationSec).toBeLessThan(2);
      expect(buildPlanetSampleScore(planetId, "lydian")).toEqual(sample);
    }
  });
});
