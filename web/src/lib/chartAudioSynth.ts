/**
 * Pure deterministic stereo PCM synthesizer for Play Your Natal Chart and its backgrounds.
 *
 * Synthesizes every ScheduledNoteEvent from `@astroweb/chart-core` using its planet's distinct
 * timbre specification (`PLANET_TIMBRES`), and every BackgroundNoteEvent with the background voices
 * below, with zero browser dependencies so identical scores produce identical PCM across web
 * playback, the MP3 download and Node unit tests (DEC-002, DEC-008, DEC-009; chart music
 * backgrounds DEC-001, DEC-004, DEC-005).
 *
 * Forms (`score.form`):
 * - "once": one buffer that ends with a short fade; a background fades over the last beat.
 * - "loop": rendered circularly, so note tails past the end continue at the start and the buffer
 *   loops with no gap and no click; no end fade.
 * - "long": the background enters softly over the first bars and the whole piece fades out.
 */
import {
  BARS_PER_CYCLE,
  BEATS_PER_CYCLE,
  PLANET_TIMBRES,
  type BackgroundNoteEvent,
  type BackgroundVoice,
  type BaseMusicalScore,
  type PlanetTimbreSpec,
  type ScheduledNoteEvent,
  type SynthesisWaveform,
} from "@astroweb/chart-core";
import type { RenderedPcm } from "./chartAudioTypes";

/** Standard CD-quality stereo sample rate used for the MP3 download and fallback playback. */
export const DEFAULT_SAMPLE_RATE = 44100;

/** Gentle fade-out duration applied at the very end of a one-cycle buffer to prevent clicks. */
export const END_FADE_OUT_SEC = 0.12;

/** Fade-out of the whole long version over its last seconds (DEC-005). */
export const LONG_FADE_OUT_SEC = 4;

/** Bars over which the background enters at the start of the long version (DEC-005). */
export const LONG_BACKGROUND_FADE_IN_BARS = 2;

/**
 * Gain of the background bus before it joins the planets: the background sits about 12 dB below the
 * planets (DEC-001), so the planets stay in front.
 */
export const BACKGROUND_BUS_GAIN = 0.25;

const TWO_PI = Math.PI * 2;
const MASTER_DRIVE = 1.35;
const MASTER_CEILING = 0.92;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function resolveSampleRate(sampleRate?: number): number {
  if (typeof sampleRate === "number" && Number.isFinite(sampleRate) && sampleRate >= 8000) {
    return Math.round(sampleRate);
  }
  return DEFAULT_SAMPLE_RATE;
}

/** Left and right gains of an equal-power pan in [-1, 1]. */
function panGains(gain: number, pan: number): readonly [number, number] {
  const angle = ((clamp(pan, -1, 1) + 1) * 0.5) * (Math.PI * 0.5);
  return [gain * Math.cos(angle), gain * Math.sin(angle)];
}

// ---- Planet timbres ---------------------------------------------------------------------------

/**
 * Smooth C1 ADSR curve prior to Note Off (`localT < gateSec`).
 * Strictly independent of `gateSec`: before Note Off the level depends only on the time since onset.
 */
function adsrBeforeRelease(
  localT: number,
  attackSec: number,
  decaySec: number,
  sustainLevel: number,
): number {
  if (localT <= 0) return 0;
  if (attackSec > 0 && localT < attackSec) {
    const u = localT / attackSec;
    return 0.5 - 0.5 * Math.cos(Math.PI * u);
  }
  const afterAttack = localT - attackSec;
  if (decaySec > 0 && afterAttack < decaySec) {
    const u = 1 - afterAttack / decaySec;
    return sustainLevel + (1 - sustainLevel) * u * u;
  }
  return sustainLevel;
}

