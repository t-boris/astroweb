/**
 * Shared interface contract between the chart audio synthesis/playback engine and UI components.
 */
import type {
  BaseMusicalScore,
  PlanetMusicId,
  ScheduledAspectAccent,
} from "@astroweb/chart-core";

/** Visual overlay data drawn inside WheelSvg during single-chart or duet playback. */
export interface WheelMusicOverlayData {
  /** Beam angular offset from the left (9 o'clock) axis in counter-clockwise sweep direction, [0, 360]. */
  readonly beamOffsetDeg: number;
  /** Planets currently sounding on this ring. */
  readonly activePlanetIds: ReadonlySet<PlanetMusicId>;
  /** Currently flashing natal aspect accents on this ring. */
  readonly activeNatalAccents: readonly ScheduledAspectAccent[];
  /** Currently soloed planet (single-chart mode only), or null for ensemble. */
  readonly soloPlanetId?: PlanetMusicId | null;
  /** Optional accent tint color for the sweeping beam (defaults to gold #e8c969). */
  readonly beamColor?: string;
}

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

export type ChartMusicDownloadResult = Extract<DuetShareResult, { readonly method: "download" }>;

/** Progress and cancellation of preparing a chart music file. */
export interface ChartMusicFileProgressOptions {
  /** Called with the fraction done, from 0 to 1. */
  readonly onProgress?: (fraction: number) => void;
  /** Aborting it stops the work: the call rejects with an AbortError and nothing is saved or shared. */
  readonly signal?: AbortSignal;
}

export interface ChartMusicDownloadOptions extends ChartMusicFileProgressOptions {
  readonly fileName: string;
}

export interface ChartMusicShareOptions extends ChartMusicDownloadOptions {
  readonly title: string;
  readonly text: string;
}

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
