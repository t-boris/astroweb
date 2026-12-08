import { describe, expect, it, vi } from "vitest";
import {
  ALL_ASPECT_TYPES,
  DEFAULT_ASPECT_TYPES,
  FULL_CYCLE_DURATION_SEC,
  PLANET_MUSIC_IDS,
  PLANET_TIMBRES,
  buildDuetScore,
  buildPlanetSampleScore,
  buildSingleChartScore,
  type BaseMusicalScore,
  type ScheduledNoteEvent,
} from "@astroweb/chart-core";
import { loadFixtures } from "@astroweb/chart-core/test-fixtures";
import {
  DEFAULT_SAMPLE_RATE,
  DUET_AUDIO_FILENAME,
  encodeWavPcm16,
  parseWavHeader,
  renderDuetWav,
  renderScoreToPcm,
} from "@/lib/chartAudioSynth";
import {
  AUDIO_BLOB_URL_LIFETIME_MS,
  createChartAudioController,
  shareOrDownloadDuetAudio,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type DuetShareDeps,
} from "@/lib/chartAudioPlayer";
import type { PlaybackSnapshot, RenderedPcm } from "@/lib/chartAudioTypes";

const { charts } = loadFixtures();

function windowRms(pcm: RenderedPcm, startSec: number, endSec: number): number {
  const sr = pcm.sampleRate;
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const i1 = Math.min(pcm.left.length, Math.ceil(endSec * sr));
  if (i1 <= i0) return 0;
  let sumSq = 0;
  for (let i = i0; i < i1; i += 1) {
    sumSq += pcm.left[i] * pcm.left[i] + pcm.right[i] * pcm.right[i];
  }
  return Math.sqrt(sumSq / ((i1 - i0) * 2));
}

function windowDiffRms(a: RenderedPcm, b: RenderedPcm, startSec: number, endSec: number): number {
  const sr = a.sampleRate;
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const i1 = Math.min(a.left.length, b.left.length, Math.ceil(endSec * sr));
  if (i1 <= i0) return 0;
  let sumSq = 0;
  for (let i = i0; i < i1; i += 1) {
    const dl = a.left[i] - b.left[i];
    const dr = a.right[i] - b.right[i];
    sumSq += dl * dl + dr * dr;
  }
  return Math.sqrt(sumSq / ((i1 - i0) * 2));
}