/** Shape partial amplitudes by waveform character and gentle 1st-order brightness rolloff. */
function buildHarmonicWeights(
  timbre: PlanetTimbreSpec,
  baseFreqHz: number,
  sampleRate: number,
): readonly [number, number, number, number, number] {
  const nyquistGuard = sampleRate * 0.45;
  const h = timbre.harmonics;
  const raw: [number, number, number, number, number] = [
    h[0] ?? 1,
    h[1] ?? 0,
    h[2] ?? 0,
    h[3] ?? 0,
    h[4] ?? 0,
  ];

  const multipliers = waveformHarmonicMultipliers(timbre.waveform);
  const brightness = Math.max(150, timbre.brightnessHz);
  const shaped: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let absSum = 0;

  for (let idx = 0; idx < 5; idx += 1) {
    const partialNum = idx + 1;
    const partialFreq = baseFreqHz * partialNum;
    if (partialFreq >= nyquistGuard) {
      shaped[idx] = 0;
      continue;
    }
    const ratio = partialFreq / brightness;
    const lowpassGain = 1 / Math.sqrt(1 + ratio * ratio);
    const weight = raw[idx] * multipliers[idx] * lowpassGain;
    shaped[idx] = weight;
    absSum += Math.abs(weight);
  }

  const norm = absSum > 1 ? 1 / (absSum * 0.78) : 1;
  return [
    shaped[0] * norm,
    shaped[1] * norm,
    shaped[2] * norm,
    shaped[3] * norm,
    shaped[4] * norm,
  ];
}

function waveformHarmonicMultipliers(
  waveform: SynthesisWaveform,
): readonly [number, number, number, number, number] {
  switch (waveform) {
    case "sine":
      return [1.0, 0.65, 0.55, 0.4, 0.3];
    case "triangle":
      // Alternating odd partial phases give a warm bowed-string / triangle shape.
      return [1.0, 0.38, -0.68, 0.24, 0.45];
    case "sawtooth":
      return [1.0, 0.95, 0.85, 0.72, 0.6];
    case "square":
      // Odd-partial hollow timbre suited to percussive woody marimba.
      return [1.0, 0.18, 0.92, 0.14, 0.76];
    case "bell":
      return [1.0, 0.72, 0.62, 0.88, 0.52];
    case "organ":
      return [1.0, 0.95, 0.7, 0.85, 0.6];
    case "pluck":
      return [1.0, 0.95, 0.85, 0.75, 0.65];
  }
}

interface PlanetEnvelope {
  readonly gateSec: number;
  readonly attackSec: number;
  readonly decaySec: number;
  readonly releaseSec: number;
}

function planetEnvelope(event: ScheduledNoteEvent, timbre: PlanetTimbreSpec): PlanetEnvelope {
  const isAccent = event.kind === "aspect-accent";
  return {
    gateSec: Math.max(0.01, event.durationSec),
    attackSec: isAccent ? Math.min(timbre.attackSec, 0.045) : timbre.attackSec,
    decaySec: isAccent ? Math.min(timbre.decaySec, 0.22) : timbre.decaySec,
    releaseSec: isAccent ? timbre.releaseSec * 0.6 : timbre.releaseSec,
  };
}

/**
 * Synthesize one planet note (before gain and pan) into `out[0, length)`: the waveform times its envelope,
 * starting at the note's onset. Gain, velocity and pan are applied when the note is mixed.
 */
