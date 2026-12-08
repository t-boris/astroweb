/**
 * Web Audio playback controller for Play Your Natal Chart (REQ-001, REQ-002, DEC-002, DEC-008, DEC-009) and its
 * endless play (chart music backgrounds REQ-004, DEC-004): a "loop" score's buffer loops seamlessly until Stop
 * or Pause. The MP3 download and share live in `chartAudioMp3.ts`.
 */
import type { BaseMusicalScore } from "@astroweb/chart-core";
import type { ChartAudioController, PlaybackSnapshot } from "./chartAudioTypes";
import { DEFAULT_SAMPLE_RATE, renderScoreToPcm } from "./chartAudioSynth";

export { DEFAULT_SAMPLE_RATE, renderScoreToPcm };

/** Minimal stereo buffer surface required by the playback controller; `AudioBuffer` satisfies it. */
export interface AudioBufferLike {
  readonly sampleRate: number;
  readonly length: number;
  readonly duration: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/** Minimal buffer source surface required by the playback controller; `AudioBufferSourceNode` adapts to it. */
export interface AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null;
  onended: (() => void) | null;
  /** Loop the buffer between `loopStart` and `loopEnd` (seconds) until stopped. */
  loop?: boolean;
  loopStart?: number;
  loopEnd?: number;
  connect(destination: unknown): unknown;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
  disconnect(): void;
}

/** Minimal Web Audio context surface required by the playback controller, injectable for tests. */
export interface AudioContextLike {
  readonly state: "suspended" | "running" | "closed" | string;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: unknown;
  resume(): Promise<void>;
  close(): Promise<void>;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
}

/** Injectable browser services for `createChartAudioController`. */
export interface ChartAudioPlayerDeps {
  createAudioContext?: () => AudioContextLike | null;
  requestAnimationFrame?: (callback: (time: number) => void) => number;
  cancelAnimationFrame?: (handle: number) => void;
  /** Wall-clock milliseconds used when a browser keeps AudioContext suspended (e.g. background WebKit tab). */
  nowMs?: () => number;
  /** Maximum wait for AudioContext.resume() before continuing synchronously (ms). */
  resumeTimeoutMs?: number;
}

function defaultCreateAudioContext(): AudioContextLike | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  return {
    get state() {
      return ctx.state;
    },
    get currentTime() {
      return ctx.currentTime;
    },
    get sampleRate() {
      return ctx.sampleRate;
    },
    get destination() {
      return ctx.destination;
    },
    resume: () => ctx.resume(),
    close: () => ctx.close(),
    createBuffer: (channels, length, sampleRate) => ctx.createBuffer(channels, length, sampleRate),
    createBufferSource: () => {
      const source = ctx.createBufferSource();
      return {
        get buffer() {
          return source.buffer;
        },
        set buffer(buf: AudioBufferLike | null) {
          source.buffer = buf as AudioBuffer | null;
        },
        get onended() {
          return source.onended as (() => void) | null;
        },
        set onended(handler: (() => void) | null) {
          source.onended = handler;
        },
        get loop() {
          return source.loop;
        },
        set loop(value: boolean) {
          source.loop = value;
        },
        get loopStart() {
          return source.loopStart;
        },
        set loopStart(value: number) {
          source.loopStart = value;
        },
        get loopEnd() {
          return source.loopEnd;
        },
        set loopEnd(value: number) {
          source.loopEnd = value;
        },
        connect: (destination: unknown) => source.connect(destination as AudioNode),
        start: (when?: number, offset?: number) => source.start(when, offset),
        stop: (when?: number) => source.stop(when),
        disconnect: () => source.disconnect(),
      };
    },
  };
}

function defaultRequestAnimationFrame(callback: (time: number) => void): number {
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  if (!hidden && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    return window.requestAnimationFrame(callback);
  }
  return Number(setTimeout(() => callback(Date.now()), 33));
}