function maxAbsPeak(pcm: RenderedPcm): number {
  let peak = 0;
  for (let i = 0; i < pcm.left.length; i += 1) {
    const al = Math.abs(pcm.left[i]);
    const ar = Math.abs(pcm.right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  return peak;
}

function typedArraysIdentical(
  a: Uint8Array | Int16Array | Float32Array,
  b: Uint8Array | Int16Array | Float32Array,
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

describe("chartAudioSynth: determinism, distinct timbres, and WAV validity", () => {
  it("renders single and duet scores deterministically to byte-identical WAV bytes", () => {
    const single = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES));
    const singleWav1 = encodeWavPcm16(renderScoreToPcm(single, 22050));
    const singleWav2 = encodeWavPcm16(renderScoreToPcm(single, 22050));
    expect(typedArraysIdentical(singleWav2, singleWav1)).toBe(true);

    const duet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    const duetWav1 = renderDuetWav(duet, 22050);
    const duetWav2 = renderDuetWav(duet, 22050);
    expect(typedArraysIdentical(duetWav2.wavBytes, duetWav1.wavBytes)).toBe(true);
  });

  it("synthesizes 10 distinct, non-silent planet timbres without clipping", () => {
    const sampleRate = 16000;
    const signatures: string[] = [];

    for (const planetId of PLANET_MUSIC_IDS) {
      const timbre = PLANET_TIMBRES[planetId];
      const note: ScheduledNoteEvent = {
        id: `test:${planetId}`,
        kind: "main",
        chartSlot: "A",
        planetId,
        timbreId: timbre.timbreId,
        timeSec: 0,
        durationSec: 0.6,
        frequencyHz: 261.63,
        velocity: 0.85,
        pan: 0,
      };
      const score: BaseMusicalScore = {
        settings: { cycleDurationSec: 24, scale: "lydian" },
        durationSec: 1.0,
        fullCycleDurationSec: 24,
        planets: [],
        events: [note],
        accents: [],
      };
      const pcm = renderScoreToPcm(score, sampleRate);
      expect(windowRms(pcm, 0, 0.8), planetId).toBeGreaterThan(0.02);
      expect(maxAbsPeak(pcm), planetId).toBeLessThanOrEqual(1.0);

      // Build a coarse waveform fingerprint across early, middle, and late slices.
      const fingerprint = [
        windowRms(pcm, 0.0, 0.05).toFixed(4),
        windowRms(pcm, 0.05, 0.25).toFixed(4),
        windowRms(pcm, 0.25, 0.6).toFixed(4),
        pcm.left[Math.round(0.08 * sampleRate)].toFixed(4),
      ].join("|");
      signatures.push(fingerprint);
    }

    expect(new Set(signatures).size).toBe(PLANET_MUSIC_IDS.length);
  });

  it("produces a valid 44.1kHz 16-bit stereo RIFF/WAVE file of the whole 24-second cycle with non-zero RMS and zero end-click", () => {
    const duet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    const result = renderDuetWav(duet);

    expect(result.durationSec).toBeCloseTo(FULL_CYCLE_DURATION_SEC, 3);
    expect(result.blob.type).toBe("audio/wav");
    expect(result.blob.size).toBe(result.wavBytes.byteLength);

    const header = parseWavHeader(result.wavBytes);
    expect(header.riff).toBe("RIFF");
    expect(header.wave).toBe("WAVE");
    expect(header.channels).toBe(2);
    expect(header.sampleRate).toBe(DEFAULT_SAMPLE_RATE);
    expect(header.bitsPerSample).toBe(16);
    expect(header.durationSec).toBeCloseTo(24.0, 3);
    // 24 s x 44100 frames/s x 2 channels x 2 bytes + 44-byte header.
    expect(header.dataBytes).toBe(24 * DEFAULT_SAMPLE_RATE * 4);
    expect(result.wavBytes.byteLength).toBe(44 + header.dataBytes);
    expect(result.wavBytes.byteLength).toBe(4_233_644);

    // Compute RMS across decoded PCM16 samples and verify non-zero energy and zero final frame.
    const view = new DataView(
      result.wavBytes.buffer,
      result.wavBytes.byteOffset,
      result.wavBytes.byteLength,
    );
    const numFrames = header.dataBytes / 4;
    let sumSq = 0;
    for (let i = 0; i < numFrames; i += 1) {
      const l = view.getInt16(44 + i * 4, true) / 32767;
      const r = view.getInt16(44 + i * 4 + 2, true) / 32767;
      sumSq += l * l + r * r;
    }
    const rms = Math.sqrt(sumSq / (numFrames * 2));
    expect(rms).toBeGreaterThan(0.03);

    const lastL = view.getInt16(44 + (numFrames - 1) * 4, true);
    const lastR = view.getInt16(44 + (numFrames - 1) * 4 + 2, true);
    expect(lastL).toBe(0);
    expect(lastR).toBe(0);
  });
});

describe("chartAudioSynth: REQ-001 audio verification (onsets, aspect toggles, solo isolation)", () => {
  const TEST_SR = 22050;

  it("places audible energy peaks at planet main onset timestamps", () => {
    const score = buildSingleChartScore(charts.A, new Set());
    const pcm = renderScoreToPcm(score, TEST_SR);

    expect(maxAbsPeak(pcm)).toBeLessThanOrEqual(1.0);
    for (const planet of score.planets) {
      const onsetWindowEnd = Math.min(score.durationSec, planet.onsetSec + 0.45);
      const energy = windowRms(pcm, planet.onsetSec, onsetWindowEnd);
      expect(energy, `planet ${planet.planetId} at t=${planet.onsetSec}`).toBeGreaterThan(0.02);
    }
  });

  it("removes aspect accent energy at the later onset when disabled while preserving main onset audio", () => {
    const enabledScore = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES));
    const extraAccent = enabledScore.accents.find((a) => a.extraTrigger);
    expect(extraAccent).toBeDefined();

    const disabledFilters = new Set(
      DEFAULT_ASPECT_TYPES.filter((type) => type !== extraAccent!.aspectType),
    );
    const disabledScore = buildSingleChartScore(charts.A, disabledFilters);
    const reenabledScore = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES));

    const enabledPcm = renderScoreToPcm(enabledScore, TEST_SR);
    const disabledPcm = renderScoreToPcm(disabledScore, TEST_SR);
    const reenabledPcm = renderScoreToPcm(reenabledScore, TEST_SR);

    // At the disabled aspect's later onset, the difference signal has clear non-zero accent energy.
    const t0 = extraAccent!.accentTimeSec;
    const t1 = Math.min(enabledScore.durationSec, t0 + 0.35);
    expect(windowDiffRms(enabledPcm, disabledPcm, t0, t1)).toBeGreaterThan(0.01);

    // Yet the later planet's own main onset audio remains clearly audible with the aspect disabled.
    expect(windowRms(disabledPcm, t0, t1)).toBeGreaterThan(0.02);

    // Re-enabling restores sample-identical audio.
    expect(typedArraysIdentical(reenabledPcm.left, enabledPcm.left)).toBe(true);
    expect(typedArraysIdentical(reenabledPcm.right, enabledPcm.right)).toBe(true);
  });

  it("isolates non-silent audio ONLY around the solo planet onset and exact silence elsewhere", () => {
    const soloPlanetId = "Moon";
    const soloScore = buildSingleChartScore(charts.A, new Set(ALL_ASPECT_TYPES), {
      soloPlanetId,
    });
    const pcm = renderScoreToPcm(soloScore, TEST_SR);

    expect(soloScore.events).toHaveLength(1);
    const moonMain = soloScore.events[0];
    const timbre = PLANET_TIMBRES[soloPlanetId];

    // Strong audio right after the solo planet's onset.
    expect(
      windowRms(pcm, moonMain.timeSec, Math.min(soloScore.durationSec, moonMain.timeSec + 0.5)),
    ).toBeGreaterThan(0.03);

    // Exact zero silence strictly outside the solo planet's [startSample, endSample) window.
    const startSample = Math.round(moonMain.timeSec * TEST_SR);
    const endSample = Math.min(
      pcm.left.length,
      startSample + Math.ceil((moonMain.durationSec + timbre.releaseSec) * TEST_SR),
    );
    expect(startSample).toBeGreaterThan(0);

    let maxBefore = 0;
    for (let i = 0; i < startSample; i += 1) {
      maxBefore = Math.max(maxBefore, Math.abs(pcm.left[i]), Math.abs(pcm.right[i]));
    }
    let maxAfter = 0;
    for (let i = endSample; i < pcm.left.length; i += 1) {
      maxAfter = Math.max(maxAfter, Math.abs(pcm.left[i]), Math.abs(pcm.right[i]));
    }
    expect(maxBefore).toBe(0);
    expect(maxAfter).toBe(0);
  });
});

