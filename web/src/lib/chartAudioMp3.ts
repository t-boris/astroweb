/**
 * MP3 files of the chart music and the duet (chart music backgrounds REQ-005, DEC-003, DEC-005).
 *
 * The score is rendered with the same synthesizer as playback, so the file holds exactly what is set, and
 * encoded in the browser at 192 kbps stereo 44.1 kHz. The encoder (`@breezystack/lamejs`, LGPL-3.0, used
 * unmodified) is loaded on demand when a file is prepared, so it lands in its own chunk and stays out of the
 * main bundle; it is used only through `encodeMp3`, so it can be swapped. Encoding runs in chunks and yields
 * to the event loop, reporting progress and honouring an AbortSignal.
 */
import type { BaseMusicalScore } from "@astroweb/chart-core";
import type {
  ChartMusicDownloadOptions,
  ChartMusicDownloadResult,
  ChartMusicFileProgressOptions,
  ChartMusicShareOptions,
  DuetShareResult,
  RenderedPcm,
} from "./chartAudioTypes";
import { DEFAULT_SAMPLE_RATE, renderScoreToPcm } from "./chartAudioSynth";

export const MP3_BITRATE_KBPS = 192;
export const MP3_MIME_TYPE = "audio/mpeg";

/** How long a downloaded file's blob URL stays valid before revocation (matches rasterize.ts). */
export const AUDIO_BLOB_URL_LIFETIME_MS = 60_000;

/** Samples per channel in one MP3 frame (MPEG-1 Layer III). */
const MP3_FRAME_SAMPLES = 1152;

/** Samples per channel handed to the encoder at a time: 16 frames, about 0.42 s of audio. */
const ENCODE_CHUNK_SAMPLES = MP3_FRAME_SAMPLES * 16;

/** Longest stretch of encoding work between two yields to the event loop, in milliseconds. */
const ENCODE_YIELD_BUDGET_MS = 250;

/** Share of the reported progress taken by rendering the score; encoding fills the rest. */
const RENDER_PROGRESS_SHARE = 0.15;

export type ChartMusicFileKind = "chart" | "duet";
export type ChartMusicFileForm = "once" | "long";

/** Generic file names (no profile names): natal-chart-music(-long).mp3 and natal-duet(-long).mp3. */
export function chartMusicFileName(kind: ChartMusicFileKind, form: ChartMusicFileForm): string {
  const base = kind === "duet" ? "natal-duet" : "natal-chart-music";
  return form === "long" ? `${base}-long.mp3` : `${base}.mp3`;
}

/** Injectable browser services for `downloadChartMusic` and `shareOrDownloadChartMusic`. */
export interface ChartMusicFileDeps {
  canShareFiles?: (file: File) => boolean;
  shareFile?: (file: File, title: string, text: string) => Promise<void>;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  defer?: (callback: () => void, ms: number) => void;
  download?: (url: string, fileName: string) => void;
}