function synthesizePlanetNote(
  event: ScheduledNoteEvent,
  timbre: PlanetTimbreSpec,
  sampleRate: number,
  out: Float32Array,
  length: number,
): void {
  const { gateSec, attackSec, decaySec, releaseSec } = planetEnvelope(event, timbre);
  const baseFreq = Math.max(20, event.frequencyHz);
  const nyquistGuard = sampleRate * 0.45;
  const [w1, w2, w3, w4, w5] = buildHarmonicWeights(timbre, baseFreq, sampleRate);

  const releaseStartLevel = adsrBeforeRelease(gateSec, attackSec, decaySec, timbre.sustainLevel);

  const invSampleRate = 1 / sampleRate;
  const basePhaseInc = TWO_PI * baseFreq * invSampleRate;
  const hasFm = timbre.fmDepth > 0 && timbre.fmRatio > 0;
  const fmModFreq = baseFreq * timbre.fmRatio;
  const modPhaseInc = hasFm ? TWO_PI * fmModFreq * invSampleRate : 0;
  const allowBellOvertone = timbre.waveform === "bell" && hasFm && fmModFreq < nyquistGuard;
  const allowMarimbaStrike = timbre.waveform === "square" && baseFreq * 3.98 < nyquistGuard;

  const hasVibrato = timbre.vibratoCents > 0 && timbre.vibratoHz > 0;
  const vibOmega = TWO_PI * timbre.vibratoHz;
  const vibRampDur = Math.max(0.18, attackSec * 2.5);
  const brassRampDur = Math.max(0.08, attackSec * 1.6);

  const waveform = timbre.waveform;
  const fmDecayRate = waveform === "bell" ? 3.8 : 1.8;
  const fmDepthScaled = timbre.fmDepth * 2.2;

  let carrierPhase = 0;
  let modPhase = 0;
  let subPhase = 0;
  let chorusPhase = 0;

  for (let i = 0; i < length; i += 1) {
    const localT = i * invSampleRate;

    let env: number;
    if (localT < gateSec) {
      env = adsrBeforeRelease(localT, attackSec, decaySec, timbre.sustainLevel);
    } else {
      const relT = localT - gateSec;
      if (relT >= releaseSec || releaseSec <= 0) {
        env = 0;
      } else {
        const u = 1 - relT / releaseSec;
        env = releaseStartLevel * u * u;
      }
    }

    let value = 0;
    if (env > 0) {
      let phase = carrierPhase;
      let bellShimmer = 0;

      if (hasFm) {
        const fmEnv = Math.exp(-localT * fmDecayRate);
        const modSin = Math.sin(modPhase);
        phase += modSin * fmDepthScaled * fmEnv;
        if (allowBellOvertone) {
          bellShimmer = 0.18 * Math.exp(-localT * 5.2) * modSin;
        }
      }

      // Compute fundamental + harmonics 2..5 from a single sin/cos pair via trig recurrence.
      const s1 = Math.sin(phase);
      const c1 = Math.cos(phase);
      const s2 = 2 * s1 * c1;
      const c2 = 2 * c1 * c1 - 1;
      const s3 = s2 * c1 + c2 * s1;
      const s4 = 2 * s2 * c2;
      const c4 = 2 * c2 * c2 - 1;
      const s5 = s4 * c1 + c4 * s1;

      let sample: number;
      if (waveform === "pluck") {
        // Plucked strings damp upper partials progressively faster than the fundamental.
        const d1 = Math.exp(-localT * 2.6);
        const d2 = d1 * d1;
        const d3 = d2 * d1;
        const d4 = d2 * d2;
        sample = w1 * s1 + w2 * d1 * s2 + w3 * d2 * s3 + w4 * d3 * s4 + w5 * d4 * s5;
      } else if (waveform === "sawtooth") {
        // Warm brassy upper harmonic bloom across the attack.
        const bloom = 0.45 + 0.55 * Math.min(1, localT / brassRampDur);
        sample = w1 * s1 + bloom * (w2 * s2 + w3 * s3 + w4 * s4 + w5 * s5);
      } else if (waveform === "square") {
        // Woody marimba body with decaying upper harmonics and a brief mallet transient.
        const bodyDecay = Math.exp(-localT * 3.5);
        sample = w1 * s1 + bodyDecay * (w2 * s2 + w3 * s3 + w4 * s4 + w5 * s5);
        if (allowMarimbaStrike && localT < 0.08) {
          sample += 0.24 * Math.exp(-localT * 48) * Math.sin(carrierPhase * 3.98);
        }
      } else if (waveform === "organ") {
        // Noble pipe organ registration with warm sub-octave and subtle chorused 2nd rank.
        sample =
          w1 * s1 +
          w2 * s2 +
          w3 * s3 +
          w4 * s4 +
          w5 * s5 +
          0.26 * Math.sin(subPhase) +
          0.12 * Math.sin(chorusPhase);
      } else {
        sample = w1 * s1 + w2 * s2 + w3 * s3 + w4 * s4 + w5 * s5 + bellShimmer;
      }

      value = sample * env;
    }
    out[i] = value;

    // Advance oscillators with smooth onset vibrato when configured.
    let pitchRatio = 1;
    if (hasVibrato) {
      const vibRamp = localT < vibRampDur ? localT / vibRampDur : 1;
      const cents = timbre.vibratoCents * vibRamp * Math.sin(vibOmega * localT);
      pitchRatio = 2 ** (cents / 1200);
    }

    carrierPhase += basePhaseInc * pitchRatio;
    if (carrierPhase >= TWO_PI) carrierPhase -= TWO_PI;

    if (hasFm) {
      modPhase += modPhaseInc * pitchRatio;
      if (modPhase >= TWO_PI) modPhase %= TWO_PI;
    }

    if (waveform === "organ") {
      subPhase += basePhaseInc * 0.5 * pitchRatio;
      if (subPhase >= TWO_PI) subPhase -= TWO_PI;
      chorusPhase += basePhaseInc * 1.003;
      if (chorusPhase >= TWO_PI) chorusPhase -= TWO_PI;
    }
  }
}

