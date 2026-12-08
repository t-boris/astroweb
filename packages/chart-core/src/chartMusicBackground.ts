/**
 * Generated backgrounds for the chart music (chart music backgrounds DEC-001, DEC-002, DEC-004).
 *
 * The background is part of the deterministic score: one sweep cycle is 8 bars of 4 beats, the harmony is a
 * plan of diatonic triads of the chosen scale (one per chart angle, see `buildChordPlan` in chartMusic.ts), and
 * each of the four backgrounds turns that plan into notes for the synthesizer's background voices. This module
 * only knows bars, beats, scale steps and chords; it never reads a chart, so it has no runtime dependency on the
 * rest of the music engine.
 */
import type { Element } from "./viewModel";

export type MusicBackgroundId = "none" | "cosmos" | "pulse" | "harp" | "tide";

/** A background that sounds (every id except "none"). */
export type MusicBackgroundStyleId = Exclude<MusicBackgroundId, "none">;

/** Every background choice in display order; "none" (the default) comes first. */
export const MUSIC_BACKGROUND_IDS: readonly MusicBackgroundId[] = ["none", "cosmos", "pulse", "harp", "tide"] as const;

/** The element each background suits (DEC-002): the chart's dominant element suggests its background. */
export const BACKGROUND_ELEMENTS: Record<MusicBackgroundStyleId, Element> = {
  cosmos: "earth",
  pulse: "fire",
  harp: "air",
  tide: "water",
};

export function isMusicBackgroundId(value: unknown): value is MusicBackgroundId {
  return typeof value === "string" && (MUSIC_BACKGROUND_IDS as readonly string[]).includes(value);
}

/** Synthesizer voices of the background bus. */
export type BackgroundVoice = "pad" | "pulse" | "bass" | "harp" | "tide";

/** Variant A plays in a single cycle and in every even cycle; variant B in every odd cycle (DEC-004). */
export type BackgroundVariant = "A" | "B";

export interface BackgroundNoteEvent {
  readonly id: string;
  readonly voice: BackgroundVoice;
  readonly timeSec: number;
  /** Gate length (note on) in seconds; each voice adds its own release after it. */
  readonly durationSec: number;
  /** Pitch of the note; for the "tide" voice the centre of the noise band, always a pitch of the scale. */
  readonly frequencyHz: number;
  readonly velocity: number;
  readonly pan: number;
  readonly variant: BackgroundVariant;
}

export const BEATS_PER_BAR = 4;
export const BARS_PER_CYCLE = 8;
/** One sweep cycle is exactly 8 bars of 4 beats: 80 BPM at the default 24-second cycle (DEC-001). */
export const BEATS_PER_CYCLE = BEATS_PER_BAR * BARS_PER_CYCLE;

/** The chart angle whose crossing starts a chord section (null when the birth time is unknown). */
export type ChordAngleId = "ASC" | "IC" | "DSC" | "MC";

export interface ChordSection {
  /** First bar of the section (inclusive), counted from the start of the cycle. */
  readonly startBar: number;
  /** Bar where the next section starts (exclusive); the last section ends at `BARS_PER_CYCLE`. */
  readonly endBar: number;
  readonly angle: ChordAngleId | null;
  /** Zodiac sign (0 = Aries .. 11 = Pisces) at the angle, or at the sweep point when the birth time is unknown. */
  readonly signIndex: number;
  /** Scale degree of the chord's root: `signIndex` mod the number of notes in the scale. */
  readonly degree: number;
}

/**
 * Turn the desired start bar of each section into start bars that are strictly increasing, start with bar 0
 * and leave every section at least one bar (deterministic, order-preserving clash resolution).
 *
 * A forward pass pushes a section that starts on or before its predecessor one bar later; a backward pass
 * then pulls sections back so the last one starts no later than the last bar of the cycle.
 */
export function resolveSectionStartBars(desiredBars: readonly number[], barsPerCycle = BARS_PER_CYCLE): number[] {
  const count = desiredBars.length;
  if (count === 0) return [];
  if (count > barsPerCycle) {
    throw new RangeError(`Cannot fit ${count} sections of at least one bar into ${barsPerCycle} bars.`);
  }
  const bars = desiredBars.map((bar) => (Number.isFinite(bar) ? Math.round(bar) : 0));
  bars[0] = 0;
  for (let i = 1; i < count; i += 1) {
    bars[i] = Math.max(bars[i], bars[i - 1] + 1);
  }
  for (let i = count - 1; i >= 1; i -= 1) {
    const latest = i === count - 1 ? barsPerCycle - 1 : bars[i + 1] - 1;
    bars[i] = Math.min(bars[i], latest);
  }
  return bars;
}