function abortError(): DOMException {
  return new DOMException("Preparing the chart music file was canceled.", "AbortError");
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError();
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

/**
 * Let the browser paint and handle input. A MessageChannel message is not throttled in a background tab the
 * way a timer is, so a file keeps being prepared while the listener looks at another tab.
 */
function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel === "function") {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Convert `count` float samples from `offset` to 16-bit PCM in `out`. */
function toPcm16(samples: Float32Array, offset: number, count: number, out: Int16Array): void {
  for (let i = 0; i < count; i += 1) {
    const v = samples[offset + i];
    const clamped = v < -1 ? -1 : v > 1 ? 1 : v;
    out[i] = Math.round(clamped * 32767);
  }
}

/** The encoder returns signed bytes; the file is the same bytes read as unsigned. */
function asBytes(chunk: ArrayBufferView): Uint8Array<ArrayBuffer> {
  return new Uint8Array(chunk.buffer as ArrayBuffer, chunk.byteOffset, chunk.byteLength);
}

/**
 * Encode stereo PCM as an MP3 file (192 kbps, at the PCM's sample rate: 44.1 kHz for the download).
 * Loads the encoder on first use, encodes in chunks of whole MP3 frames, yields to the event loop about every
 * 0.25 s of work, reports progress in [0, 1] and rejects with an AbortError once `signal` is aborted.
 */
export async function encodeMp3(pcm: RenderedPcm, options: ChartMusicFileProgressOptions = {}): Promise<Blob> {
  const { onProgress, signal } = options;
  throwIfAborted(signal);
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  throwIfAborted(signal);

  const total = Math.min(pcm.left.length, pcm.right.length);
  const encoder = new Mp3Encoder(2, pcm.sampleRate, MP3_BITRATE_KBPS);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const left16 = new Int16Array(ENCODE_CHUNK_SAMPLES);
  const right16 = new Int16Array(ENCODE_CHUNK_SAMPLES);
  onProgress?.(0);

  let sliceStart = nowMs();
  for (let offset = 0; offset < total; offset += ENCODE_CHUNK_SAMPLES) {
    throwIfAborted(signal);
    const count = Math.min(ENCODE_CHUNK_SAMPLES, total - offset);
    toPcm16(pcm.left, offset, count, left16);
    toPcm16(pcm.right, offset, count, right16);
    const chunk = encoder.encodeBuffer(left16.subarray(0, count), right16.subarray(0, count));
    if (chunk.length > 0) parts.push(asBytes(chunk));
    // The last frames come out of flush(), so encoding alone never reports the end.
    onProgress?.(Math.min(0.99, (offset + count) / total));
    if (nowMs() - sliceStart >= ENCODE_YIELD_BUDGET_MS) {
      await yieldToEventLoop();
      sliceStart = nowMs();
    }
  }
  throwIfAborted(signal);
  const tail = encoder.flush();
  if (tail.length > 0) parts.push(asBytes(tail));
  onProgress?.(1);
  return new Blob(parts, { type: MP3_MIME_TYPE });
}

/** Render `score` exactly as set (44.1 kHz) and encode it as MP3, with progress over both steps. */
async function prepareChartMusicFile(score: BaseMusicalScore, options: ChartMusicFileProgressOptions): Promise<Blob> {
  const { onProgress, signal } = options;
  throwIfAborted(signal);
  onProgress?.(0);
  // Let the panel show that the file is being prepared before the synchronous render.
  await yieldToEventLoop();
  throwIfAborted(signal);
  const pcm = renderScoreToPcm(score, DEFAULT_SAMPLE_RATE);
  throwIfAborted(signal);
  onProgress?.(RENDER_PROGRESS_SHARE);
  return encodeMp3(pcm, {
    signal,
    onProgress: onProgress && ((fraction) => onProgress(RENDER_PROGRESS_SHARE + (1 - RENDER_PROGRESS_SHARE) * fraction)),
  });
}

function fallbackFileName(score: BaseMusicalScore): string {
  const kind = "mode" in score && score.mode === "duet" ? "duet" : "chart";
  return chartMusicFileName(kind, score.form === "long" ? "long" : "once");
}

function defaultCanShareFiles(file: File): boolean {
  if (typeof navigator === "undefined") return false;
  if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") {
    return false;
  }
  // Embedded or background WebKit views report canShare() === true, then hang forever in share().
  // Only offer the native OS share sheet when the document is visible and focused; otherwise download.
  if (
    typeof document !== "undefined" &&
    (document.visibilityState !== "visible" || (typeof document.hasFocus === "function" && !document.hasFocus()))
  ) {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

async function defaultShareFile(file: File, title: string, text: string): Promise<void> {
  await navigator.share({ files: [file], title, text });
}

function defaultCreateObjectURL(blob: Blob): string {
  return URL.createObjectURL(blob);
}

function defaultRevokeObjectURL(url: string): void {
  URL.revokeObjectURL(url);
}

function defaultDefer(callback: () => void, ms: number): void {
  setTimeout(callback, ms);
}

function defaultDownload(url: string, fileName: string): void {
  if (typeof document === "undefined") {
    throw new Error("Audio file download is unavailable outside a browser environment.");
  }
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

/** Save `blob` through a blob URL that stays valid while the browser reads it, then is revoked after 60 s. */
function saveBlob(blob: Blob, fileName: string, deps: ChartMusicFileDeps): void {
  const createObjectURL = deps.createObjectURL ?? defaultCreateObjectURL;
  const revokeObjectURL = deps.revokeObjectURL ?? defaultRevokeObjectURL;
  const defer = deps.defer ?? defaultDefer;
  const download = deps.download ?? defaultDownload;

  const url = createObjectURL(blob);
  try {
    download(url, fileName);
  } catch (error) {
    revokeObjectURL(url);
    throw error;
  }
  defer(() => revokeObjectURL(url), AUDIO_BLOB_URL_LIFETIME_MS);
}

/**
 * Render `score` (any form) to an MP3 file and download it under `fileName`.
 * Rejects with an AbortError when `signal` is aborted before the file is saved.
 */
export async function downloadChartMusic(
  score: BaseMusicalScore,
  options: ChartMusicDownloadOptions,
  deps: ChartMusicFileDeps = {},
): Promise<ChartMusicDownloadResult> {
  const fileName = options.fileName.trim() || fallbackFileName(score);
  const blob = await prepareChartMusicFile(score, options);
  throwIfAborted(options.signal);
  saveBlob(blob, fileName, deps);
  return { method: "download", fileName };
}

/**
 * Render `score` to an MP3 file and share it through the system share sheet where the device can share files
 * (and the page is visible and focused), or download it otherwise. Closing the share sheet resolves as
 * canceled; any other share failure falls back to the download.
 */
export async function shareOrDownloadChartMusic(
  score: BaseMusicalScore,
  options: ChartMusicShareOptions,
  deps: ChartMusicFileDeps = {},
): Promise<DuetShareResult> {
  const fileName = options.fileName.trim() || fallbackFileName(score);
  const blob = await prepareChartMusicFile(score, options);
  throwIfAborted(options.signal);
  const file = new File([blob], fileName, { type: MP3_MIME_TYPE });

  const canShareFiles = deps.canShareFiles ?? defaultCanShareFiles;
  const shareFile = deps.shareFile ?? defaultShareFile;
  if (canShareFiles(file)) {
    try {
      await shareFile(file, options.title, options.text);
      return { method: "share", fileName };
    } catch (error) {
      if (isAbortError(error)) {
        return { method: "canceled" };
      }
      // Non-abort share errors (e.g. NotAllowedError in desktop browsers) fall through to download.
    }
  }

  saveBlob(blob, fileName, deps);
  return { method: "download", fileName };
}