// ---- Background voices ------------------------------------------------------------------------

/** Release of each background voice after its gate, in seconds. */
const BACKGROUND_RELEASE_SEC: Record<BackgroundVoice, number> = {
  pad: 1.8,
  pulse: 0.25,
  bass: 0.32,
  harp: 1.1,
  tide: 1.6,
};

/** Relative level of each background voice inside the background bus (before velocity and bus gain). */
const BACKGROUND_VOICE_GAIN: Record<BackgroundVoice, number> = {
  pad: 0.12,
  pulse: 0.36,
  bass: 0.21,
  harp: 0.3,
  tide: 0.2,
};

/** Longest attack of a pad; a short pad (the lead-in beat) attacks over at most 45% of its gate. */
const PAD_ATTACK_SEC = 1.4;

/** Raised-cosine rise from 0 to 1 over `u` in [0, 1]. */
function riseCos(u: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * u);
}

/**
 * Sustained pad (cosmos chords, drones, the tide's low pad): fundamental with soft 2nd and 3rd partials and a
 * slightly detuned second oscillator, slow attack and release so consecutive chords crossfade.
 */
function synthesizePad(freqHz: number, gateSec: number, sampleRate: number, out: Float32Array, length: number): void {
  const attackSec = Math.min(PAD_ATTACK_SEC, 0.45 * gateSec);
  const releaseSec = BACKGROUND_RELEASE_SEC.pad;
  const w = (TWO_PI * freqHz) / sampleRate;
  const wd = (TWO_PI * freqHz * 1.0035) / sampleRate;
  const cr = Math.cos(w);
  const sr = Math.sin(w);
  const cdr = Math.cos(wd);
  const sdr = Math.sin(wd);
  // Phasor rotations replace per-sample sin/cos; harmonics come from the Chebyshev recurrence.
  let c = 1;
  let s = 0;
  let cd = 1;
  let sd = 0;
  const brightness = freqHz > 400 ? 0.5 : 1;
  const w2 = 0.2 * brightness;
  const w3 = 0.08 * brightness;
  const inv = 1 / sampleRate;
  for (let i = 0; i < length; i += 1) {
    const t = i * inv;
    let env: number;
    if (t < gateSec) {
      env = attackSec > 0 && t < attackSec ? riseCos(t / attackSec) : 1;
    } else {
      const startLevel = attackSec > 0 && gateSec < attackSec ? riseCos(gateSec / attackSec) : 1;
      const u = 1 - (t - gateSec) / releaseSec;
      env = u > 0 ? startLevel * u * u : 0;
    }
    const s2 = 2 * s * c;
    const c2 = 2 * c * c - 1;
    const s3 = s2 * c + c2 * s;
    out[i] = env * (0.62 * s + w2 * s2 + w3 * s3 + 0.32 * sd);
    const nc = c * cr - s * sr;
    s = s * cr + c * sr;
    c = nc;
    const ncd = cd * cdr - sd * sdr;
    sd = sd * cdr + cd * sdr;
    cd = ncd;
  }
}

