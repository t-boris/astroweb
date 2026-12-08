import { describe, expect, it, vi } from "vitest";
import {
  ALL_ASPECT_TYPES,
  BEATS_PER_CYCLE,
  DEFAULT_ASPECT_TYPES,
  FULL_CYCLE_DURATION_SEC,
  LONG_VERSION_CYCLES,
  MUSIC_BACKGROUND_IDS,
  PLANET_MUSIC_IDS,
  PLANET_TIMBRES,
  buildBackgroundSampleScore,
  buildDuetScore,
  buildPlanetSampleScore,
  buildSingleChartScore,
  type BaseMusicalScore,
  type MusicBackgroundStyleId,
  type ScheduledNoteEvent,
} from "@astroweb/chart-core";
import { loadFixtures } from "@astroweb/chart-core/test-fixtures";
import { DEFAULT_SAMPLE_RATE, LONG_FADE_OUT_SEC, renderScoreToPcm } from "@/lib/chartAudioSynth";
import {
  createChartAudioController,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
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

function pcmIdentical(a: RenderedPcm, b: RenderedPcm): boolean {
  return a.sampleRate === b.sampleRate && typedArraysIdentical(a.left, b.left) && typedArraysIdentical(a.right, b.right);
}

describe("chartAudioSynth: determinism, distinct timbres, and the whole cycle", () => {
  it("renders single and duet scores deterministically to identical PCM", () => {
    const single = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES));
    expect(pcmIdentical(renderScoreToPcm(single, 22050), renderScoreToPcm(single, 22050))).toBe(true);

    const duet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    expect(pcmIdentical(renderScoreToPcm(duet, 22050), renderScoreToPcm(duet, 22050))).toBe(true);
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
        settings: { cycleDurationSec: 24, scale: "lydian", background: "none" },
        form: "once",
        loop: false,
        durationSec: 1.0,
        fullCycleDurationSec: 24,
        planets: [],
        events: [note],
        accents: [],
        backgroundEvents: [],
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

  it("renders the whole 24-second duet cycle at 44.1 kHz stereo with non-zero RMS and zero end-click", () => {
    const duet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    const pcm = renderScoreToPcm(duet);

    expect(pcm.sampleRate).toBe(DEFAULT_SAMPLE_RATE);
    expect(pcm.durationSec).toBeCloseTo(FULL_CYCLE_DURATION_SEC, 6);
    expect(pcm.left.length).toBe(24 * DEFAULT_SAMPLE_RATE);
    expect(pcm.right.length).toBe(24 * DEFAULT_SAMPLE_RATE);
    expect(windowRms(pcm, 0, 24)).toBeGreaterThan(0.03);
    expect(maxAbsPeak(pcm)).toBeLessThanOrEqual(1);
    expect(Math.abs(pcm.left[pcm.left.length - 1])).toBe(0);
    expect(Math.abs(pcm.right[pcm.right.length - 1])).toBe(0);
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

describe("chartAudioSynth: REQ-002 the duet file holds the whole duet cycle that playback plays (DEC-008, DEC-009)", () => {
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
    const filePcm = renderScoreToPcm(fullDuet, playbackBuffer.sampleRate);

    expect(filePcm.left.length).toBe(playbackBuffer.length);
    expect(filePcm.left.length).toBe(Math.round(fullDuet.durationSec * playbackBuffer.sampleRate));
    expect(typedArraysIdentical(filePcm.left, playbackBuffer.getChannelData(0))).toBe(true);
    expect(typedArraysIdentical(filePcm.right, playbackBuffer.getChannelData(1))).toBe(true);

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

    const sharedPcm = renderScoreToPcm(fullDuet, sampleRate);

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

    // Advance to 17.4s and switch to a score shorter than that position -> the position wraps into it.
    env.advance(11.0); // 17.4s
    const shortScore = buildPlanetSampleScore("Venus");
    await controller.updateScore(shortScore);
    const wrapped = 17.4 % shortScore.durationSec;
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().durationSec).toBe(shortScore.durationSec);
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(wrapped, 5);
    expect(env.createdSources.at(-1)!.startedAt[0].offset).toBeCloseTo(wrapped, 5);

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

describe("chartAudioPlayer: endless play loops the buffer seamlessly (REQ-004, DEC-004)", () => {
  const loopScore = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES), {
    settings: { background: "cosmos" },
    form: "loop",
  });
  const onceScore = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES), {
    settings: { background: "cosmos" },
  });

  function makeController(env: ReturnType<typeof createFakeAudioEnv>) {
    return createChartAudioController({
      createAudioContext: () => env.audioContext,
      requestAnimationFrame: env.requestAnimationFrame,
      cancelAnimationFrame: env.cancelAnimationFrame,
    });
  }

  it("loops the source over the whole buffer and never finishes by itself", async () => {
    const env = createFakeAudioEnv("running");
    const controller = makeController(env);
    expect(loopScore.durationSec).toBe(2 * FULL_CYCLE_DURATION_SEC);

    await controller.play(loopScore);
    const source = env.createdSources[0];
    expect(source.loop).toBe(true);
    expect(source.loopStart).toBe(0);
    expect(source.loopEnd).toBeCloseTo(loopScore.durationSec, 6);
    expect(source.startedAt).toEqual([{ when: 0, offset: 0 }]);

    env.advance(30);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(30, 5);
    // Past the end of the buffer the position wraps instead of finishing.
    env.advance(25);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(7, 5);
    env.advance(48 * 3);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeGreaterThanOrEqual(0);
    expect(controller.getSnapshot().currentTimeSec).toBeLessThan(loopScore.durationSec);
    expect(source.stopCount).toBe(0);

    // Pause keeps the wrapped position; Play continues from it.
    controller.pause();
    expect(controller.getSnapshot().status).toBe("paused");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(7, 5);
    await controller.play(loopScore, controller.getSnapshot().currentTimeSec);
    expect(env.createdSources[1].startedAt[0].offset).toBeCloseTo(7, 5);
    expect(env.createdBuffers).toHaveLength(1);

    controller.stop();
    expect(controller.getSnapshot().currentTimeSec).toBe(0);
    controller.dispose();
  });

  it("does not loop a one-cycle score, which still finishes at its end", async () => {
    const env = createFakeAudioEnv("running");
    const controller = makeController(env);
    await controller.play(onceScore);
    expect(env.createdSources[0].loop).toBeUndefined();
    env.advance(FULL_CYCLE_DURATION_SEC + 0.5);
    expect(controller.getSnapshot().status).toBe("idle");
    controller.dispose();
  });

  it("keeps the playback position when repeat, background or scale change while playing", async () => {
    const env = createFakeAudioEnv("running");
    const controller = makeController(env);

    // Repeat on (two cycles) at 30 s -> repeat off (one cycle): the same place in the cycle, 6 s.
    await controller.play(loopScore);
    env.advance(30);
    await controller.updateScore(onceScore);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(6, 5);
    expect(env.createdSources.at(-1)!.startedAt[0].offset).toBeCloseTo(6, 5);
    expect(env.createdSources.at(-1)!.loop).toBeUndefined();

    // Repeat off at 10 s -> repeat on: continues at 10 s and loops from there.
    env.advance(4);
    await controller.updateScore(loopScore);
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(10, 5);
    expect(env.createdSources.at(-1)!.loop).toBe(true);

    // Another background (still looping two cycles) keeps the position in cycle B.
    env.advance(20);
    const pulseLoop = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES), {
      settings: { background: "pulse" },
      form: "loop",
    });
    await controller.updateScore(pulseLoop);
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(30, 5);

    // Background off while looping: one-cycle loop, the position wraps into it.
    const plainLoop = buildSingleChartScore(charts.A, new Set(DEFAULT_ASPECT_TYPES), { form: "loop" });
    expect(plainLoop.durationSec).toBe(FULL_CYCLE_DURATION_SEC);
    await controller.updateScore(plainLoop);
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(6, 5);

    // While paused the position is kept (wrapped) as well.
    env.advance(3);
    controller.pause();
    await controller.updateScore(loopScore);
    expect(controller.getSnapshot()).toMatchObject({ status: "paused", durationSec: loopScore.durationSec });
    expect(controller.getSnapshot().currentTimeSec).toBeCloseTo(9, 5);

    controller.dispose();
  });
});