/** Decode the interleaved 16-bit stereo frames of an encoded WAV into separate channel arrays. */
function decodeWavPcm16(bytes: Uint8Array): { left: Int16Array; right: Int16Array } {
  const header = parseWavHeader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numFrames = header.dataBytes / 4;
  const left = new Int16Array(numFrames);
  const right = new Int16Array(numFrames);
  for (let i = 0; i < numFrames; i += 1) {
    left[i] = view.getInt16(44 + i * 4, true);
    right[i] = view.getInt16(44 + i * 4 + 2, true);
  }
  return { left, right };
}

function quantizePcm16(samples: Float32Array): Int16Array {
  return Int16Array.from(samples, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767) || 0);
}

describe("chartAudioSynth: REQ-002 the shared WAV holds the whole duet cycle that playback plays (DEC-008, DEC-009)", () => {
  it("encodes every sample of full duet playback from 0:00 to the end of the cycle, fade included", () => {
    const sampleRate = 22050;
    const fullDuet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    const playbackPcm = renderScoreToPcm(fullDuet, sampleRate);
    const sharedWav = renderDuetWav(fullDuet, sampleRate);

    const header = parseWavHeader(sharedWav.wavBytes);
    expect(header.sampleRate).toBe(sampleRate);
    expect(header.durationSec).toBeCloseTo(fullDuet.durationSec, 6);
    expect(sharedWav.durationSec).toBeCloseTo(fullDuet.durationSec, 6);

    const decoded = decodeWavPcm16(sharedWav.wavBytes);
    expect(decoded.left.length).toBe(Math.round(fullDuet.durationSec * sampleRate));
    expect(decoded.left.length).toBe(playbackPcm.left.length);
    expect(typedArraysIdentical(decoded.left, quantizePcm16(playbackPcm.left))).toBe(true);
    expect(typedArraysIdentical(decoded.right, quantizePcm16(playbackPcm.right))).toBe(true);
  });

  it("matches the audio buffer the playback controller loads for the duet, sample for sample", async () => {
    const env = createFakeAudioEnv("running");
    const controller = createChartAudioController({
      createAudioContext: () => env.audioContext,
      requestAnimationFrame: env.requestAnimationFrame,
      cancelAnimationFrame: env.cancelAnimationFrame,
    });
    const fullDuet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));

    await controller.play(fullDuet);
    expect(env.createdSources[0].startedAt).toEqual([{ when: 0, offset: 0 }]);
    expect(controller.getSnapshot().durationSec).toBe(fullDuet.durationSec);

    const playbackBuffer = env.createdBuffers[0];
    const sharedWav = renderDuetWav(fullDuet, playbackBuffer.sampleRate);
    const decoded = decodeWavPcm16(sharedWav.wavBytes);

    expect(decoded.left.length).toBe(playbackBuffer.length);
    expect(typedArraysIdentical(decoded.left, quantizePcm16(playbackBuffer.getChannelData(0)))).toBe(true);
    expect(typedArraysIdentical(decoded.right, quantizePcm16(playbackBuffer.getChannelData(1)))).toBe(true);

    controller.dispose();
  });

  // Renders the whole cycle once per aspect type (11 renders), so it gets a longer timeout than the 5 s default.
  it("sounds every eligible natal and cross-chart accent at its playback timestamp over the whole cycle", { timeout: 30_000 }, () => {
    const sampleRate = 16000;
    const fullDuet = buildDuetScore(charts.A, charts.B, new Set(ALL_ASPECT_TYPES));
    const triggered = fullDuet.accents.filter((a) => a.extraTrigger);

    // Accents after the former 15-second limit exist and are covered, in both natal and cross-chart scopes.
    expect(triggered.some((a) => a.scope === "cross-chart" && a.accentTimeSec >= 15)).toBe(true);
    expect(triggered.some((a) => a.scope !== "cross-chart" && a.accentTimeSec >= 15)).toBe(true);

    const decoded = decodeWavPcm16(renderDuetWav(fullDuet, sampleRate).wavBytes);
    const sharedPcm: RenderedPcm = {
      sampleRate,
      left: Float32Array.from(decoded.left, (v) => v / 32767),
      right: Float32Array.from(decoded.right, (v) => v / 32767),
      durationSec: decoded.left.length / sampleRate,
    };

    const withoutTypePcm = new Map<string, RenderedPcm>();
    for (const accent of triggered) {
      // Without this accent's aspect type, the shared audio differs exactly where full playback sounds the accent.
      let withoutPcm = withoutTypePcm.get(accent.aspectType);
      if (!withoutPcm) {
        const withoutType = buildDuetScore(
          charts.A,
          charts.B,
          new Set(ALL_ASPECT_TYPES.filter((type) => type !== accent.aspectType)),
        );
        withoutPcm = renderScoreToPcm(withoutType, sampleRate);
        withoutTypePcm.set(accent.aspectType, withoutPcm);
      }
      const t0 = accent.accentTimeSec;
      const t1 = Math.min(fullDuet.durationSec, t0 + 0.2);
      expect(windowDiffRms(sharedPcm, withoutPcm, t0, t1), accent.key).toBeGreaterThan(0.01);
      // Nothing of that accent sounds in the shared audio before its timestamp.
      const firstOfType = Math.min(
        ...fullDuet.events.filter((e) => e.aspectType === accent.aspectType).map((e) => e.timeSec),
      );
      expect(windowDiffRms(sharedPcm, withoutPcm, 0, firstOfType), accent.key).toBeLessThan(1e-4);
    }
  });

  it("removes cross-chart and natal accent energy when an aspect type is disabled in duet mode", () => {
    const sampleRate = 22050;
    const fullDuet = buildDuetScore(charts.A, charts.B, new Set(ALL_ASPECT_TYPES));
    const crossAccent = fullDuet.accents.find(
      (a) => a.scope === "cross-chart" && a.extraTrigger && a.accentTimeSec >= 15,
    );
    expect(crossAccent).toBeDefined();

    const filteredDuet = buildDuetScore(
      charts.A,
      charts.B,
      new Set(ALL_ASPECT_TYPES.filter((type) => type !== crossAccent!.aspectType)),
    );
    const fullPcm = renderScoreToPcm(fullDuet, sampleRate);
    const filteredPcm = renderScoreToPcm(filteredDuet, sampleRate);

    const t0 = crossAccent!.accentTimeSec;
    expect(windowDiffRms(fullPcm, filteredPcm, t0, t0 + 0.35)).toBeGreaterThan(0.01);
    expect(windowRms(filteredPcm, t0, t0 + 0.35)).toBeGreaterThan(0.02);
  });
});

