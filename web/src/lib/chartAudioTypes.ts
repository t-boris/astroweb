/**
 * Shared interface contract between the chart audio synthesis/playback engine and UI components.
 */
import type { BaseMusicalScore, DuetMusicalScore } from "@astroweb/chart-core";

export type AudioPlaybackStatus = "idle" | "playing" | "paused" | "error";

export interface PlaybackSnapshot {
  readonly status: AudioPlaybackStatus;
  readonly currentTimeSec: number;
  readonly durationSec: number;
  readonly errorMessage: string | null;
}

export interface RenderedPcm {
  readonly sampleRate: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly durationSec: number;
}

export type DuetShareResult =
  | { readonly method: "share"; readonly fileName: string }
  | { readonly method: "download"; readonly fileName: string }
  | { readonly method: "canceled" };

export interface ChartAudioController {
  /** Start playing `score` from `startTimeSec` (default 0). */
  play(score: BaseMusicalScore, startTimeSec?: number): Promise<void>;
  /** Pause at the current playback time. */
  pause(): void;
  /** Stop playback and reset current time to 0. */
  stop(): void;
  /** Replace the score seamlessly while preserving playback position if currently playing. */
  updateScore(score: BaseMusicalScore): Promise<void>;
  /** Subscribe to playback state/progress frames. Returns unsubscribe function. */
  subscribe(listener: (snapshot: PlaybackSnapshot) => void): () => void;
  /** Current snapshot. */
  getSnapshot(): PlaybackSnapshot;
  /** Release AudioContext & animation frames. */
  dispose(): void;
}

export interface DuetShareOptions {
  readonly title: string;
  readonly text: string;
  readonly fileName?: string;
}

export type ShareDuetExcerptFn = (
  duetScore: DuetMusicalScore,
  options: DuetShareOptions,
) => Promise<DuetShareResult>;