/** MIDI note of scale step `step` (0 = the scale's first note; steps past the scale continue in higher octaves). */
export function scaleStepMidi(intervals: readonly number[], step: number, octave: number): number {
  const len = intervals.length;
  const octaveShift = Math.floor(step / len);
  const index = step - octaveShift * len;
  return (octave + 1) * 12 + intervals[index] + 12 * octaveShift;
}

/**
 * Scale steps of the diatonic triad on `degree`: root, third and fifth of the scale (steps d, d+2, d+4).
 * A triad whose fifth is diminished (a tritone above the root, which only Lydian and Dorian have) takes the
 * sixth instead (steps d, d+2, d+5): still three notes of the scale on that root, but a consonant chord for
 * a background that sustains it.
 */
export function chordScaleSteps(intervals: readonly number[], degree: number): readonly [number, number, number] {
  const len = intervals.length;
  const root = ((degree % len) + len) % len;
  const tritone = scaleStepMidi(intervals, root + 4, 0) - scaleStepMidi(intervals, root, 0) === 6;
  return [root, root + 2, tritone ? root + 5 : root + 4];
}

/** Highest MIDI root of a chord in the pad register; higher roots are voiced an octave lower (A3). */
const PAD_ROOT_MAX_MIDI = 57;
const PAD_OCTAVE = 3;

interface ChordVoicing {
  /** Root, third and fifth (or sixth) as MIDI notes in the pad register, ascending. */
  readonly tones: readonly [number, number, number];
  /** The scale's 9th above the root (one octave and one scale step), in the same register. */
  readonly ninth: number;
}

function voiceChord(intervals: readonly number[], degree: number): ChordVoicing {
  const steps = chordScaleSteps(intervals, degree);
  const raw = steps.map((step) => scaleStepMidi(intervals, step, PAD_OCTAVE));
  const shift = raw[0] > PAD_ROOT_MAX_MIDI ? -12 : 0;
  const ninth = scaleStepMidi(intervals, steps[0] + intervals.length + 1, PAD_OCTAVE) + shift;
  return { tones: [raw[0] + shift, raw[1] + shift, raw[2] + shift], ninth };
}

/** Degree of the chord on the final beat of a cycle: one scale step above the next cycle's first chord. */
export function leadInDegree(nextFirstDegree: number, scaleLength: number): number {
  return (((nextFirstDegree + 1) % scaleLength) + scaleLength) % scaleLength;
}

export function midiToHz(midi: number): number {
  return Math.round(440 * 2 ** ((midi - 69) / 12) * 100) / 100;
}

