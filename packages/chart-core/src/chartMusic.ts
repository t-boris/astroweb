/**
 * Pure musical scheduling engine for Play Your Natal Chart (REQ-001, REQ-002, DEC-001..DEC-008).
 *
 * Maps natal charts, sweep geometry, planet timbres, natal aspects, and cross-chart duet aspects
 * into deterministic musical scores. Zero runtime/browser dependencies so it runs identically in
 * web, Cloud Functions, and Node tests.
 */
import type { ChartPosition, ChartResult, SharedAspect, SharedAspectType } from "./types";
import { SHARED_ASPECT_DEFINITIONS } from "./constants";
import { normalizeDegrees, signedAngleDelta } from "./chartMath";
import { filterAspects } from "./aspectFilters";
import { getPositions, getSharedAspects, wheelRotation } from "./positions";

/** Default duration of one complete 360-degree sweep around a chart wheel, in seconds (15 deg/s = 2 s per sign). */
export const FULL_CYCLE_DURATION_SEC = 24;

/** Fixed opening excerpt duration for duet preview and standalone audio sharing (DEC-002, DEC-005). */
export const DUET_EXCERPT_DURATION_SEC = 15;

/** Tolerance (in seconds) within which two planetary main onsets count as simultaneous. */
export const SIMULTANEOUS_EPSILON_SEC = 1e-4;

/** The 10 planets that carry musical voices on the chart wheel. */
export const PLANET_MUSIC_IDS = [
  "Sun",
  "Moon",
  "Mercury",
  "Venus",
  "Mars",
  "Jupiter",
  "Saturn",
  "Uranus",
  "Neptune",
  "Pluto",
] as const;

export type PlanetMusicId = (typeof PLANET_MUSIC_IDS)[number];

const PLANET_MUSIC_ID_SET: ReadonlySet<string> = new Set(PLANET_MUSIC_IDS);
const LUMINARY_IDS: ReadonlySet<string> = new Set(["Sun", "Moon"]);

export function isPlanetMusicId(id: string): id is PlanetMusicId {
  return PLANET_MUSIC_ID_SET.has(id);
}

export type MusicalScaleId = "lydian" | "pentatonic" | "nocturne";

export const MUSICAL_SCALE_IDS: readonly MusicalScaleId[] = ["lydian", "pentatonic", "nocturne"] as const;

/** Semitone offsets from C within an octave for each deterministic cosmic scale. */
const SCALE_INTERVALS: Record<MusicalScaleId, readonly number[]> = {
  // Celestial D Lydian (D, E, F#, G#, A, B, C#)
  lydian: [2, 4, 6, 8, 9, 11, 13],
  // Warm C Major Pentatonic (C, D, E, G, A)
  pentatonic: [0, 2, 4, 7, 9],
  // Deep A Dorian (A, B, C, D, E, F#, G)
  nocturne: [9, 11, 12, 14, 16, 18, 19],
};

export type SynthesisWaveform = "sine" | "triangle" | "sawtooth" | "square" | "bell" | "organ" | "pluck";

export interface PlanetTimbreSpec {
  readonly id: PlanetMusicId;
  readonly timbreId: string;
  readonly waveform: SynthesisWaveform;
  /** Partial amplitude ratios [fundamental, 2nd, 3rd, 4th, 5th] defining distinct harmonic color. */
  readonly harmonics: readonly number[];
  /** Base MIDI octave (e.g. 2 = bass, 4 = middle, 5 = high). */
  readonly baseOctave: number;
  /** Typical duration of a main planetary onset in seconds. */
  readonly mainDurationSec: number;
  /** Brief duration when sounded as an aspect accent in seconds. */
  readonly accentDurationSec: number;
  readonly attackSec: number;
  readonly decaySec: number;
  readonly sustainLevel: number;
  readonly releaseSec: number;
  /** Gentle brightness / low-pass shaping (Hz). */
  readonly brightnessHz: number;
  /** Optional FM harmonic modulation ratio & depth (0 = none). */
  readonly fmRatio: number;
  readonly fmDepth: number;
  /** Subtle vibrato rate (Hz) and depth (cents). */
  readonly vibratoHz: number;
  readonly vibratoCents: number;
  readonly baseGain: number;
  readonly color: string;
}

/**
 * Distinct timbre definitions for each of the 10 planets (REQ-001 AC #1).
 * Every planet has a unique timbreId, harmonic profile, envelope, and octave register.
 */