describe("chartAudioPlayer: shareOrDownloadDuetAudio sharing and download fallback", () => {
  const duetScore = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
  const baseOptions = {
    title: "Natal Duet",
    text: "Listen to our natal chart duet.",
  };

  function makeFakeShareDeps(overrides: Partial<DuetShareDeps> = {}) {
    const calls = {
      sharedFiles: [] as Array<{ file: File; title: string; text: string }>,
      createdBlobs: [] as Blob[],
      downloaded: [] as Array<{ url: string; fileName: string }>,
      revoked: [] as string[],
      deferred: [] as Array<{ callback: () => void; ms: number }>,
    };
    const deps: DuetShareDeps = {
      canShareFiles: () => false,
      shareFile: async (file, title, text) => {
        calls.sharedFiles.push({ file, title, text });
      },
      createObjectURL: (blob) => {
        calls.createdBlobs.push(blob);
        return "blob:duet-wav-url";
      },
      revokeObjectURL: (url) => {
        calls.revoked.push(url);
      },
      defer: (callback, ms) => {
        calls.deferred.push({ callback, ms });
      },
      download: (url, fileName) => {
        calls.downloaded.push({ url, fileName });
      },
      ...overrides,
    };
    return { deps, calls };
  }

  it("names the attachment natal-duet.wav, with no mention of 15 seconds", () => {
    expect(DUET_AUDIO_FILENAME).toBe("natal-duet.wav");
    expect(DUET_AUDIO_FILENAME).not.toMatch(/15/);
  });

  it("shares a valid audio/wav File of the whole duet cycle via the Web Share API when supported", async () => {
    const { deps, calls } = makeFakeShareDeps({
      canShareFiles: () => true,
    });

    const result = await shareOrDownloadDuetAudio(duetScore, baseOptions, deps);

    expect(result).toEqual({ method: "share", fileName: DUET_AUDIO_FILENAME });
    expect(calls.sharedFiles).toHaveLength(1);
    expect(calls.downloaded).toHaveLength(0);

    const { file, title, text } = calls.sharedFiles[0];
    expect(title).toBe(baseOptions.title);
    expect(text).toBe(baseOptions.text);
    expect(file.name).toBe(DUET_AUDIO_FILENAME);
    expect(file.type).toBe("audio/wav");

    const bytes = new Uint8Array(await file.arrayBuffer());
    const header = parseWavHeader(bytes);
    expect(header.riff).toBe("RIFF");
    expect(header.wave).toBe("WAVE");
    expect(header.durationSec).toBeCloseTo(duetScore.durationSec, 3);
    expect(header.durationSec).toBeCloseTo(24.0, 3);
    // The shared file is byte-identical to the whole-cycle render.
    expect(typedArraysIdentical(bytes, renderDuetWav(duetScore).wavBytes)).toBe(true);
  });

  it("returns canceled cleanly on AbortError without triggering download fallback", async () => {
    const abortError = Object.assign(new Error("User canceled share"), { name: "AbortError" });
    const { deps, calls } = makeFakeShareDeps({
      canShareFiles: () => true,
      shareFile: async () => {
        throw abortError;
      },
    });

    const result = await shareOrDownloadDuetAudio(duetScore, baseOptions, deps);

    expect(result).toEqual({ method: "canceled" });
    expect(calls.downloaded).toHaveLength(0);
    expect(calls.revoked).toHaveLength(0);
  });

  it("falls back to downloading the WAV attachment on non-abort share errors", async () => {
    const notAllowedError = Object.assign(new Error("Share blocked by desktop browser"), {
      name: "NotAllowedError",
    });
    const { deps, calls } = makeFakeShareDeps({
      canShareFiles: () => true,
      shareFile: async () => {
        throw notAllowedError;
      },
    });

    const result = await shareOrDownloadDuetAudio(
      duetScore,
      { ...baseOptions, fileName: "custom-duet.wav" },
      deps,
    );

    expect(result).toEqual({ method: "download", fileName: "custom-duet.wav" });
    expect(calls.downloaded).toEqual([{ url: "blob:duet-wav-url", fileName: "custom-duet.wav" }]);
    expect(calls.revoked).toEqual([]);
    expect(calls.deferred).toHaveLength(1);
    expect(calls.deferred[0].ms).toBe(AUDIO_BLOB_URL_LIFETIME_MS);
  });

  it("downloads directly and revokes the blob URL after 60 seconds when file sharing is unavailable", async () => {
    const { deps, calls } = makeFakeShareDeps({
      canShareFiles: () => false,
    });

    const result = await shareOrDownloadDuetAudio(duetScore, baseOptions, deps);

    expect(result).toEqual({ method: "download", fileName: DUET_AUDIO_FILENAME });
    expect(calls.createdBlobs).toHaveLength(1);
    expect(calls.createdBlobs[0].type).toBe("audio/wav");
    // The downloaded attachment holds the whole 24-second cycle as well.
    const downloadedHeader = parseWavHeader(new Uint8Array(await calls.createdBlobs[0].arrayBuffer()));
    expect(downloadedHeader.durationSec).toBeCloseTo(24.0, 3);
    expect(calls.downloaded).toEqual([
      { url: "blob:duet-wav-url", fileName: DUET_AUDIO_FILENAME },
    ]);
    // Blob URL remains valid during download start and is revoked after 60_000 ms.
    expect(calls.revoked).toEqual([]);
    expect(calls.deferred).toHaveLength(1);
    expect(calls.deferred[0].ms).toBe(60_000);
    calls.deferred[0].callback();
    expect(calls.revoked).toEqual(["blob:duet-wav-url"]);
  });

  it("revokes the blob URL immediately when triggering the download click throws", async () => {
    const { deps, calls } = makeFakeShareDeps({
      canShareFiles: () => false,
      download: () => {
        throw new Error("download blocked");
      },
    });

    await expect(shareOrDownloadDuetAudio(duetScore, baseOptions, deps)).rejects.toThrow(
      "download blocked",
    );
    expect(calls.revoked).toEqual(["blob:duet-wav-url"]);
    expect(calls.deferred).toEqual([]);
  });
});