/** Soft bass: a rounded tone with quick attack, short decay to a sustain and a short release. */
function synthesizeBass(freqHz: number, gateSec: number, sampleRate: number, out: Float32Array, length: number): void {
  const attackSec = 0.012;
  const decaySec = 0.25;
  const sustain = 0.62;
  const releaseSec = BACKGROUND_RELEASE_SEC.bass;
  const w = (TWO_PI * freqHz) / sampleRate;
  const cr = Math.cos(w);
  const sr = Math.sin(w);
  let c = 1;
  let s = 0;
  const level = (t: number): number => {
    if (t < attackSec) return riseCos(t / attackSec);
    const u = t - attackSec < decaySec ? 1 - (t - attackSec) / decaySec : 0;
    return sustain + (1 - sustain) * u * u;
  };
  const releaseStart = level(gateSec);
  const inv = 1 / sampleRate;
  for (let i = 0; i < length; i += 1) {
    const t = i * inv;
    let env: number;
    if (t < gateSec) {
      env = level(t);
    } else {
      const u = 1 - (t - gateSec) / releaseSec;
      env = u > 0 ? releaseStart * u * u : 0;
    }
    const s2 = 2 * s * c;
    const c2 = 2 * c * c - 1;
    const s3 = s2 * c + c2 * s;
    out[i] = env * (0.8 * s + 0.22 * s2 + 0.09 * s3);
    const nc = c * cr - s * sr;
    s = s * cr + c * sr;
    c = nc;
  }
}

/** Soft low thump: a sine whose pitch drops quickly onto the note, with a short exponential decay. */
function synthesizeThump(freqHz: number, gateSec: number, sampleRate: number, out: Float32Array, length: number): void {
  const attackSec = 0.004;
  const releaseSec = BACKGROUND_RELEASE_SEC.pulse;
  const pitchDecay = Math.exp(-1 / (0.035 * sampleRate));
  const ampDecay = Math.exp(-1 / (0.12 * sampleRate));
  let sweep = 2.2;
  let amp = 1;
  let phase = 0;
  const inv = 1 / sampleRate;
  for (let i = 0; i < length; i += 1) {
    const t = i * inv;
    let env = t < attackSec ? riseCos(t / attackSec) * amp : amp;
    if (t >= gateSec) {
      const u = 1 - (t - gateSec) / releaseSec;
      env *= u > 0 ? u * u : 0;
    }
    out[i] = env * Math.sin(phase);
    phase += (TWO_PI * freqHz * (1 + sweep)) * inv;
    if (phase >= TWO_PI) phase -= TWO_PI;
    sweep *= pitchDecay;
    amp *= ampDecay;
  }
}

