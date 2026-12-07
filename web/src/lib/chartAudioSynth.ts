/**
 * Pure deterministic stereo PCM synthesizer and 16-bit WAV encoder for Play Your Natal Chart.
 *
 * Synthesizes every ScheduledNoteEvent from `@astroweb/chart-core` using its planet's distinct
 * timbre specification (`PLANET_TIMBRES`), with zero browser dependencies so identical scores
 * produce byte-for-byte identical PCM and WAV output across web playback, 15s duet preview,
 * standalone 15s WAV export, and Node unit tests (DEC-002, DEC-005, DEC-008).
 */
import {
  DUET_EXCERPT_DURATION_SEC,
  PLANET_TIMBRES,
  sliceScoreToExcerpt,
  type BaseMusicalScore,
  type DuetMusicalScore,
  type PlanetTimbreSpec,
  type ScheduledNoteEvent,
  type SynthesisWaveform,
} from "@astroweb/chart-core";
import type { RenderedPcm } from "./chartAudioTypes";

/** Standard CD-quality stereo sample rate used for WAV synthesis and fallback playback. */
export const DEFAULT_SAMPLE_RATE = 44100;

/** Default filename for the standalone 15-second duet WAV attachment (DEC-002, DEC-005). */
export const DUET_EXCERPT_FILENAME = "natal-duet-15s.wav";

/** Gentle fade-out duration applied at the very end of a rendered buffer to prevent clicks. */
export const END_FADE_OUT_SEC = 0.12;

const TWO_PI = Math.PI * 2;
const MASTER_DRIVE = 1.35;
const MASTER_CEILING = 0.92;
const WAV_HEADER_BYTES = 44;
const STEREO_CHANNELS = 2;
const PCM16_BITS_PER_SAMPLE = 16;

export interface ParsedWavHeader {
  readonly riff: string;
  readonly wave: string;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly dataBytes: number;
  readonly durationSec: number;
}