export const PLANET_TIMBRES: Record<PlanetMusicId, PlanetTimbreSpec> = {
  Sun: {
    id: "Sun",
    timbreId: "sun-golden-horn",
    waveform: "sawtooth",
    harmonics: [1.0, 0.58, 0.34, 0.18, 0.08],
    baseOctave: 3,
    mainDurationSec: 1.85,
    accentDurationSec: 0.44,
    attackSec: 0.06,
    decaySec: 0.28,
    sustainLevel: 0.62,
    releaseSec: 0.55,
    brightnessHz: 2100,
    fmRatio: 0,
    fmDepth: 0,
    vibratoHz: 4.5,
    vibratoCents: 6,
    baseGain: 0.24,
    color: "#f5c542",
  },
  Moon: {
    id: "Moon",
    timbreId: "moon-silver-celesta",
    waveform: "bell",
    harmonics: [1.0, 0.22, 0.08, 0.28, 0.04],
    baseOctave: 4,
    mainDurationSec: 1.95,
    accentDurationSec: 0.46,
    attackSec: 0.012,
    decaySec: 0.48,
    sustainLevel: 0.28,
    releaseSec: 0.72,
    brightnessHz: 4200,
    fmRatio: 2.756,
    fmDepth: 0.42,
    vibratoHz: 0,
    vibratoCents: 0,
    baseGain: 0.22,
    color: "#dbeafe",
  },
  Mercury: {
    id: "Mercury",
    timbreId: "mercury-plucked-harp",
    waveform: "pluck",
    harmonics: [1.0, 0.48, 0.26, 0.12, 0.05],
    baseOctave: 4,
    mainDurationSec: 1.15,
    accentDurationSec: 0.36,
    attackSec: 0.005,
    decaySec: 0.24,
    sustainLevel: 0.18,
    releaseSec: 0.42,
    brightnessHz: 3400,
    fmRatio: 0,
    fmDepth: 0,
    vibratoHz: 0,
    vibratoCents: 0,
    baseGain: 0.22,
    color: "#7dd3fc",
  },
  Venus: {
    id: "Venus",
    timbreId: "venus-velvet-rhodes",
    waveform: "sine",
    harmonics: [1.0, 0.16, 0.24, 0.05, 0.03],
    baseOctave: 4,
    mainDurationSec: 1.9,
    accentDurationSec: 0.45,
    attackSec: 0.035,
    decaySec: 0.35,
    sustainLevel: 0.52,
    releaseSec: 0.65,
    brightnessHz: 2600,
    fmRatio: 1.0,
    fmDepth: 0.12,
    vibratoHz: 5.2,
    vibratoCents: 9,
    baseGain: 0.23,
    color: "#f9a8d4",
  },
  Mars: {
    id: "Mars",
    timbreId: "mars-percussive-marimba",
    waveform: "square",
    harmonics: [1.0, 0.12, 0.42, 0.08, 0.18],
    baseOctave: 3,
    mainDurationSec: 1.1,
    accentDurationSec: 0.34,
    attackSec: 0.006,
    decaySec: 0.18,
    sustainLevel: 0.24,
    releaseSec: 0.32,
    brightnessHz: 1850,
    fmRatio: 0,
    fmDepth: 0,
    vibratoHz: 0,
    vibratoCents: 0,
    baseGain: 0.23,
    color: "#fb7185",
  },
  Jupiter: {
    id: "Jupiter",
    timbreId: "jupiter-noble-organ",
    waveform: "organ",
    harmonics: [1.0, 0.65, 0.25, 0.32, 0.12],
    baseOctave: 3,
    mainDurationSec: 2.1,
    accentDurationSec: 0.48,
    attackSec: 0.08,
    decaySec: 0.3,
    sustainLevel: 0.7,
    releaseSec: 0.62,
    brightnessHz: 1950,
    fmRatio: 0,
    fmDepth: 0,
    vibratoHz: 3.6,
    vibratoCents: 4,
    baseGain: 0.22,
    color: "#c084fc",
  },
  Saturn: {
    id: "Saturn",
    timbreId: "saturn-warm-cello",
    waveform: "triangle",
    harmonics: [1.0, 0.52, 0.38, 0.22, 0.14],
    baseOctave: 2,
    mainDurationSec: 2.2,
    accentDurationSec: 0.5,
    attackSec: 0.11,
    decaySec: 0.35,
    sustainLevel: 0.68,
    releaseSec: 0.65,
    brightnessHz: 1250,
    fmRatio: 0,
    fmDepth: 0,
    vibratoHz: 4.8,
    vibratoCents: 8,
    baseGain: 0.26,
    color: "#d4a373",
  },
  Uranus: {
    id: "Uranus",
    timbreId: "uranus-crystal-chime",
    waveform: "bell",
    harmonics: [1.0, 0.15, 0.36, 0.14, 0.22],
    baseOctave: 5,
    mainDurationSec: 1.65,
    accentDurationSec: 0.4,
    attackSec: 0.008,
    decaySec: 0.38,
    sustainLevel: 0.2,
    releaseSec: 0.6,
    brightnessHz: 5200,
    fmRatio: 3.5,
    fmDepth: 0.65,
    vibratoHz: 0,
    vibratoCents: 0,
    baseGain: 0.18,
    color: "#22d3ee",
  },
  Neptune: {
    id: "Neptune",
    timbreId: "neptune-glass-pad",
    waveform: "sine",
    harmonics: [1.0, 0.28, 0.06, 0.12, 0.02],
    baseOctave: 4,
    mainDurationSec: 2.35,
    accentDurationSec: 0.52,
    attackSec: 0.16,
    decaySec: 0.4,
    sustainLevel: 0.6,
    releaseSec: 0.85,
    brightnessHz: 2900,
    fmRatio: 2.0,
    fmDepth: 0.18,
    vibratoHz: 3.2,
    vibratoCents: 12,
    baseGain: 0.2,
    color: "#818cf8",
  },
  Pluto: {
    id: "Pluto",
    timbreId: "pluto-deep-gong",
    waveform: "sawtooth",
    harmonics: [1.0, 0.35, 0.48, 0.15, 0.26],
    baseOctave: 2,
    mainDurationSec: 2.4,
    accentDurationSec: 0.52,
    attackSec: 0.045,
    decaySec: 0.55,
    sustainLevel: 0.42,
    releaseSec: 0.8,
    brightnessHz: 920,
    fmRatio: 1.5,
    fmDepth: 0.32,
    vibratoHz: 2.2,
    vibratoCents: 5,
    baseGain: 0.25,
    color: "#a78bfa",
  },
};