/** Plucked harp: bright partials that damp faster than the fundamental, a long natural decay. */
function synthesizeHarp(freqHz: number, gateSec: number, sampleRate: number, out: Float32Array, length: number): void {
  const attackSec = 0.004;
  const releaseSec = BACKGROUND_RELEASE_SEC.harp;
  const w = (TWO_PI * freqHz) / sampleRate;
  const cr = Math.cos(w);
  const sr = Math.sin(w);
  const nyquistGuard = sampleRate * 0.45;
  const w2 = freqHz * 2 < nyquistGuard ? 0.42 : 0;
  const w3 = freqHz * 3 < nyquistGuard ? 0.2 : 0;
  const w4 = freqHz * 4 < nyquistGuard ? 0.09 : 0;
  const ampDecay = Math.exp(-1 / (0.9 * sampleRate));
  const partialDecay = Math.exp(-3 / sampleRate);
  let c = 1;
  let s = 0;
  let amp = 1;
  let d = 1;
  const inv = 1 / sampleRate;
  for (let i = 0; i < length; i += 1) {
    const t = i * inv;
    let env = t < attackSec ? riseCos(t / attackSec) * amp : amp;
    if (t >= gateSec) {
      const u = 1 - (t - gateSec) / releaseSec;
      env *= u > 0 ? u * u : 0;
    }
    const s2 = 2 * s * c;
    const c2 = 2 * c * c - 1;
    const s3 = s2 * c + c2 * s;
    const s4 = 2 * s2 * c2;
    out[i] = env * (0.7 * s + w2 * d * s2 + w3 * d * d * s3 + w4 * d * d * d * s4);
    const nc = c * cr - s * sr;
    s = s * cr + c * sr;
    c = nc;
    amp *= ampDecay;
    d *= partialDecay;
  }
}

/** 32-bit FNV-1a hash of a string: the seed of a tide note's noise, so equal notes get equal noise. */
function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic PRNG (mulberry32): the tide's noise never uses Math.random. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Tide swell: seeded white noise through a resonant band-pass centred on a pitch of the scale, under a wave
 * envelope that rises from the chord change, crests and ebbs away, with a slow ripple.
 */
function synthesizeTide(
  freqHz: number,
  gateSec: number,
  sampleRate: number,
  seed: number,
  out: Float32Array,
  length: number,
): void {
  const random = mulberry32(seed);
  const totalSec = gateSec + BACKGROUND_RELEASE_SEC.tide;
  const crestSec = totalSec * 0.38;
  const q = 0.9;
  const w0 = (TWO_PI * Math.min(freqHz, sampleRate * 0.4)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w0)) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const rippleOmega = TWO_PI / 2.7;
  const inv = 1 / sampleRate;
  for (let i = 0; i < length; i += 1) {
    const t = i * inv;
    const x = random() * 2 - 1;
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    let env: number;
    if (t < crestSec) {
      env = riseCos(t / crestSec);
    } else if (t < totalSec) {
      const u = (t - crestSec) / (totalSec - crestSec);
      env = 0.5 + 0.5 * Math.cos(Math.PI * u);
    } else {
      env = 0;
    }
    out[i] = env * (0.85 + 0.15 * Math.sin(rippleOmega * t)) * y * 3.2;
  }
}

// ---- Note shapes, grouping and mixing ---------------------------------------------------------

/**
 * One distinct sound in the score: the notes that share it differ only in onset, gain and pan, so it is
 * synthesized once and mixed in at every onset (a loop or the long version repeats each note per cycle).
 */
interface NoteShape {
  readonly length: number;
  readonly synthesize: (out: Float32Array, length: number) => void;
  readonly occurrences: Array<{ readonly startSample: number; readonly gainL: number; readonly gainR: number }>;
  /** Background notes pass through the background bus's fades; planet notes do not. */
  readonly background: boolean;
}

function planetShapeKey(event: ScheduledNoteEvent): string {
  return `p|${event.planetId}|${event.kind}|${event.durationSec}|${event.frequencyHz}`;
}

function backgroundShapeKey(event: BackgroundNoteEvent): string {
  return `b|${event.voice}|${event.durationSec}|${event.frequencyHz}`;
}

function backgroundSynthesizer(
  event: BackgroundNoteEvent,
  key: string,
  sampleRate: number,
): (out: Float32Array, length: number) => void {
  const freq = Math.max(20, event.frequencyHz);
  const gate = Math.max(0.01, event.durationSec);
  switch (event.voice) {
    case "pad":
      return (out, length) => synthesizePad(freq, gate, sampleRate, out, length);
    case "bass":
      return (out, length) => synthesizeBass(freq, gate, sampleRate, out, length);
    case "pulse":
      return (out, length) => synthesizeThump(freq, gate, sampleRate, out, length);
    case "harp":
      return (out, length) => synthesizeHarp(freq, gate, sampleRate, out, length);
    case "tide":
      return (out, length) => synthesizeTide(freq, gate, sampleRate, hashSeed(key), out, length);
  }
}