interface FakeSourceRecord extends AudioBufferSourceNodeLike {
  startedAt: Array<{ when?: number; offset?: number }>;
  stopCount: number;
  disconnectCount: number;
  connectedTo: unknown[];
}

function createFakeAudioEnv(initialState: "suspended" | "running" = "suspended") {
  let ctxTime = 0;
  let state: string = initialState;
  let resumeCount = 0;
  let closeCount = 0;
  const createdBuffers: AudioBufferLike[] = [];
  const createdSources: FakeSourceRecord[] = [];
  const destination = { kind: "fake-destination" };

  const rafQueue = new Map<number, (time: number) => void>();
  let nextRafId = 1;
  const canceledRafIds: number[] = [];

  const audioContext: AudioContextLike = {
    get state() {
      return state;
    },
    get currentTime() {
      return ctxTime;
    },
    sampleRate: 16000,
    destination,
    resume: async () => {
      resumeCount += 1;
      state = "running";
    },
    close: async () => {
      closeCount += 1;
      state = "closed";
    },
    createBuffer: (numberOfChannels, length, sampleRate) => {
      const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
      const buf: AudioBufferLike = {
        sampleRate,
        length,
        duration: length / sampleRate,
        numberOfChannels,
        getChannelData: (channel) => channels[channel],
      };
      createdBuffers.push(buf);
      return buf;
    },
    createBufferSource: () => {
      const source: FakeSourceRecord = {
        buffer: null,
        onended: null,
        startedAt: [],
        stopCount: 0,
        disconnectCount: 0,
        connectedTo: [],
        connect(dest) {
          source.connectedTo.push(dest);
          return dest;
        },
        start(when, offset) {
          source.startedAt.push({ when, offset });
        },
        stop() {
          source.stopCount += 1;
        },
        disconnect() {
          source.disconnectCount += 1;
        },
      };
      createdSources.push(source);
      return source;
    },
  };

  function flushNextFrame(): void {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) {
      cb(ctxTime * 1000);
    }
  }

  return {
    audioContext,
    createdBuffers,
    createdSources,
    canceledRafIds,
    rafQueue,
    get resumeCount() {
      return resumeCount;
    },
    get closeCount() {
      return closeCount;
    },
    setTime(sec: number) {
      ctxTime = sec;
    },
    advance(deltaSec: number) {
      ctxTime += deltaSec;
      flushNextFrame();
    },
    requestAnimationFrame(cb: (time: number) => void) {
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id: number) {
      canceledRafIds.push(id);
      rafQueue.delete(id);
    },
  };
}