export interface ChartMusicSettings {
  readonly cycleDurationSec: number;
  readonly scale: MusicalScaleId;
}

export const DEFAULT_MUSIC_SETTINGS: ChartMusicSettings = {
  cycleDurationSec: FULL_CYCLE_DURATION_SEC,
  scale: "lydian",
};

export type ChartSlot = "A" | "B";
export type AccentScope = "natal" | "natal-A" | "natal-B" | "cross-chart";

export interface PlanetMusicEntry {
  readonly chartSlot: ChartSlot;
  readonly planetId: PlanetMusicId;
  readonly timbreId: string;
  readonly lon: number;
  /** Angular distance from the chart ring's left edge in the counter-clockwise sweep direction, in [0, 360). */
  readonly sweepAngleDeg: number;
  /** Scheduled main onset time in seconds from start of sweep. */
  readonly onsetSec: number;
  readonly frequencyHz: number;
  readonly pan: number;
}

export interface ScheduledNoteEvent {
  readonly id: string;
  readonly kind: "main" | "aspect-accent";
  readonly chartSlot: ChartSlot;
  readonly planetId: PlanetMusicId;
  readonly timbreId: string;
  readonly timeSec: number;
  readonly durationSec: number;
  readonly frequencyHz: number;
  readonly velocity: number;
  readonly pan: number;
  /** Present when kind === "aspect-accent". */
  readonly aspectType?: SharedAspectType;
  readonly scope?: AccentScope;
  readonly partnerChartSlot?: ChartSlot;
  readonly partnerPlanetId?: PlanetMusicId;
}

export interface ScheduledAspectAccent {
  readonly key: string;
  readonly scope: AccentScope;
  readonly aspectType: SharedAspectType;
  readonly major: boolean;
  readonly exactness: number;
  readonly orb: number;
  readonly aChart: ChartSlot;
  readonly aPlanet: PlanetMusicId;
  readonly bChart: ChartSlot;
  readonly bPlanet: PlanetMusicId;
  /** Timestamp when both timbres sound together (later main onset, or shared onset if coincident). */
  readonly accentTimeSec: number;
  /** True when both planets enter at the same timestamp so their shared main entry serves as the accent. */
  readonly coincident: boolean;
  /** True when an explicit accent voice trigger is scheduled at accentTimeSec (false when coincident). */
  readonly extraTrigger: boolean;
}

export interface CrossChartAspect {
  readonly a: PlanetMusicId;
  readonly b: PlanetMusicId;
  readonly type: SharedAspectType;
  readonly major: boolean;
  readonly orb: number;
  readonly signedOrb: number;
  readonly maxOrb: number;
  readonly exactness: number;
}

export interface BaseMusicalScore {
  readonly settings: ChartMusicSettings;
  readonly durationSec: number;
  readonly fullCycleDurationSec: number;
  readonly planets: readonly PlanetMusicEntry[];
  readonly events: readonly ScheduledNoteEvent[];
  readonly accents: readonly ScheduledAspectAccent[];
}