function collectNoteShapes(score: BaseMusicalScore, sampleRate: number): NoteShape[] {
  const shapes = new Map<string, NoteShape>();

  for (const event of score.events) {
    const timbre = PLANET_TIMBRES[event.planetId];
    if (!timbre) continue;
    const key = planetShapeKey(event);
    let shape = shapes.get(key);
    if (!shape) {
      const { gateSec, releaseSec } = planetEnvelope(event, timbre);
      shape = {
        length: Math.ceil((gateSec + releaseSec) * sampleRate),
        synthesize: (out, length) => synthesizePlanetNote(event, timbre, sampleRate, out, length),
        occurrences: [],
        background: false,
      };
      shapes.set(key, shape);
    }
    const [gainL, gainR] = panGains(timbre.baseGain * clamp(event.velocity, 0, 1.5), event.pan);
    shape.occurrences.push({ startSample: Math.round(event.timeSec * sampleRate), gainL, gainR });
  }

  for (const event of score.backgroundEvents ?? []) {
    const key = backgroundShapeKey(event);
    let shape = shapes.get(key);
    if (!shape) {
      const gate = Math.max(0.01, event.durationSec);
      shape = {
        length: Math.ceil((gate + BACKGROUND_RELEASE_SEC[event.voice]) * sampleRate),
        synthesize: backgroundSynthesizer(event, key, sampleRate),
        occurrences: [],
        background: true,
      };
      shapes.set(key, shape);
    }
    const gain = BACKGROUND_BUS_GAIN * BACKGROUND_VOICE_GAIN[event.voice] * clamp(event.velocity, 0, 1.5);
    const [gainL, gainR] = panGains(gain, event.pan);
    shape.occurrences.push({ startSample: Math.round(event.timeSec * sampleRate), gainL, gainR });
  }

  return [...shapes.values()];
}

/** A stretch of the buffer where the background bus gain changes: gain = values[index - start]. */
interface BusFade {
  readonly start: number;
  readonly values: Float32Array;
}

function mixNote(
  samples: Float32Array,
  length: number,
  startSample: number,
  gainL: number,
  gainR: number,
  left: Float32Array,
  right: Float32Array,
  circular: boolean,
  fades: readonly BusFade[],
): void {
  const total = left.length;
  if (total === 0 || length <= 0) return;
  if (circular) {
    // Samples past the end continue at the start, so the buffer loops seamlessly.
    let idx = ((startSample % total) + total) % total;
    for (let j = 0; j < length; j += 1) {
      const v = samples[j];
      left[idx] += v * gainL;
      right[idx] += v * gainR;
      idx += 1;
      if (idx === total) idx = 0;
    }
    return;
  }
  const j0 = Math.max(0, -startSample);
  const j1 = Math.min(length, total - startSample);
  for (let j = j0; j < j1; j += 1) {
    const v = samples[j];
    left[startSample + j] += v * gainL;
    right[startSample + j] += v * gainR;
  }
  for (const fade of fades) {
    const from = Math.max(startSample + j0, fade.start);
    const to = Math.min(startSample + j1, fade.start + fade.values.length);
    for (let idx = from; idx < to; idx += 1) {
      const v = samples[idx - startSample] * (fade.values[idx - fade.start] - 1);
      left[idx] += v * gainL;
      right[idx] += v * gainR;
    }
  }
}

