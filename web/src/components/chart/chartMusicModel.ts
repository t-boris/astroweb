import { LONG_VERSION_CYCLES, type BaseMusicalScore, type ScoreForm, type suggestedBackground } from "@astroweb/chart-core";
import { chartMusicFileName, downloadChartMusic, shareOrDownloadChartMusic } from "@/lib/chartAudioMp3";

/**
 * Pure parts of the chart music panel (chart music REQ-003..REQ-005): time labels, the two download lengths and the
 * download flow, kept out of the components so they can be tested without a browser.
 */

/** The background that suits a chart (or a pair of charts) and the element behind it. */
export type BackgroundSuggestion = NonNullable<ReturnType<typeof suggestedBackground>>;

/** The lengths a file can have: one cycle or the long version. */
export type MusicDownloadForm = Extract<ScoreForm, "once" | "long">;
export const MUSIC_DOWNLOAD_FORMS: readonly MusicDownloadForm[] = ["once", "long"];

/** "m:ss"; anything that is not a finite positive number reads 0:00. */
export function formatMusicTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.floor(seconds + 1e-6);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Length of the file the listener chooses, from the length of one cycle (the long version also rings out). */
export function downloadLengthSec(cycleSec: number, form: MusicDownloadForm): number {
  return form === "long" ? cycleSec * LONG_VERSION_CYCLES : cycleSec;
}

/** Encoder progress (a fraction of 1) as a whole percentage in [0, 100]. */
export function progressPercent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.round(Math.min(1, Math.max(0, fraction)) * 100);
}

/** What the download control shows. */
export type MusicDownloadStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "preparing"; readonly form: MusicDownloadForm; readonly percent: number }
  | { readonly kind: "done"; readonly method: "share" | "download"; readonly fileName: string }
  | { readonly kind: "error" };

export const MUSIC_DOWNLOAD_IDLE: MusicDownloadStatus = { kind: "idle" };

export interface MusicDownloadRequest {
  /** The single chart's music or the duet: decides the file name. */
  readonly kind: "chart" | "duet";
  readonly form: MusicDownloadForm;
  /** Builds the score of the chosen length with the panel's current settings. */
  readonly build: () => BaseMusicalScore;
  /** The duet shares the file where the device can share files and downloads it elsewhere. */
  readonly share?: { readonly title: string; readonly text: string };
  /** Aborted when the panel goes away: nothing is reported after that. */
  readonly signal: AbortSignal;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

/**
 * Prepares the MP3 of the chosen length and saves or shares it, reporting each step through `onStatus`:
 * preparing with the encoder's progress, then done (shared or downloaded), back to idle when the listener closes the
 * share sheet, or error. Never throws.
 */
export async function runMusicDownload(
  request: MusicDownloadRequest,
  onStatus: (status: MusicDownloadStatus) => void,
): Promise<void> {
  const { kind, form, signal } = request;
  const report = (status: MusicDownloadStatus) => {
    if (!signal.aborted) onStatus(status);
  };
  const fileName = chartMusicFileName(kind, form);
  const onProgress = (fraction: number) => report({ kind: "preparing", form, percent: progressPercent(fraction) });
  report({ kind: "preparing", form, percent: 0 });
  try {
    const score = request.build();
    const result = request.share
      ? await shareOrDownloadChartMusic(score, { ...request.share, fileName, onProgress, signal })
      : await downloadChartMusic(score, { fileName, onProgress, signal });
    report(result.method === "canceled" ? MUSIC_DOWNLOAD_IDLE : { kind: "done", method: result.method, fileName: result.fileName });
  } catch (error) {
    if (signal.aborted) return;
    if (isAbortError(error)) {
      report(MUSIC_DOWNLOAD_IDLE);
      return;
    }
    console.error("Chart music download failed:", error);
    report({ kind: "error" });
  }
}