export interface RenderedDuetExcerptWav {
  readonly wavBytes: Uint8Array<ArrayBuffer>;
  readonly blob: Blob;
  readonly excerptScore: DuetMusicalScore;
  readonly durationSec: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function resolveSampleRate(sampleRate?: number): number {
  if (typeof sampleRate === "number" && Number.isFinite(sampleRate) && sampleRate >= 8000) {
    return Math.round(sampleRate);
  }
  return DEFAULT_SAMPLE_RATE;
}

/**
 * Smooth C1 ADSR curve prior to Note Off (`localT < gateSec`).
 * Strictly independent of `gateSec` so slicing a full duet score to its opening 15 seconds
 * produces sample-identical audio prior to the final excerpt fade-out (DEC-005, DEC-008).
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

function synthesizeNoteIntoBuffers(
  event: ScheduledNoteEvent,
  timbre: PlanetTimbreSpec,
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  totalSamples: number,
): void {
  const startSample = Math.round(event.timeSec * sampleRate);
  if (startSample >= totalSamples) return;

  const isAccent = event.kind === "aspect-accent";
  const gateSec = Math.max(0.01, event.durationSec);
  const attackSec = isAccent ? Math.min(timbre.attackSec, 0.045) : timbre.attackSec;
  const decaySec = isAccent ? Math.min(timbre.decaySec, 0.22) : timbre.decaySec;
  const releaseSec = isAccent ? timbre.releaseSec * 0.6 : timbre.releaseSec;

  const noteTotalSec = gateSec + releaseSec;
  const loopStart = Math.max(0, startSample);
  const loopEnd = Math.min(totalSamples, startSample + Math.ceil(noteTotalSec * sampleRate));
  if (loopStart >= loopEnd) return;

  const baseFreq = Math.max(20, event.frequencyHz);
  const nyquistGuard = sampleRate * 0.45;
  const [w1, w2, w3, w4, w5] = buildHarmonicWeights(timbre, baseFreq, sampleRate);

  const releaseStartLevel = adsrBeforeRelease(gateSec, attackSec, decaySec, timbre.sustainLevel);

  // Equal-power stereo panning from [-1, 1].
  const pan = clamp(event.pan, -1, 1);
  const panAngle = ((pan + 1) * 0.5) * (Math.PI * 0.5);
  const voiceGain = timbre.baseGain * clamp(event.velocity, 0, 1.5);
  const gainL = voiceGain * Math.cos(panAngle);
  const gainR = voiceGain * Math.sin(panAngle);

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

  // If the note started before sample 0, advance phase deterministically to loopStart.
  if (loopStart > startSample) {
    const skipped = loopStart - startSample;
    carrierPhase = (skipped * basePhaseInc) % TWO_PI;
    if (hasFm) modPhase = (skipped * modPhaseInc) % TWO_PI;
    if (waveform === "organ") {
      subPhase = (skipped * basePhaseInc * 0.5) % TWO_PI;
      chorusPhase = (skipped * basePhaseInc * 1.003) % TWO_PI;
    }
  }

  for (let i = loopStart; i < loopEnd; i += 1) {
    const localT = (i - startSample) * invSampleRate;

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

      const scaled = sample * env;
      left[i] += scaled * gainL;
      right[i] += scaled * gainR;
    }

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

/**
 * Deterministically render a musical score to stereo floating-point PCM in `[-1, 1]`.
 *
 * Uses stateless per-sample `Math.tanh` soft limiting so simultaneous voices never hard-clip,
 * and applies a gentle 120ms cosine fade-out at the very end of `score.durationSec`.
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

  for (const event of score.events) {
    const timbre = PLANET_TIMBRES[event.planetId];
    if (!timbre) continue;
    synthesizeNoteIntoBuffers(event, timbre, left, right, sr, totalSamples);
  }

  // Stateless per-sample warm tanh limiter (preserves exact zero silence and excerpt sample parity).
  for (let i = 0; i < totalSamples; i += 1) {
    const l = left[i];
    const r = right[i];
    if (l !== 0) left[i] = MASTER_CEILING * Math.tanh(l * MASTER_DRIVE);
    if (r !== 0) right[i] = MASTER_CEILING * Math.tanh(r * MASTER_DRIVE);
  }

  // Gentle 120ms cosine fade-out at the tail to prevent abrupt end clicks.
  const fadeSamples = Math.min(totalSamples, Math.round(END_FADE_OUT_SEC * sr));
  if (fadeSamples > 0) {
    const fadeStart = totalSamples - fadeSamples;
    for (let k = 0; k < fadeSamples; k += 1) {
      const fade = 0.5 * (1 + Math.cos((Math.PI * (k + 1)) / fadeSamples));
      const idx = fadeStart + k;
      left[idx] *= fade;
      right[idx] *= fade;
    }
  }

  return {
    sampleRate: sr,
    left,
    right,
    durationSec: totalSamples / sr,
  };
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function floatToPcm16(sample: number): number {
  const clamped = clamp(sample, -1, 1);
  return Math.round(clamped * 32767) || 0;
}

/**
 * Encode stereo floating-point PCM into a standard 44-byte RIFF/WAVE 16-bit little-endian byte array.
 */
export function encodeWavPcm16(pcm: RenderedPcm): Uint8Array<ArrayBuffer> {
  const numFrames = Math.min(pcm.left.length, pcm.right.length);
  const sampleRate = resolveSampleRate(pcm.sampleRate);
  const bytesPerSample = PCM16_BITS_PER_SAMPLE / 8;
  const blockAlign = STEREO_CHANNELS * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = numFrames * blockAlign;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // Linear PCM format
  view.setUint16(22, STEREO_CHANNELS, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, PCM16_BITS_PER_SAMPLE, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = WAV_HEADER_BYTES;
  for (let i = 0; i < numFrames; i += 1) {
    view.setInt16(offset, floatToPcm16(pcm.left[i]), true);
    view.setInt16(offset + 2, floatToPcm16(pcm.right[i]), true);
    offset += 4;
  }

  return new Uint8Array(buffer);
}

/**
 * Render the fixed opening 15-second duet excerpt to a standalone WAV file (DEC-002, DEC-005, DEC-008).
 *
 * Always slices `duetScore` to `[0, DUET_EXCERPT_DURATION_SEC)` with no path to export longer
 * clips or non-zero start offsets.
 */
export function renderDuetExcerptWav(
  duetScore: DuetMusicalScore,
  sampleRate: number = DEFAULT_SAMPLE_RATE,
): RenderedDuetExcerptWav {
  const excerptScore = sliceScoreToExcerpt(duetScore, DUET_EXCERPT_DURATION_SEC);
  const pcm = renderScoreToPcm(excerptScore, sampleRate);
  const wavBytes = encodeWavPcm16(pcm);
  const blob = new Blob([wavBytes], { type: "audio/wav" });

  return {
    wavBytes,
    blob,
    excerptScore,
    durationSec: pcm.durationSec,
  };
}

/** Parse the 44-byte RIFF/WAVE header of an encoded WAV byte array for verification and tests. */
export function parseWavHeader(bytes: Uint8Array): ParsedWavHeader {
  if (bytes.byteLength < WAV_HEADER_BYTES) {
    throw new Error(`WAV buffer too short: expected at least ${WAV_HEADER_BYTES} bytes, got ${bytes.byteLength}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);
  const bytesPerFrame = channels * (bitsPerSample / 8);
  const durationSec = bytesPerFrame > 0 && sampleRate > 0 ? dataBytes / (sampleRate * bytesPerFrame) : 0;

  return {
    riff,
    wave,
    channels,
    sampleRate,
    bitsPerSample,
    dataBytes,
    durationSec,
  };
}