export interface SingleChartMusicalScore extends BaseMusicalScore {
  readonly mode: "single";
  readonly rotationDeg: number;
  readonly soloPlanetId: PlanetMusicId | null;
}

export interface DuetMusicalScore extends BaseMusicalScore {
  readonly mode: "duet";
  readonly rotationADeg: number;
  readonly rotationBDeg: number;
  readonly crossChartAspects: readonly CrossChartAspect[];
}

export interface SingleChartScoreOptions {
  readonly settings?: Partial<ChartMusicSettings>;
  readonly soloPlanetId?: PlanetMusicId | null;
}

export interface DuetScoreOptions {
  readonly settings?: Partial<ChartMusicSettings>;
}

/**
 * Angular distance from a ring's left-edge starting longitude (`startLon`) to a planet's longitude (`lon`),
 * measured in the counter-clockwise zodiac sweep direction, in [0, 360).
 */
export function sweepAngularDistance(lon: number, startLon: number): number {
  return normalizeDegrees(lon - startLon);
}

/**
 * Scheduled onset time (seconds) for a planet at `lon` on a ring whose left edge is `startLon`.
 * Because the beam starts at the left edge at t = 0 and sweeps at `360 / cycleDurationSec` deg/s,
 * equal directional distances from the left edge always produce equal onset times (DEC-004).
 */
export function sweepOnsetTime(lon: number, startLon: number, cycleDurationSec = FULL_CYCLE_DURATION_SEC): number {
  const dist = sweepAngularDistance(lon, startLon);
  return roundTime((dist / 360) * cycleDurationSec);
}

/** SVG polar angle (degrees, 180 = 9 o'clock left edge, increasing counter-clockwise) of the beam at `timeSec`. */
export function beamSvgAngleAtTime(timeSec: number, cycleDurationSec = FULL_CYCLE_DURATION_SEC): number {
  if (cycleDurationSec <= 0) return 180;
  const clamped = Math.max(0, timeSec);
  const progress = (clamped % cycleDurationSec) / cycleDurationSec;
  return 180 + progress * 360;
}

/** Sweep progress in degrees [0, 360) from the left edge at `timeSec`. */
export function beamSweepOffsetAtTime(timeSec: number, cycleDurationSec = FULL_CYCLE_DURATION_SEC): number {
  if (cycleDurationSec <= 0) return 0;
  const clamped = Math.max(0, timeSec);
  if (clamped >= cycleDurationSec) return 360;
  return (clamped / cycleDurationSec) * 360;
}

/** Deterministic musical pitch (Hz) for a planet from its zodiac longitude and scale setting. */
export function planetFrequencyHz(
  planetId: PlanetMusicId,
  lon: number,
  scale: MusicalScaleId = DEFAULT_MUSIC_SETTINGS.scale,
): number {
  const timbre = PLANET_TIMBRES[planetId];
  const intervals = SCALE_INTERVALS[scale];
  const normalized = normalizeDegrees(lon);
  // Map 0..360° deterministically across 2 octaves of the selected scale anchored at the planet's base octave.
  const totalSteps = intervals.length * 2;
  const stepIndex = Math.floor((normalized / 360) * totalSteps) % totalSteps;
  const octaveOffset = Math.floor(stepIndex / intervals.length);
  const semitone = intervals[stepIndex % intervals.length];
  const midiNote = (timbre.baseOctave + 1 + octaveOffset) * 12 + semitone;
  const hz = 440 * 2 ** ((midiNote - 69) / 12);
  return Math.round(hz * 100) / 100;
}