function roundTime(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundLevel(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export interface BackgroundSpanInput {
  readonly background: MusicBackgroundStyleId;
  readonly variant: BackgroundVariant;
  /** Sections covering bars [0, totalBars) of the span, in order. */
  readonly sections: readonly ChordSection[];
  /** Notes of the chosen scale as semitones above C (`SCALE_INTERVALS`). */
  readonly intervals: readonly number[];
  readonly barSec: number;
  /** Bars in the span: `BARS_PER_CYCLE` for a sweep cycle, fewer for the sound guide's sample. */
  readonly totalBars: number;
  /**
   * Degree of the chord that the span leads into (the next cycle's first chord). When set, the final beat of
   * the span plays the lead-in chord one scale step above it, so the last chord moves by step into the next
   * cycle's first chord (DEC-004). Null for a span that leads nowhere (the sample).
   */
  readonly nextFirstDegree: number | null;
  /** Start of the span in the score, in seconds. */
  readonly offsetSec: number;
  /** Prefix that keeps event ids unique across cycles. */
  readonly idPrefix: string;
}

interface Segment {
  readonly startBeat: number;
  readonly endBeat: number;
  readonly chord: ChordVoicing;
  /** Index of the segment within its section (variant B re-articulates long sections). */
  readonly part: number;
}

/**
 * Generate the background notes of one span (normally one sweep cycle) for `background` and `variant`.
 *
 * - cosmos: sustained pad chords per section (slow attack and release, so consecutive chords crossfade) over a
 *   soft root drone; variant B re-articulates the pad every 2 bars, an octave higher with the scale's 9th.
 * - pulse: a soft low thump on every beat and the chord's bass on beats 1 and 3; variant B syncopates the bass
 *   (beat 1, the "and" of 2, beat 4, with the chord's fifth in the middle) and adds a ghost thump on the "and" of 4.
 * - harp: an 8th-note arpeggio of chord tones, up and down in variant A, descending through an open voicing with
 *   the scale's 9th in variant B.
 * - tide: a filtered-noise swell starting at each chord change over a low pad; variant B swells every 2 bars and
 *   raises the pad an octave with the scale's 9th.
 *
 * Every pitch belongs to the scale; every onset lies on the 8th-note grid.
 */
export function buildBackgroundSpan(input: BackgroundSpanInput): BackgroundNoteEvent[] {
  const { background, variant, intervals, barSec, totalBars, offsetSec, idPrefix } = input;
  const beatSec = barSec / BEATS_PER_BAR;
  const totalBeats = totalBars * BEATS_PER_BAR;
  const leadIn =
    input.nextFirstDegree === null ? null : voiceChord(intervals, leadInDegree(input.nextFirstDegree, intervals.length));
  /** Beat where the lead-in chord takes over (the final beat), or the end of the span without one. */
  const harmonyEndBeat = leadIn === null ? totalBeats : totalBeats - 1;

  const sectionChords = input.sections.map((section) => ({
    section,
    chord: voiceChord(intervals, section.degree),
  }));

  const events: BackgroundNoteEvent[] = [];
  let counter = 0;
  const push = (
    voice: BackgroundVoice,
    beatPos: number,
    gateBeats: number,
    midi: number,
    velocity: number,
    pan: number,
  ): void => {
    events.push({
      id: `${idPrefix}:${voice}:${counter}`,
      voice,
      timeSec: roundTime(offsetSec + beatPos * beatSec),
      durationSec: roundTime(gateBeats * beatSec),
      frequencyHz: midiToHz(midi),
      velocity: roundLevel(velocity),
      pan: roundLevel(pan),
      variant,
    });
    counter += 1;
  };

  /** Chord sounding at `beat`: the lead-in chord on the final beat, otherwise the section's chord. */
  const chordAtBeat = (beat: number): ChordVoicing => {
    if (leadIn !== null && beat >= harmonyEndBeat) return leadIn;
    for (let i = sectionChords.length - 1; i >= 0; i -= 1) {
      if (beat >= sectionChords[i].section.startBar * BEATS_PER_BAR) return sectionChords[i].chord;
    }
    return sectionChords[0].chord;
  };

  /** Section segments up to the lead-in; `splitBars` re-articulates every that many bars (0 = whole section). */
  const segments = (splitBars: number): Segment[] => {
    const out: Segment[] = [];
    for (const { section, chord } of sectionChords) {
      const sectionStart = section.startBar * BEATS_PER_BAR;
      const sectionEnd = Math.min(section.endBar * BEATS_PER_BAR, harmonyEndBeat);
      const step = splitBars > 0 ? splitBars * BEATS_PER_BAR : sectionEnd - sectionStart;
      let part = 0;
      for (let start = sectionStart; start < sectionEnd; start += step) {
        out.push({ startBeat: start, endBeat: Math.min(sectionEnd, start + step), chord, part });
        part += 1;
      }
    }
    return out;
  };

  const padTones = (chord: ChordVoicing, raised: boolean): number[] =>
    raised
      ? [chord.tones[0] + 12, chord.tones[1] + 12, chord.tones[2] + 12, chord.ninth + 12]
      : [...chord.tones];
  const PAD_PANS = [-0.3, 0.3, 0, 0.15];

  switch (background) {
    case "cosmos": {
      const raised = variant === "B";
      for (const seg of segments(raised ? 2 : 0)) {
        const velocity = raised ? (seg.part % 2 === 0 ? 0.5 : 0.44) : 0.55;
        padTones(seg.chord, raised).forEach((midi, i) =>
          push("pad", seg.startBeat, seg.endBeat - seg.startBeat, midi, velocity, PAD_PANS[i]),
        );
      }
      // The root drone holds each section's root an octave below the pad.
      for (const seg of segments(0)) {
        push("pad", seg.startBeat, seg.endBeat - seg.startBeat, seg.chord.tones[0] - 12, 0.5, 0);
      }
      if (leadIn !== null) {
        padTones(leadIn, raised).forEach((midi, i) => push("pad", harmonyEndBeat, 1, midi, 0.5, PAD_PANS[i]));
        push("pad", harmonyEndBeat, 1, leadIn.tones[0] - 12, 0.45, 0);
      }
      break;
    }
    case "pulse": {
      for (let beat = 0; beat < totalBeats; beat += 1) {
        const chord = chordAtBeat(beat);
        const inBar = beat % BEATS_PER_BAR;
        const velocity = inBar === 0 ? 0.8 : inBar === 2 ? 0.66 : 0.55;
        push("pulse", beat, 0.3, chord.tones[0] - 24, velocity, 0);
        if (variant === "B" && inBar === 3) {
          // Ghost thump on the "and" of 4 pushes into the next bar.
          push("pulse", beat + 0.5, 0.2, chordAtBeat(beat + 0.5).tones[0] - 24, 0.34, 0);
        }
      }
      // Bass pattern per bar: [beat offset, gate in beats, chord tone (0 = root, 2 = fifth)].
      const pattern: ReadonlyArray<readonly [number, number, number]> =
        variant === "A"
          ? [
              [0, 1.8, 0],
              [2, 1.8, 0],
            ]
          : [
              [0, 1.4, 0],
              [1.5, 1.4, 2],
              [3, 0.9, 0],
            ];
      for (let bar = 0; bar < totalBars; bar += 1) {
        for (const [offset, gate, tone] of pattern) {
          const beatPos = bar * BEATS_PER_BAR + offset;
          if (leadIn !== null && beatPos < harmonyEndBeat && beatPos + gate > harmonyEndBeat) {
            // The note before the lead-in stops where the lead-in starts.
            push("bass", beatPos, harmonyEndBeat - beatPos, chordAtBeat(beatPos).tones[tone] - 12, 0.7, 0);
          } else if (leadIn === null || beatPos < harmonyEndBeat) {
            push("bass", beatPos, Math.min(gate, totalBeats - beatPos), chordAtBeat(beatPos).tones[tone] - 12, 0.7, 0);
          }
        }
      }
      if (leadIn !== null) push("bass", harmonyEndBeat, 0.9, leadIn.tones[0] - 12, 0.66, 0);
      break;
    }
    case "harp": {
      const ladder = (chord: ChordVoicing): number[] => {
        const [root, third, fifth] = chord.tones.map((t) => t + 12);
        return variant === "A"
          ? [root, third, fifth, root + 12, third + 12, fifth + 12]
          : [root, fifth, root + 12, chord.ninth + 12, third + 12, fifth + 12];
      };
      const pattern = variant === "A" ? [0, 1, 2, 3, 4, 3, 2, 1] : [5, 4, 3, 2, 4, 3, 1, 0];
      const totalEighths = totalBeats * 2;
      for (let eighth = 0; eighth < totalEighths; eighth += 1) {
        const beatPos = eighth / 2;
        const tones = ladder(chordAtBeat(beatPos));
        const inBar = eighth % 8;
        const velocity = inBar === 0 ? 0.58 : eighth % 2 === 0 ? 0.5 : 0.4;
        push("harp", beatPos, 0.5, tones[pattern[inBar]], velocity, eighth % 2 === 0 ? -0.35 : 0.35);
      }
      break;
    }
    case "tide": {
      const raised = variant === "B";
      // The noise swell starts at each chord change (every 2 bars in variant B) and runs through the section.
      for (const { section, chord } of sectionChords) {
        const sectionStart = section.startBar * BEATS_PER_BAR;
        const sectionEnd = section.endBar * BEATS_PER_BAR;
        const step = raised ? 2 * BEATS_PER_BAR : sectionEnd - sectionStart;
        let part = 0;
        for (let start = sectionStart; start < sectionEnd; start += step) {
          const pan = raised ? (part % 2 === 0 ? -0.3 : 0.3) : 0;
          push("tide", start, Math.min(sectionEnd, start + step) - start, chord.tones[0] + 24, raised ? 0.62 : 0.7, pan);
          part += 1;
        }
      }
      for (const seg of segments(0)) {
        const [root, third, fifth] = seg.chord.tones;
        const tones = raised ? [root, third + 12, fifth + 12, seg.chord.ninth + 12] : [root - 12, third, fifth];
        tones.forEach((midi, i) => push("pad", seg.startBeat, seg.endBeat - seg.startBeat, midi, 0.46, PAD_PANS[i]));
      }
      if (leadIn !== null) {
        const [root, third, fifth] = leadIn.tones;
        const tones = raised ? [root, third + 12, fifth + 12, leadIn.ninth + 12] : [root - 12, third, fifth];
        tones.forEach((midi, i) => push("pad", harmonyEndBeat, 1, midi, 0.42, PAD_PANS[i]));
      }
      break;
    }
  }

  return events;
}