function defaultCancelAnimationFrame(handle: number): void {
  if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
    window.cancelAnimationFrame(handle);
  }
  clearTimeout(handle);
}

function defaultNowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

const DEFAULT_RESUME_TIMEOUT_MS = 120;

/** `value` wrapped into [0, period). */
function wrapPosition(value: number, period: number): number {
  if (!(period > 0)) return 0;
  const wrapped = value % period;
  return wrapped < 0 ? wrapped + period : wrapped;
}

/**
 * Where playback continues in `score` from position `timeSec` of the previous score: the same position, wrapped
 * into the new buffer when it is past its end (a loop of two cycles to one cycle keeps the place in the cycle).
 */
function carryPosition(timeSec: number, durationSec: number): number {
  if (!(durationSec > 0) || !Number.isFinite(timeSec)) return 0;
  const position = Math.max(0, timeSec);
  return position < durationSec ? position : wrapPosition(position, durationSec);
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

/**
 * Create a stateful Web Audio playback controller for single-chart and duet musical scores.
 *
 * SSR-safe (`typeof window === "undefined"` safe) and fully testable via injectable `deps`.
 */
export function createChartAudioController(deps: ChartAudioPlayerDeps = {}): ChartAudioController {
  const createAudioContext = deps.createAudioContext ?? defaultCreateAudioContext;
  const requestFrame = deps.requestAnimationFrame ?? defaultRequestAnimationFrame;
  const cancelFrame = deps.cancelAnimationFrame ?? defaultCancelAnimationFrame;
  const nowMs = deps.nowMs ?? defaultNowMs;
  const resumeTimeoutMs = deps.resumeTimeoutMs ?? DEFAULT_RESUME_TIMEOUT_MS;

  let ctx: AudioContextLike | null = null;
  let currentScore: BaseMusicalScore | null = null;
  let cachedScore: BaseMusicalScore | null = null;
  let cachedBuffer: AudioBufferLike | null = null;
  let activeSource: AudioBufferSourceNodeLike | null = null;
  let rafHandle: number | null = null;
  let playStartedAtCtxTime = 0;
  let playStartedAtWallMs = 0;
  let playStartOffsetSec = 0;
  /** Length of the buffer the active source plays. */
  let playDurationSec = 0;
  /** True while the active source loops a "loop" score: playback never finishes by itself. */
  let playingLoop = false;
  let inFlightPlayOffset: number | null = null;
  let playbackToken = 0;
  let disposed = false;

  let snapshot: PlaybackSnapshot = {
    status: "idle",
    currentTimeSec: 0,
    durationSec: 0,
    errorMessage: null,
  };

  const listeners = new Set<(next: PlaybackSnapshot) => void>();

  function emit(next: PlaybackSnapshot): void {
    snapshot = next;
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  function clearRaf(): void {
    if (rafHandle !== null) {
      cancelFrame(rafHandle);
      rafHandle = null;
    }
  }

  function stopActiveSource(): void {
    clearRaf();
    playingLoop = false;
    if (activeSource !== null) {
      const source = activeSource;
      activeSource = null;
      // Detach onended before stopping so manual pause/stop/restart does not emit a stale completion event.
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Ignore InvalidStateError when the source has already finished.
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors on already-disconnected nodes.
      }
    }
  }

  function computeCurrentTime(): number {
    if (snapshot.status !== "playing" || ctx === null) {
      return snapshot.currentTimeSec;
    }
    const ctxElapsed = Math.max(0, ctx.currentTime - playStartedAtCtxTime);
    const elapsed =
      ctx.state === "running"
        ? ctxElapsed
        : Math.max(ctxElapsed, Math.max(0, (nowMs() - playStartedAtWallMs) / 1000));
    if (playingLoop) {
      return wrapPosition(playStartOffsetSec + elapsed, playDurationSec);
    }
    return Math.min(playDurationSec, playStartOffsetSec + elapsed);
  }

  function ensureContext(): AudioContextLike {
    if (ctx !== null && ctx.state !== "closed") {
      return ctx;
    }
    const created = createAudioContext();
    if (created === null) {
      throw new Error("Web Audio playback is not available in this browser.");
    }
    ctx = created;
    return created;
  }

  function getOrRenderBuffer(audioCtx: AudioContextLike, score: BaseMusicalScore): AudioBufferLike {
    if (
      cachedBuffer !== null &&
      cachedScore === score &&
      cachedBuffer.sampleRate === audioCtx.sampleRate
    ) {
      return cachedBuffer;
    }
    const pcm = renderScoreToPcm(score, audioCtx.sampleRate);
    const frameCount = Math.max(1, pcm.left.length);
    const buffer = audioCtx.createBuffer(2, frameCount, pcm.sampleRate);
    if (pcm.left.length > 0) {
      buffer.getChannelData(0).set(pcm.left);
      buffer.getChannelData(1).set(pcm.right);
    }
    cachedScore = score;
    cachedBuffer = buffer;
    return buffer;
  }

  function finishCycle(durationSec: number): void {
    stopActiveSource();
    emit({
      status: "idle",
      currentTimeSec: 0,
      durationSec,
      errorMessage: null,
    });
  }

  function scheduleTick(token: number, durationSec: number): void {
    clearRaf();
    rafHandle = requestFrame(() => {
      rafHandle = null;
      if (disposed || token !== playbackToken || snapshot.status !== "playing") {
        return;
      }
      const currentTimeSec = computeCurrentTime();
      if (!playingLoop && currentTimeSec >= durationSec) {
        finishCycle(durationSec);
        return;
      }
      emit({
        status: "playing",
        currentTimeSec,
        durationSec,
        errorMessage: null,
      });
      scheduleTick(token, durationSec);
    });
  }

  async function play(score: BaseMusicalScore, startTimeSec = 0): Promise<void> {
    if (disposed) return;

    const token = ++playbackToken;
    stopActiveSource();
    currentScore = score;

    const durationSec = Math.max(0, score.durationSec);
    const safeStart = Number.isFinite(startTimeSec) ? startTimeSec : 0;
    const loop = score.loop === true;
    // A loop starts anywhere in its buffer; one pass starts no later than its end.
    const offset = loop ? wrapPosition(safeStart, durationSec) : Math.max(0, Math.min(durationSec, safeStart));

    if (durationSec <= 0 || offset >= durationSec) {
      inFlightPlayOffset = null;
      emit({
        status: "idle",
        currentTimeSec: 0,
        durationSec,
        errorMessage: null,
      });
      return;
    }

    inFlightPlayOffset = offset;

    try {
      const audioCtx = ensureContext();
      // Invoke resume() and start() synchronously within the user gesture so iOS/macOS Safari
      // unlocks Web Audio on the first tap and never hangs on a suspended background AudioContext.
      const resumePromise = audioCtx.state === "suspended" ? audioCtx.resume() : null;
      const buffer = getOrRenderBuffer(audioCtx, score);
      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      if (loop) {
        // The buffer is rendered circularly, so looping it has no gap and no click (DEC-004).
        source.loop = true;
        source.loopStart = 0;
        source.loopEnd = buffer.length / buffer.sampleRate;
      }
      source.connect(audioCtx.destination);

      playStartOffsetSec = offset;
      playDurationSec = durationSec;
      playStartedAtCtxTime = audioCtx.currentTime;
      playStartedAtWallMs = nowMs();
      activeSource = source;
      playingLoop = loop;
      inFlightPlayOffset = null;

      source.onended = () => {
        if (disposed || token !== playbackToken || activeSource !== source) {
          return;
        }
        finishCycle(durationSec);
      };

      source.start(0, offset);

      if (resumePromise !== null) {
        let timerId: ReturnType<typeof setTimeout> | null = null;
        // Keep a catch handler attached so a late rejection after timeout never goes unhandled.
        const guardedResume = resumePromise.then(
          () => ({ ok: true as const }),
          (err: unknown) => ({ ok: false as const, err }),
        );
        const settled = await Promise.race([
          guardedResume,
          new Promise<{ ok: true; timedOut: true }>((resolve) => {
            timerId = setTimeout(() => resolve({ ok: true, timedOut: true }), resumeTimeoutMs);
          }),
        ]);
        if (timerId !== null) clearTimeout(timerId);
        if (disposed || token !== playbackToken) {
          return;
        }
        if (!settled.ok) {
          throw settled.err;
        }
        playStartedAtCtxTime = audioCtx.currentTime;
        playStartedAtWallMs = nowMs();
      }

      emit({
        status: "playing",
        currentTimeSec: offset,
        durationSec,
        errorMessage: null,
      });

      scheduleTick(token, durationSec);
    } catch (error) {
      inFlightPlayOffset = null;
      stopActiveSource();
      if (disposed || token !== playbackToken) {
        return;
      }
      emit({
        status: "error",
        currentTimeSec: 0,
        durationSec,
        errorMessage: formatErrorMessage(error, "Unable to start chart audio playback."),
      });
    }
  }

  function pause(): void {
    if (disposed) return;
    if (snapshot.status !== "playing" && inFlightPlayOffset === null) return;

    const pausedAt = inFlightPlayOffset !== null ? inFlightPlayOffset : computeCurrentTime();
    const durationSec = currentScore?.durationSec ?? snapshot.durationSec;
    inFlightPlayOffset = null;
    playbackToken += 1;
    stopActiveSource();

    emit({
      status: "paused",
      currentTimeSec: pausedAt,
      durationSec,
      errorMessage: null,
    });
  }

  function stop(): void {
    if (disposed) return;
    inFlightPlayOffset = null;
    playbackToken += 1;
    stopActiveSource();

    emit({
      status: "idle",
      currentTimeSec: 0,
      durationSec: currentScore?.durationSec ?? snapshot.durationSec,
      errorMessage: null,
    });
  }

  async function updateScore(score: BaseMusicalScore): Promise<void> {
    if (disposed) return;

    const wasPlaying = snapshot.status === "playing" || inFlightPlayOffset !== null;
    const currentPos =
      inFlightPlayOffset !== null
        ? inFlightPlayOffset
        : wasPlaying
          ? computeCurrentTime()
          : snapshot.currentTimeSec;

    currentScore = score;
    if (cachedScore !== score) {
      cachedScore = null;
      cachedBuffer = null;
    }

    const durationSec = Math.max(0, score.durationSec);
    // Keep the position (wrapped into the new buffer): switching repeat, background or scale never jumps.
    const nextPos = carryPosition(currentPos, durationSec);

    if (wasPlaying) {
      if (durationSec <= 0) {
        stop();
        return;
      }
      await play(score, nextPos);
      return;
    }

    if (snapshot.status === "paused") {
      emit({
        status: "paused",
        currentTimeSec: nextPos,
        durationSec,
        errorMessage: null,
      });
      return;
    }

    emit({
      status: snapshot.status,
      currentTimeSec: snapshot.status === "idle" ? 0 : nextPos,
      durationSec,
      errorMessage: snapshot.errorMessage,
    });
  }

  function subscribe(listener: (next: PlaybackSnapshot) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getSnapshot(): PlaybackSnapshot {
    return snapshot;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    inFlightPlayOffset = null;
    playbackToken += 1;
    stopActiveSource();
    listeners.clear();
    cachedScore = null;
    cachedBuffer = null;
    const audioCtx = ctx;
    ctx = null;
    if (audioCtx !== null && audioCtx.state !== "closed") {
      void audioCtx.close().catch(() => {});
    }
  }

  return {
    play,
    pause,
    stop,
    updateScore,
    subscribe,
    getSnapshot,
    dispose,
  };
}