function roundTime(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundOrb(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function resolveSettings(partial?: Partial<ChartMusicSettings>): ChartMusicSettings {
  const cycleDurationSec =
    partial?.cycleDurationSec && partial.cycleDurationSec >= DUET_EXCERPT_DURATION_SEC
      ? partial.cycleDurationSec
      : DEFAULT_MUSIC_SETTINGS.cycleDurationSec;
  const scale =
    partial?.scale && MUSICAL_SCALE_IDS.includes(partial.scale)
      ? partial.scale
      : DEFAULT_MUSIC_SETTINGS.scale;
  return { cycleDurationSec, scale };
}

function getPlanetPositions(chart: ChartResult): ChartPosition[] {
  const byId = new Map<PlanetMusicId, ChartPosition>();
  for (const pos of getPositions(chart)) {
    if (pos.kind === "planet" && isPlanetMusicId(pos.id)) {
      byId.set(pos.id, pos);
    }
  }
  return PLANET_MUSIC_IDS.map((id) => byId.get(id)).filter((p): p is ChartPosition => p !== undefined);
}

function buildPlanetEntries(
  chart: ChartResult,
  chartSlot: ChartSlot,
  pan: number,
  settings: ChartMusicSettings,
): PlanetMusicEntry[] {
  const startLon = wheelRotation(chart);
  return getPlanetPositions(chart).map((pos) => {
    const planetId = pos.id as PlanetMusicId;
    const timbre = PLANET_TIMBRES[planetId];
    const sweepAngleDeg = sweepAngularDistance(pos.lon, startLon);
    const onsetSec = sweepOnsetTime(pos.lon, startLon, settings.cycleDurationSec);
    return {
      chartSlot,
      planetId,
      timbreId: timbre.timbreId,
      lon: pos.lon,
      sweepAngleDeg,
      onsetSec,
      frequencyHz: planetFrequencyHz(planetId, pos.lon, settings.scale),
      pan,
    };
  });
}

function mainEventFor(entry: PlanetMusicEntry): ScheduledNoteEvent {
  const timbre = PLANET_TIMBRES[entry.planetId];
  return {
    id: `main:${entry.chartSlot}:${entry.planetId}`,
    kind: "main",
    chartSlot: entry.chartSlot,
    planetId: entry.planetId,
    timbreId: entry.timbreId,
    timeSec: entry.onsetSec,
    durationSec: timbre.mainDurationSec,
    frequencyHz: entry.frequencyHz,
    velocity: 0.85,
    pan: entry.pan,
  };
}

function schedulePairAccent(
  scope: AccentScope,
  entryA: PlanetMusicEntry,
  entryB: PlanetMusicEntry,
  aspect: { type: SharedAspectType; major: boolean; orb: number; exactness: number },
): { accent: ScheduledAspectAccent; event: ScheduledNoteEvent | null } {
  const diff = Math.abs(entryA.onsetSec - entryB.onsetSec);
  const coincident = diff <= SIMULTANEOUS_EPSILON_SEC;
  const key = `${scope}:${entryA.chartSlot}:${entryA.planetId}-${entryB.chartSlot}:${entryB.planetId}:${aspect.type}`;

  if (coincident) {
    // Both timbres already sound together at their shared main entry — no extra trigger (DEC-001, DEC-008, REQ-002 AC #14).
    return {
      accent: {
        key,
        scope,
        aspectType: aspect.type,
        major: aspect.major,
        exactness: aspect.exactness,
        orb: aspect.orb,
        aChart: entryA.chartSlot,
        aPlanet: entryA.planetId,
        bChart: entryB.chartSlot,
        bPlanet: entryB.planetId,
        accentTimeSec: entryA.onsetSec,
        coincident: true,
        extraTrigger: false,
      },
      event: null,
    };
  }

  const earlier = entryA.onsetSec < entryB.onsetSec ? entryA : entryB;
  const later = entryA.onsetSec < entryB.onsetSec ? entryB : entryA;
  const earlierTimbre = PLANET_TIMBRES[earlier.planetId];
  const accentTimeSec = later.onsetSec;

  const event: ScheduledNoteEvent = {
    id: `accent:${key}`,
    kind: "aspect-accent",
    chartSlot: earlier.chartSlot,
    planetId: earlier.planetId,
    timbreId: earlier.timbreId,
    timeSec: accentTimeSec,
    durationSec: earlierTimbre.accentDurationSec,
    frequencyHz: earlier.frequencyHz,
    velocity: Math.round((0.44 + 0.24 * Math.max(0, Math.min(1, aspect.exactness))) * 1000) / 1000,
    pan: earlier.pan,
    aspectType: aspect.type,
    scope,
    partnerChartSlot: later.chartSlot,
    partnerPlanetId: later.planetId,
  };

  return {
    accent: {
      key,
      scope,
      aspectType: aspect.type,
      major: aspect.major,
      exactness: aspect.exactness,
      orb: aspect.orb,
      aChart: entryA.chartSlot,
      aPlanet: entryA.planetId,
      bChart: entryB.chartSlot,
      bPlanet: entryB.planetId,
      accentTimeSec,
      coincident: false,
      extraTrigger: true,
    },
    event,
  };
}

function compareEvents(a: ScheduledNoteEvent, b: ScheduledNoteEvent): number {
  return (
    a.timeSec - b.timeSec ||
    (a.kind === b.kind ? 0 : a.kind === "main" ? -1 : 1) ||
    a.chartSlot.localeCompare(b.chartSlot) ||
    a.planetId.localeCompare(b.planetId) ||
    a.id.localeCompare(b.id)
  );
}

function compareAccents(a: ScheduledAspectAccent, b: ScheduledAspectAccent): number {
  return a.accentTimeSec - b.accentTimeSec || a.key.localeCompare(b.key);
}

/**
 * Detect the cross-chart aspect between planet `idA` (at `lonA`) and planet `idB` (at `lonB`),
 * using the exact natal wheel aspect definitions and orbs (`SHARED_ASPECT_DEFINITIONS`, REQ-002 AC #8).
 */
export function detectCrossChartAspect(
  lonA: number,
  idA: PlanetMusicId,
  lonB: number,
  idB: PlanetMusicId,
): CrossChartAspect | null {
  const separation = Math.abs(signedAngleDelta(lonA, lonB));
  const luminary = LUMINARY_IDS.has(idA) || LUMINARY_IDS.has(idB);

  let best: { def: (typeof SHARED_ASPECT_DEFINITIONS)[number]; signed: number; max: number } | null = null;
  for (const def of SHARED_ASPECT_DEFINITIONS) {
    const max = luminary ? def.luminaryOrb : def.orb;
    const signed = separation - def.angle;
    if (Math.abs(signed) <= max && (best === null || Math.abs(signed) < Math.abs(best.signed))) {
      best = { def, signed, max };
    }
  }
  if (best === null) return null;

  const absOrb = Math.abs(best.signed);
  return {
    a: idA,
    b: idB,
    type: best.def.type,
    major: best.def.major,
    orb: roundOrb(absOrb),
    signedOrb: roundOrb(best.signed),
    maxOrb: best.max,
    exactness: roundOrb(1 - absOrb / best.max),
  };
}

/**
 * Compute all cross-chart aspect pairs (one planet from `chartA`, one planet from `chartB`)
 * from their zodiac longitudes using the natal wheel's shared aspect definitions and orbs (DEC-008).
 */
export function computeCrossChartAspects(chartA: ChartResult, chartB: ChartResult): CrossChartAspect[] {
  const planetsA = getPlanetPositions(chartA);
  const planetsB = getPlanetPositions(chartB);
  const result: CrossChartAspect[] = [];

  for (const pA of planetsA) {
    for (const pB of planetsB) {
      const aspect = detectCrossChartAspect(pA.lon, pA.id as PlanetMusicId, pB.lon, pB.id as PlanetMusicId);
      if (aspect !== null) result.push(aspect);
    }
  }

  result.sort((x, y) => y.exactness - x.exactness || `${x.a}|${x.b}`.localeCompare(`${y.a}|${y.b}`));
  return result;
}

function collectNatalAccents(
  chart: ChartResult,
  entriesByPlanet: ReadonlyMap<PlanetMusicId, PlanetMusicEntry>,
  activeAspectTypes: ReadonlySet<string>,
  scope: "natal" | "natal-A" | "natal-B",
): { accents: ScheduledAspectAccent[]; events: ScheduledNoteEvent[] } {
  const visibleAspects: SharedAspect[] = filterAspects(getSharedAspects(chart), activeAspectTypes);
  const accents: ScheduledAspectAccent[] = [];
  const events: ScheduledNoteEvent[] = [];

  for (const aspect of visibleAspects) {
    if (!isPlanetMusicId(aspect.a) || !isPlanetMusicId(aspect.b)) continue;
    const entryA = entriesByPlanet.get(aspect.a);
    const entryB = entriesByPlanet.get(aspect.b);
    if (!entryA || !entryB) continue;

    const scheduled = schedulePairAccent(scope, entryA, entryB, aspect);
    accents.push(scheduled.accent);
    if (scheduled.event) events.push(scheduled.event);
  }

  return { accents, events };
}

/**
 * Build the deterministic musical score for a single natal chart (REQ-001, DEC-001, DEC-007).
 *
 * - Each planet enters when the sweeping beam reaches its longitude from the ring's left edge.
 * - Enabled planet-to-planet aspects sound both timbres together at the later main onset (or share the onset when simultaneous).
 * - Disabling/re-enabling an aspect in `activeAspectTypes` removes/restores its accent while keeping all main onset times identical.
 * - Setting `soloPlanetId` isolates that planet's voice only; clearing it restores the full ensemble.
 */
export function buildSingleChartScore(
  chart: ChartResult,
  activeAspectTypes: ReadonlySet<string>,
  options: SingleChartScoreOptions = {},
): SingleChartMusicalScore {
  const settings = resolveSettings(options.settings);
  const soloPlanetId = options.soloPlanetId ?? null;
  const rotationDeg = wheelRotation(chart);
  const planets = buildPlanetEntries(chart, "A", 0, settings);
  const byPlanet = new Map<PlanetMusicId, PlanetMusicEntry>(planets.map((p) => [p.planetId, p]));

  if (soloPlanetId !== null) {
    const soloEntry = byPlanet.get(soloPlanetId);
    const soloEvents = soloEntry ? [mainEventFor(soloEntry)] : [];
    return {
      mode: "single",
      settings,
      durationSec: settings.cycleDurationSec,
      fullCycleDurationSec: settings.cycleDurationSec,
      rotationDeg,
      soloPlanetId,
      planets,
      events: soloEvents,
      accents: [],
    };
  }

  const mainEvents = planets.map(mainEventFor);
  const natal = collectNatalAccents(chart, byPlanet, activeAspectTypes, "natal");
  const events = [...mainEvents, ...natal.events].sort(compareEvents);
  const accents = [...natal.accents].sort(compareAccents);

  return {
    mode: "single",
    settings,
    durationSec: settings.cycleDurationSec,
    fullCycleDurationSec: settings.cycleDurationSec,
    rotationDeg,
    soloPlanetId: null,
    planets,
    events,
    accents,
  };
}

/**
 * Build the deterministic musical score for a two-chart duet (REQ-002, DEC-001, DEC-004, DEC-008).
 *
 * - Both beams start simultaneously at t = 0 at each ring's left edge (`wheelRotation`) and sweep at equal angular speed.
 * - Retains enabled natal planet-to-planet accents from Chart A and Chart B.
 * - Adds enabled cross-chart planet-to-planet accents (one planet from each chart, detected from zodiac longitudes
 *   with `SHARED_ASPECT_DEFINITIONS`).
 * - `activeAspectTypes` controls all natal and cross-chart accents while preserving every planet's main entry time.
 */
export function buildDuetScore(
  chartA: ChartResult,
  chartB: ChartResult,
  activeAspectTypes: ReadonlySet<string>,
  options: DuetScoreOptions = {},
): DuetMusicalScore {
  const settings = resolveSettings(options.settings);
  const rotationADeg = wheelRotation(chartA);
  const rotationBDeg = wheelRotation(chartB);

  const planetsA = buildPlanetEntries(chartA, "A", -0.28, settings);
  const planetsB = buildPlanetEntries(chartB, "B", 0.28, settings);
  const mapA = new Map<PlanetMusicId, PlanetMusicEntry>(planetsA.map((p) => [p.planetId, p]));
  const mapB = new Map<PlanetMusicId, PlanetMusicEntry>(planetsB.map((p) => [p.planetId, p]));

  const mainEvents = [...planetsA.map(mainEventFor), ...planetsB.map(mainEventFor)];
  const natalA = collectNatalAccents(chartA, mapA, activeAspectTypes, "natal-A");
  const natalB = collectNatalAccents(chartB, mapB, activeAspectTypes, "natal-B");

  const allCrossChart = computeCrossChartAspects(chartA, chartB);
  const enabledCrossChart = allCrossChart.filter((aspect) => activeAspectTypes.has(aspect.type));
  const crossAccents: ScheduledAspectAccent[] = [];
  const crossEvents: ScheduledNoteEvent[] = [];

  for (const aspect of enabledCrossChart) {
    const entryA = mapA.get(aspect.a);
    const entryB = mapB.get(aspect.b);
    if (!entryA || !entryB) continue;
    const scheduled = schedulePairAccent("cross-chart", entryA, entryB, aspect);
    crossAccents.push(scheduled.accent);
    if (scheduled.event) crossEvents.push(scheduled.event);
  }

  const events = [...mainEvents, ...natalA.events, ...natalB.events, ...crossEvents].sort(compareEvents);
  const accents = [...natalA.accents, ...natalB.accents, ...crossAccents].sort(compareAccents);

  return {
    mode: "duet",
    settings,
    durationSec: settings.cycleDurationSec,
    fullCycleDurationSec: settings.cycleDurationSec,
    rotationADeg,
    rotationBDeg,
    planets: [...planetsA, ...planetsB],
    events,
    accents,
    crossChartAspects: enabledCrossChart,
  };
}

/**
 * Slice a musical score to its opening excerpt (default: first 15 seconds, DEC-005, DEC-008).
 *
 * Every eligible main note and accent within [0, maxDurationSec) retains its exact original timestamp,
 * ensuring full playback, the 15-second preview, and the shared 15-second audio attachment align identically.
 */
export function sliceScoreToExcerpt<T extends BaseMusicalScore>(
  score: T,
  maxDurationSec = DUET_EXCERPT_DURATION_SEC,
): T {
  const limit = Math.min(score.durationSec, Math.max(0, maxDurationSec));
  const events = score.events
    .filter((event) => event.timeSec >= 0 && event.timeSec < limit)
    .map((event) => ({
      ...event,
      durationSec: roundTime(Math.min(event.durationSec, Math.max(0.05, limit - event.timeSec))),
    }));
  const accents = score.accents.filter((accent) => accent.accentTimeSec >= 0 && accent.accentTimeSec < limit);

  return {
    ...score,
    durationSec: limit,
    events,
    accents,
  };
}

export interface PlaybackVisualState {
  /** Beam offset in degrees [0, 360] from the left edge, in the sweep direction. */
  readonly beamOffsetDeg: number;
  /** Planets currently sounding on the requested chart slot. */
  readonly activePlanetIds: ReadonlySet<PlanetMusicId>;
  /** Natal aspect pairs currently flashing on the requested chart slot. */
  readonly activeNatalAccents: readonly ScheduledAspectAccent[];
  /** Cross-chart aspect accents currently flashing (when in duet mode). */
  readonly activeCrossChartAccents: readonly ScheduledAspectAccent[];
}

/** Duration of a single-planet sound-guide audition sample, in seconds. */
export const PLANET_SAMPLE_DURATION_SEC = 1.15;

/**
 * Build a short standalone single-note score for previewing one planet's timbre in the sound guide.
 * Uses the exact same planet timbre & scale frequency mapping as chart playback.
 */
export function buildPlanetSampleScore(
  planetId: PlanetMusicId,
  scale: MusicalScaleId = DEFAULT_MUSIC_SETTINGS.scale,
): BaseMusicalScore {
  const timbre = PLANET_TIMBRES[planetId];
  const sampleLon = 120;
  const frequencyHz = planetFrequencyHz(planetId, sampleLon, scale);
  const settings: ChartMusicSettings = { cycleDurationSec: FULL_CYCLE_DURATION_SEC, scale };
  const entry: PlanetMusicEntry = {
    chartSlot: "A",
    planetId,
    timbreId: timbre.timbreId,
    lon: sampleLon,
    sweepAngleDeg: 0,
    onsetSec: 0,
    frequencyHz,
    pan: 0,
  };
  const event: ScheduledNoteEvent = {
    id: `sample:${planetId}`,
    kind: "main",
    chartSlot: "A",
    planetId,
    timbreId: timbre.timbreId,
    timeSec: 0.02,
    durationSec: Math.min(timbre.mainDurationSec, PLANET_SAMPLE_DURATION_SEC - 0.05),
    frequencyHz,
    velocity: 0.88,
    pan: 0,
  };
  return {
    settings,
    durationSec: PLANET_SAMPLE_DURATION_SEC,
    fullCycleDurationSec: PLANET_SAMPLE_DURATION_SEC,
    planets: [entry],
    events: [event],
    accents: [],
  };
}

/** Compute synchronized visual highlights for a wheel at `currentTimeSec`. */
export function getPlaybackVisualState(
  score: BaseMusicalScore,
  currentTimeSec: number,
  chartSlot: ChartSlot = "A",
  highlightWindowSec = 0.65,
): PlaybackVisualState {
  const beamOffsetDeg = beamSweepOffsetAtTime(currentTimeSec, score.fullCycleDurationSec);
  const activePlanetIds = new Set<PlanetMusicId>();

  for (const event of score.events) {
    if (event.chartSlot !== chartSlot) continue;
    const elapsed = currentTimeSec - event.timeSec;
    if (elapsed >= -0.02 && elapsed <= Math.min(highlightWindowSec, event.durationSec)) {
      activePlanetIds.add(event.planetId);
    }
  }

  const activeNatalAccents: ScheduledAspectAccent[] = [];
  const activeCrossChartAccents: ScheduledAspectAccent[] = [];

  for (const accent of score.accents) {
    const elapsed = currentTimeSec - accent.accentTimeSec;
    if (elapsed < -0.02 || elapsed > highlightWindowSec) continue;
    if (accent.scope === "cross-chart") {
      activeCrossChartAccents.push(accent);
      if (accent.aChart === chartSlot) activePlanetIds.add(accent.aPlanet);
      if (accent.bChart === chartSlot) activePlanetIds.add(accent.bPlanet);
    } else if (
      (accent.scope === "natal" && chartSlot === "A") ||
      (accent.scope === "natal-A" && chartSlot === "A") ||
      (accent.scope === "natal-B" && chartSlot === "B")
    ) {
      activeNatalAccents.push(accent);
      activePlanetIds.add(accent.aPlanet);
      activePlanetIds.add(accent.bPlanet);
    }
  }

  return {
    beamOffsetDeg,
    activePlanetIds,
    activeNatalAccents,
    activeCrossChartAccents,
  };
}
