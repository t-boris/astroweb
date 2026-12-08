import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Loader2, Share2 } from "lucide-react";
import type { BaseMusicalScore } from "@astroweb/chart-core";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import {
  MUSIC_DOWNLOAD_FORMS,
  MUSIC_DOWNLOAD_IDLE,
  downloadLengthSec,
  formatMusicTime,
  runMusicDownload,
  type MusicDownloadForm,
  type MusicDownloadStatus,
} from "./chartMusicModel";

/** How long the "saved" or "shared" line stays. */
const DONE_VISIBLE_MS = 8000;

export interface ChartMusicDownloadProps {
  /** The single chart's music (downloaded) or the duet (shared where the device can share files, else downloaded). */
  kind: "chart" | "duet";
  /** Length of one cycle of the music, for the labels of the two lengths. */
  cycleSec: number;
  /** Builds the score of the chosen length with the current scale, solo, aspect filters and background. */
  buildScore: (form: MusicDownloadForm) => BaseMusicalScore;
  /** Texts of the share sheet (duet). */
  share?: { readonly title: string; readonly text: string };
  /** Nothing to save yet (the duet before both charts are there). */
  disabled?: boolean;
  /** Initial state, for static renders in tests. */
  initialOpen?: boolean;
  initialStatus?: MusicDownloadStatus;
}

/**
 * "Download MP3" (the duet: "Share duet MP3") with its two lengths, One cycle and Long version (chart music REQ-005,
 * DEC-005). While the file is prepared the button shows the progress and a second start is ignored; the rest of the
 * panel, playback included, keeps working. Leaving the page cancels the work.
 */
export default function ChartMusicDownload({
  kind,
  cycleSec,
  buildScore,
  share,
  disabled = false,
  initialOpen = false,
  initialStatus = MUSIC_DOWNLOAD_IDLE,
}: ChartMusicDownloadProps) {
  const { t } = useTranslation();
  const choicesId = useId();
  const [open, setOpen] = useState(initialOpen);
  const [status, setStatus] = useState<MusicDownloadStatus>(initialStatus);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  // The "saved" or "shared" line goes after a while; an error stays until the next try.
  useEffect(() => {
    if (status.kind !== "done") return;
    const timer = window.setTimeout(() => setStatus(MUSIC_DOWNLOAD_IDLE), DONE_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  const preparing = status.kind === "preparing";
  const label = kind === "duet" ? t("chartMusic.duet.shareAudio") : t("chartMusic.download.button");
  const Icon = preparing ? Loader2 : kind === "duet" ? Share2 : Download;

  function toggleChoices() {
    // aria-disabled keeps the keyboard focus on the button while the file is prepared.
    if (disabled || preparing) return;
    if (status.kind !== "idle") setStatus(MUSIC_DOWNLOAD_IDLE);
    setOpen((value) => !value);
  }

  function start(form: MusicDownloadForm) {
    if (disabled || preparing) return;
    setOpen(false);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    void runMusicDownload({ kind, form, build: () => buildScore(form), share, signal: controller.signal }, setStatus);
  }

  const button = (
    <button
      type="button"
      data-music-download={kind}
      data-duet-share={kind === "duet" ? "" : undefined}
      disabled={disabled}
      aria-disabled={preparing || undefined}
      aria-busy={preparing || undefined}
      aria-expanded={open}
      aria-controls={open ? choicesId : undefined}
      onClick={toggleChoices}
      className="music-key"
    >
      <Icon className={cn("h-3.5 w-3.5", preparing && "animate-spin")} aria-hidden="true" />
      <span>{preparing ? t("chartMusic.download.preparing", { percent: status.percent }) : label}</span>
    </button>
  );

  const doneText =
    status.kind !== "done"
      ? null
      : kind === "chart"
        ? t("chartMusic.download.done", { fileName: status.fileName })
        : status.method === "share"
          ? t("chartMusic.duet.shareSuccessShared", { fileName: status.fileName })
          : t("chartMusic.duet.shareSuccessDownloaded", { fileName: status.fileName });

  return (
    <div className="flex flex-col items-start gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {kind === "duet" ? (
          <HelpBubble helpKey="chartMusic.share" actionable label={label}>
            {button}
          </HelpBubble>
        ) : (
          <HelpBubble helpKey="chartMusic.download" actionable label={label}>
            {button}
          </HelpBubble>
        )}
        {open && !preparing && !disabled && (
          <div
            id={choicesId}
            role="group"
            aria-label={t("chartMusic.download.choicesLabel")}
            data-music-download-choices=""
            className="flex flex-wrap items-center gap-1.5"
          >
            {MUSIC_DOWNLOAD_FORMS.map((form) => (
              <button
                key={form}
                type="button"
                data-music-download-form={form}
                onClick={() => start(form)}
                className="music-key"
              >
                {t(`chartMusic.download.${form}`, { duration: formatMusicTime(downloadLengthSec(cycleSec, form)) })}
              </button>
            ))}
          </div>
        )}
      </div>
      {doneText && (
        <p role="status" data-music-download-done="" className="text-sm text-foreground">
          {doneText}
        </p>
      )}
      {status.kind === "error" && (
        <p role="alert" data-music-download-error="" className="text-sm text-destructive">
          {kind === "duet" ? t("chartMusic.duet.shareError") : t("chartMusic.download.error")}
        </p>
      )}
    </div>
  );
}