describe("chartAudioPlayer: createChartAudioController lifecycle", () => {
  const singleScore = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES));

  it("plays, resumes suspended AudioContext, tracks progress via RAF, pauses, resumes, and stops", async () => {
    const env = createFakeAudioEnv("suspended");
    const controller = createChartAudioController({
      createAudioContext: () => env.audioContext,
      requestAnimationFrame: env.requestAnimationFrame,
      cancelAnimationFrame: env.cancelAnimationFrame,
    });

    const snapshots: PlaybackSnapshot[] = [];
    const unsubscribe = controller.subscribe((s) => snapshots.push(s));

    expect(controller.getSnapshot()).toEqual({
      status: "idle",
      currentTimeSec: 0,
      durationSec: 0,
      errorMessage: null,
    });

    await controller.play(singleScore);

    expect(env.resumeCount).toBe(1);
    expect(env.createdBuffers).toHaveLength(1);
    expect(env.createdBuffers[0].numberOfChannels).toBe(2);
    expect(env.createdBuffers[0].sampleRate).toBe(16000);
    expect(env.createdSources).toHaveLength(1);
    expect(env.createdSources[0].connectedTo).toEqual([env.audioContext.destination]);
    expect(env.createdSources[0].startedAt).toEqual([{ when: 0, offset: 0 }]);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().durationSec).toBe(singleScore.durationSec);

    // Advance playback time and tick animation frame.
    env.advance(3.5);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(3.5, 5);

    // Pause preserves exact currentTimeSec and stops active source.
    env.setTime(5.25);
    controller.pause();
    expect(controller.getSnapshot()).toEqual({
      status: "paused",
      currentTimeSec: 5.25,
      durationSec: singleScore.durationSec,
      errorMessage: null,
    });
    expect(env.createdSources[0].stopCount).toBe(1);
    expect(env.rafQueue.size).toBe(0);

    // Resume from paused offset reuses the rendered buffer for the same score.
    await controller.play(singleScore, controller.getSnapshot().currentTimeSec);
    expect(env.createdBuffers).toHaveLength(1);
    expect(env.createdSources).toHaveLength(2);
    expect(env.createdSources[1].startedAt).toEqual([{ when: 0, offset: 5.25 }]);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(5.25, 5);

    // Advance 2 more seconds from resume point -> 7.25s.
    env.advance(2.0);
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(7.25, 5);

    // Stop resets to idle at 0.
    controller.stop();
    expect(controller.getSnapshot()).toEqual({
      status: "idle",
      currentTimeSec: 0,
      durationSec: singleScore.durationSec,
      errorMessage: null,
    });
    expect(env.createdSources[1].stopCount).toBe(1);
    expect(snapshots.length).toBeGreaterThanOrEqual(5);

    unsubscribe();
    controller.dispose();
    expect(env.closeCount).toBe(1);
  });

  it("seamlessly restarts from the current clamped timestamp when updateScore is called while playing", async () => {
    const env = createFakeAudioEnv("running");
    const controller = createChartAudioController({
      createAudioContext: () => env.audioContext,
      requestAnimationFrame: env.requestAnimationFrame,
      cancelAnimationFrame: env.cancelAnimationFrame,
    });

    await controller.play(singleScore, 0);
    env.advance(6.4);
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(6.4, 5);

    // Toggle solo mode while playing: renders a fresh buffer and restarts at 6.4s.
    const soloScore = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES), {
      soloPlanetId: "Venus",
    });
    await controller.updateScore(soloScore);

    expect(env.createdBuffers).toHaveLength(2);
    expect(env.createdSources).toHaveLength(2);
    expect(env.createdSources[0].stopCount).toBe(1);
    expect(env.createdSources[1].startedAt).toEqual([{ when: 0, offset: 6.4 }]);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(6.4, 5);

    // Advance to 17.4s and switch to a score shorter than that position -> clamped cleanly to idle at 0.
    env.advance(11.0); // 17.4s
    const shortScore = buildPlanetSampleScore("Venus");
    await controller.updateScore(shortScore);
    expect(controller.getSnapshot()).toEqual({
      status: "idle",
      currentTimeSec: 0,
      durationSec: shortScore.durationSec,
      errorMessage: null,
    });

    controller.dispose();
  });

  it("transitions cleanly to idle at 0 when the cycle finishes via onended or RAF boundary", async () => {
    const env = createFakeAudioEnv("running");
    const controller = createChartAudioController({
      createAudioContext: () => env.audioContext,
      requestAnimationFrame: env.requestAnimationFrame,
      cancelAnimationFrame: env.cancelAnimationFrame,
    });

    // Completion via source.onended
    await controller.play(singleScore, 20);
    expect(controller.getSnapshot().status).toBe("playing");
    env.createdSources[0].onended?.();
    expect(controller.getSnapshot()).toEqual({
      status: "idle",
      currentTimeSec: 0,
      durationSec: singleScore.durationSec,
      errorMessage: null,
    });
    expect(env.rafQueue.size).toBe(0);

    // Completion via RAF advancing past durationSec
    await controller.play(singleScore, 22);
    env.advance(2.5);
    expect(controller.getSnapshot()).toEqual({
      status: "idle",
      currentTimeSec: 0,
      durationSec: singleScore.durationSec,
      errorMessage: null,
    });
    expect(env.rafQueue.size).toBe(0);

    controller.dispose();
  });

  it("reports an error state cleanly instead of crashing when AudioContext is unavailable or throws", async () => {
    const unavailableController = createChartAudioController({
      createAudioContext: () => null,
    });
    await unavailableController.play(singleScore);
    expect(unavailableController.getSnapshot().status).toBe("error");
    expect(unavailableController.getSnapshot().errorMessage).toBeTruthy();

    const throwingController = createChartAudioController({
      createAudioContext: () => {
        throw new Error("Audio device denied");
      },
    });
    const listener = vi.fn();
    throwingController.subscribe(listener);
    await throwingController.play(singleScore);
    expect(throwingController.getSnapshot()).toEqual({
      status: "error",
      currentTimeSec: 0,
      durationSec: singleScore.durationSec,
      errorMessage: "Audio device denied",
    });
    expect(listener).toHaveBeenCalledTimes(1);

    unavailableController.dispose();
    throwingController.dispose();
  });

  it("does not hang when AudioContext.resume() stays pending in a suspended WebKit/background tab", async () => {
    const env = createFakeAudioEnv("suspended");
    // Simulate a WebKit background tab whose AudioContext.resume() never resolves while hidden.
    const neverResolvingCtx: AudioContextLike = {
      ...env.audioContext,
      get state() {
        return "suspended";
      },
      get currentTime() {
        return 0;
      },
      resume: () => new Promise<void>(() => {}),
    };
    let wallMs = 1000;
    const controller = createChartAudioController({
      createAudioContext: () => neverResolvingCtx,
      requestAnimationFrame: env.requestAnimationFrame,
      cancelAnimationFrame: env.cancelAnimationFrame,
      nowMs: () => wallMs,
      resumeTimeoutMs: 10,
    });

    await controller.play(singleScore, 0);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(env.createdSources).toHaveLength(1);
    expect(env.createdSources[0].startedAt).toEqual([{ when: 0, offset: 0 }]);

    // Wall-clock fallback advances the sweeping beam smoothly even while AudioContext stays suspended.
    wallMs += 2500;
    env.advance(0);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(2.5, 3);

    controller.stop();
    controller.dispose();
  });

  it("reports an error state cleanly if AudioContext.resume() rejects", async () => {
    const env = createFakeAudioEnv("suspended");
    const rejectingCtx: AudioContextLike = {
      ...env.audioContext,
      get state() {
        return "suspended";
      },
      resume: async () => {
        throw new Error("Autoplay blocked");
      },
    };
    const controller = createChartAudioController({
      createAudioContext: () => rejectingCtx,
      requestAnimationFrame: env.requestAnimationFrame,
      cancelAnimationFrame: env.cancelAnimationFrame,
      resumeTimeoutMs: 50,
    });

    await controller.play(singleScore, 0);
    expect(controller.getSnapshot().status).toBe("error");
    expect(controller.getSnapshot().errorMessage).toBe("Autoplay blocked");

    controller.dispose();
  });
});