/** Render with the planets removed: the background bus alone. */
function backgroundOnly(score: BaseMusicalScore): BaseMusicalScore {
  return { ...score, events: [] };
}

describe("chartAudioSynth: backgrounds, circular loops and the long version (REQ-003..REQ-005)", () => {
  const SR = 16000;
  const CYCLE = FULL_CYCLE_DURATION_SEC;
  const BEAT = CYCLE / BEATS_PER_CYCLE;
  const STYLES = MUSIC_BACKGROUND_IDS.filter((id): id is MusicBackgroundStyleId => id !== "none");
  const filters = new Set(DEFAULT_ASPECT_TYPES);

  function maxAbsDiff(a: Float32Array, aStart: number, b: Float32Array, bStart: number, count: number): number {
    let max = 0;
    for (let i = 0; i < count; i += 1) max = Math.max(max, Math.abs(a[aStart + i] - b[bStart + i]));
    return max;
  }

  /** Largest step between neighbouring samples inside [from, to). */
  function maxStep(samples: Float32Array, from: number, to: number): number {
    let max = 0;
    for (let i = from + 1; i < to; i += 1) max = Math.max(max, Math.abs(samples[i] - samples[i - 1]));
    return max;
  }

  it("keeps every background about 12 dB below the planets", () => {
    for (const chart of [charts.A, charts.B]) {
      const planetRms = windowRms(renderScoreToPcm(buildSingleChartScore(chart, filters), SR), 0, CYCLE);
      for (const background of STYLES) {
        const score = buildSingleChartScore(chart, filters, { settings: { background } });
        const bgRms = windowRms(renderScoreToPcm(backgroundOnly(score), SR), 0, CYCLE);
        const db = 20 * Math.log10(bgRms / planetRms);
        expect(db, `${background}: ${db.toFixed(1)} dB`).toBeGreaterThan(-15);
        expect(db, `${background}: ${db.toFixed(1)} dB`).toBeLessThan(-9.5);
        const mixed = renderScoreToPcm(score, SR);
        expect(maxAbsPeak(mixed)).toBeLessThanOrEqual(0.92);
        // The planets' entries still stand out of the mix.
        for (const planet of score.planets) {
          const t1 = Math.min(CYCLE, planet.onsetSec + 0.4);
          expect(windowRms(mixed, planet.onsetSec, t1), `${background} ${planet.planetId}`).toBeGreaterThan(
            windowRms(renderScoreToPcm(backgroundOnly(score), SR), planet.onsetSec, t1),
          );
        }
      }
    }
  });

  it("plays the background under a soloed planet", () => {
    const solo = buildSingleChartScore(charts.A, filters, { settings: { background: "tide" }, soloPlanetId: "Moon" });
    const pcm = renderScoreToPcm(solo, SR);
    const moon = solo.events[0];
    // Outside the Moon's note the background sounds instead of the former silence.
    expect(windowRms(pcm, 0, Math.max(0.5, moon.timeSec - 0.1))).toBeGreaterThan(0.004);
    expect(windowRms(pcm, moon.timeSec, moon.timeSec + 0.5)).toBeGreaterThan(windowRms(pcm, 0, 0.5));
  });

  it("renders every background sample audibly, without clipping, and never calls Math.random", () => {
    const random = vi.spyOn(Math, "random");
    for (const background of STYLES) {
      const sample = buildBackgroundSampleScore(background, "lydian");
      const pcm = renderScoreToPcm(sample, SR);
      expect(pcm.durationSec).toBeCloseTo(sample.durationSec, 3);
      expect(windowRms(pcm, 0, sample.durationSec), background).toBeGreaterThan(0.004);
      expect(maxAbsPeak(pcm)).toBeLessThanOrEqual(1);
      expect(pcmIdentical(renderScoreToPcm(sample, SR), pcm)).toBe(true);
    }
    const tideLong = buildSingleChartScore(charts.A, filters, { settings: { background: "tide" }, form: "long" });
    expect(pcmIdentical(renderScoreToPcm(tideLong, 8000), renderScoreToPcm(tideLong, 8000))).toBe(true);
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it("renders a loop circularly: it equals the steady middle of the long version, with no gap or click at the wrap", () => {
    for (const background of ["none", ...STYLES] as const) {
      const loop = buildSingleChartScore(charts.A, filters, { settings: { background }, form: "loop" });
      const long = buildSingleChartScore(charts.A, filters, { settings: { background }, form: "long" });
      const loopPcm = renderScoreToPcm(loop, SR);
      const longPcm = renderScoreToPcm(long, SR);
      const n = loopPcm.left.length;
      expect(n).toBe(Math.round(loop.durationSec * SR));
      // Cycles 2 and 3 of the long version (A, B) hear the same tails and lead-ins as the loop's A, B and wrap.
      const offset = Math.round(2 * CYCLE * SR);
      expect(maxAbsDiff(loopPcm.left, 0, longPcm.left, offset, n), background).toBeLessThan(1e-4);
      expect(maxAbsDiff(loopPcm.right, 0, longPcm.right, offset, n), background).toBeLessThan(1e-4);
      // The wrap is as smooth as the music around it: no end fade, no jump.
      const boundaryStep = Math.max(
        Math.abs(loopPcm.left[0] - loopPcm.left[n - 1]),
        Math.abs(loopPcm.right[0] - loopPcm.right[n - 1]),
      );
      expect(boundaryStep, background).toBeLessThan(0.05);
      expect(boundaryStep).toBeLessThanOrEqual(Math.max(maxStep(loopPcm.left, 0, n), 1e-6));
      expect(windowRms(loopPcm, loop.durationSec - 0.1, loop.durationSec)).toBeGreaterThan(0.001);
    }
  });

  it("carries a planet's tail past the end of a loop over to its start instead of cutting it", () => {
    const venus: ScheduledNoteEvent = {
      id: "main:A:Venus",
      kind: "main",
      chartSlot: "A",
      planetId: "Venus",
      timbreId: PLANET_TIMBRES.Venus.timbreId,
      timeSec: CYCLE - 0.4,
      durationSec: PLANET_TIMBRES.Venus.mainDurationSec,
      frequencyHz: 293.66,
      velocity: 0.85,
      pan: 0,
    };
    const base: BaseMusicalScore = {
      settings: { cycleDurationSec: CYCLE, scale: "lydian", background: "none" },
      form: "once",
      loop: false,
      durationSec: CYCLE,
      fullCycleDurationSec: CYCLE,
      planets: [],
      events: [venus],
      accents: [],
      backgroundEvents: [],
    };
    const once = renderScoreToPcm(base, SR);
    const loop = renderScoreToPcm({ ...base, form: "loop", loop: true }, SR);
    expect(windowRms(once, 0, 1)).toBe(0);
    expect(windowRms(loop, 0, 1)).toBeGreaterThan(0.02);
    expect(windowRms(loop, CYCLE - 0.4, CYCLE)).toBeCloseTo(windowRms(once, CYCLE - 0.4, CYCLE - 0.15), 1);
  });

  it("fades a one-cycle background over its last beat", () => {
    const score = buildSingleChartScore(charts.A, filters, { settings: { background: "cosmos" } });
    const pcm = renderScoreToPcm(backgroundOnly(score), SR);
    const beforeLastBeat = windowRms(pcm, CYCLE - 3 * BEAT, CYCLE - BEAT);
    const lastQuarterBeat = windowRms(pcm, CYCLE - BEAT / 4, CYCLE);
    expect(beforeLastBeat).toBeGreaterThan(0.004);
    expect(lastQuarterBeat).toBeLessThan(beforeLastBeat * 0.1);
    expect(Math.abs(pcm.left[pcm.left.length - 1])).toBe(0);
  });

  it("starts the long version's background softly and fades the whole piece out", () => {
    const long = buildSingleChartScore(charts.A, filters, { settings: { background: "cosmos" }, form: "long" });
    const loop = buildSingleChartScore(charts.A, filters, { settings: { background: "cosmos" }, form: "loop" });
    expect(long.durationSec).toBe(LONG_VERSION_CYCLES * CYCLE + 3);

    const longBg = renderScoreToPcm(backgroundOnly(long), SR);
    const loopBg = renderScoreToPcm(backgroundOnly(loop), SR);
    // The background enters over the first two bars: far quieter at first than where it is at full level.
    expect(windowRms(longBg, 0, 1)).toBeLessThan(windowRms(loopBg, 0, 1) * 0.3);
    expect(windowRms(longBg, 2 * CYCLE, 2 * CYCLE + 6)).toBeCloseTo(windowRms(loopBg, 0, 6), 3);

    const full = renderScoreToPcm(long, SR);
    expect(full.durationSec).toBeCloseTo(long.durationSec, 3);
    const end = full.durationSec;
    expect(windowRms(full, end - 1, end)).toBeLessThan(windowRms(full, end - LONG_FADE_OUT_SEC - 4, end - LONG_FADE_OUT_SEC) * 0.25);
    expect(Math.abs(full.left[full.left.length - 1])).toBe(0);
    expect(Math.abs(full.right[full.right.length - 1])).toBe(0);
  });
});