/** Fades of the background bus for `score`: out over the last beat of one cycle, in at the start of the long version. */
function backgroundFades(score: BaseMusicalScore, sampleRate: number, totalSamples: number): BusFade[] {
  const barSec = score.settings.cycleDurationSec / BARS_PER_CYCLE;
  if (score.form === "once") {
    const beatSamples = Math.min(totalSamples, Math.round((score.settings.cycleDurationSec / BEATS_PER_CYCLE) * sampleRate));
    const values = new Float32Array(beatSamples);
    for (let k = 0; k < beatSamples; k += 1) values[k] = 0.5 * (1 + Math.cos((Math.PI * (k + 1)) / beatSamples));
    return [{ start: totalSamples - beatSamples, values }];
  }
  if (score.form === "long") {
    const rampSamples = Math.min(totalSamples, Math.round(LONG_BACKGROUND_FADE_IN_BARS * barSec * sampleRate));
    const values = new Float32Array(rampSamples);
    for (let k = 0; k < rampSamples; k += 1) values[k] = riseCos(k / rampSamples);
    return [{ start: 0, values }];
  }
  return [];
}

/** Raised-cosine fade to silence over the last `fadeSec` of the buffer. */
function applyEndFade(left: Float32Array, right: Float32Array, fadeSec: number, sampleRate: number): void {
  const totalSamples = left.length;
  const fadeSamples = Math.min(totalSamples, Math.round(fadeSec * sampleRate));
  if (fadeSamples <= 0) return;
  const fadeStart = totalSamples - fadeSamples;
  for (let k = 0; k < fadeSamples; k += 1) {
    const fade = 0.5 * (1 + Math.cos((Math.PI * (k + 1)) / fadeSamples));
    const idx = fadeStart + k;
    left[idx] *= fade;
    right[idx] *= fade;
  }
}

/**
 * Deterministically render a musical score to stereo floating-point PCM in `[-1, 1]`.
 *
 * Planet and background notes are summed (the background through its bus gain and fades), then a stateless
 * per-sample `Math.tanh` soft limiter keeps simultaneous voices from hard-clipping. A loop is rendered
 * circularly with no end fade; one cycle ends with a 120 ms fade and the long version with a 4 s fade-out.
 */
export function renderScoreToPcm(
  score: BaseMusicalScore,
  sampleRate: number = DEFAULT_SAMPLE_RATE,
): RenderedPcm {
  const sr = resolveSampleRate(sampleRate);
  const durationSec = Math.max(0, score.durationSec);
  const totalSamples = Math.round(durationSec * sr);

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  if (totalSamples === 0) {
    return { sampleRate: sr, left, right, durationSec: 0 };
  }

  const circular = score.loop === true;
  const fades = circular ? [] : backgroundFades(score, sr, totalSamples);
  const shapes = collectNoteShapes(score, sr);

  let scratch = new Float32Array(0);
  for (const shape of shapes) {
    // A buffer that does not wrap never needs the part of a note past its end.
    let length = shape.length;
    if (!circular) {
      let needed = 0;
      for (const occ of shape.occurrences) needed = Math.max(needed, Math.min(shape.length, totalSamples - occ.startSample));
      length = needed;
    }
    if (length <= 0) continue;
    if (scratch.length < length) scratch = new Float32Array(length);
    shape.synthesize(scratch, length);
    for (const occ of shape.occurrences) {
      mixNote(scratch, length, occ.startSample, occ.gainL, occ.gainR, left, right, circular, shape.background ? fades : []);
    }
  }

  // Stateless per-sample warm tanh limiter (preserves exact zero silence).
  for (let i = 0; i < totalSamples; i += 1) {
    const l = left[i];
    const r = right[i];
    if (l !== 0) left[i] = MASTER_CEILING * Math.tanh(l * MASTER_DRIVE);
    if (r !== 0) right[i] = MASTER_CEILING * Math.tanh(r * MASTER_DRIVE);
  }

  if (score.form === "long") {
    applyEndFade(left, right, LONG_FADE_OUT_SEC, sr);
  } else if (!circular) {
    applyEndFade(left, right, END_FADE_OUT_SEC, sr);
  }

  return {
    sampleRate: sr,
    left,
    right,
    durationSec: totalSamples / sr,
  };
}
