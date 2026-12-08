import { useTranslation } from "react-i18next";
import { Music, Pause, Play, RotateCcw, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  FULL_CYCLE_DURATION_SEC,
  MUSICAL_SCALE_IDS,
  PLANET_GLYPHS,
  PLANET_MUSIC_IDS,
  PLANET_TIMBRES,
  type BaseMusicalScore,
  type MusicBackgroundId,
  type MusicalScaleId,
  type PlanetMusicId,
} from "@astroweb/chart-core";
import type { AudioPlaybackStatus } from "@/lib/chartAudioTypes";
import { HelpBubble } from "@/components/HelpBubble";
import ChartSoundGuide from "./ChartSoundGuide";
import ChartMusicDownload from "./ChartMusicDownload";
import { BAR_CHIP_CLASS, MusicBackgroundPicker, MusicRepeatToggle } from "./ChartMusicOptions";
import { formatMusicTime, type BackgroundSuggestion, type MusicDownloadForm } from "./chartMusicModel";

const DEFAULT_SCALE_LABELS: Record<MusicalScaleId, string> = {
  lydian: "Celestial",
  pentatonic: "Warm",
  nocturne: "Nocturne",
};

const DEFAULT_TIMBRE_LABELS: Record<PlanetMusicId, string> = {
  Sun: "Golden Horn",
  Moon: "Silver Celesta",
  Mercury: "Plucked Harp",
  Venus: "Velvet Rhodes",
  Mars: "Percussive Marimba",
  Jupiter: "Noble Organ",
  Saturn: "Warm Cello",
  Uranus: "Crystal Chime",
  Neptune: "Glass Pad",
  Pluto: "Deep Gong",
};

export interface ChartMusicBarProps {
  status: AudioPlaybackStatus;
  /** Position within the current cycle, in seconds (endless play keeps counting from 0:00 in every cycle). */
  currentTimeSec: number;
  /** Length of one cycle, in seconds. */
  durationSec: number;
  errorMessage?: string | null;
  scale: MusicalScaleId;
  soloPlanetId: PlanetMusicId | null;
  background: MusicBackgroundId;
  /** The background that suits the chart, or null when no element leads. */
  backgroundSuggestion: BackgroundSuggestion | null;
  /** Endless play is on. */
  loop: boolean;
  onPlayPause: () => void;
  onStop: () => void;
  onSelectScale: (scale: MusicalScaleId) => void;
  onSelectSolo: (planetId: PlanetMusicId | null) => void;
  onSelectBackground: (background: MusicBackgroundId) => void;
  onToggleLoop: () => void;
  /** Builds the score of a download length with the current settings. */
  buildDownloadScore: (form: MusicDownloadForm) => BaseMusicalScore;
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

/**
 * Interactive cosmic playback, scale, background, endless play, MP3 download and planet solo/ensemble toolbar for a
 * single natal chart.
 */
export default function ChartMusicBar({
  status,
  currentTimeSec,
  durationSec,
  errorMessage = null,
  scale,
  soloPlanetId,
  background,
  backgroundSuggestion,
  loop,
  onPlayPause,
  onStop,
  onSelectScale,
  onSelectSolo,
  onSelectBackground,
  onToggleLoop,
  buildDownloadScore,
}: ChartMusicBarProps) {
  const { t } = useTranslation();

  const safeDuration =
    Number.isFinite(durationSec) && durationSec > 0 ? durationSec : FULL_CYCLE_DURATION_SEC;
  const safeCurrent = Number.isFinite(currentTimeSec)
    ? Math.min(safeDuration, Math.max(0, currentTimeSec))
    : 0;
  const progressPct = Math.round((safeCurrent / safeDuration) * 1000) / 10;

  const isPlaying = status === "playing";
  const isPaused = status === "paused";
  const isStoppedAtZero = status === "idle" && safeCurrent === 0;

  const title = t("chartMusic.title", "Play your natal chart");
  const playButtonLabel = isPlaying
    ? t("chartMusic.pause", "Pause")
    : isPaused
      ? t("chartMusic.resume", "Resume")
      : t("chartMusic.play", "Play chart");
  const stopLabel = t("chartMusic.stop", "Stop");
  const scaleLabel = t("chartMusic.scaleLabel", "Scale");
  const ensembleLabel = t("chartMusic.ensemble", "Full ensemble");
  const returnToEnsembleLabel = t("chartMusic.returnToEnsemble", "Return to ensemble");

  const soloPlanetName = soloPlanetId ? t(`natalChart.points.${soloPlanetId}`, soloPlanetId) : "";
  const soloTimbreName = soloPlanetId
    ? t(`chartMusic.timbres.${soloPlanetId}`, DEFAULT_TIMBRE_LABELS[soloPlanetId])
    : "";

  return (
    <section
      aria-label={title}
      data-chart-music=""
      className="mt-4 rounded-2xl border border-white/15 bg-white/[0.04] p-3.5 backdrop-blur-sm"
    >
      {/* Header + sound guide button + scale selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#e8c969]/35 bg-[#e8c969]/10 text-[#e8c969]">
            <Music className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <HelpBubble helpKey="chartMusic.single" label={title}>
            <span className="text-xs font-medium tracking-wide text-white/90">{title}</span>
          </HelpBubble>
          <ChartSoundGuide context="single" scale={scale} />
        </div>

        <div
          role="group"
          aria-label={scaleLabel}
          data-music-scale=""
          className="inline-flex flex-wrap items-center gap-1"
        >
          <span className="mr-1 text-[11px] uppercase tracking-wider text-white/50">
            {scaleLabel}
          </span>
          {MUSICAL_SCALE_IDS.map((scaleId) => {
            const active = scale === scaleId;
            return (
              <button
                key={scaleId}
                type="button"
                data-music-scale-option={scaleId}
                aria-pressed={active}
                onClick={() => onSelectScale(scaleId)}
                className={BAR_CHIP_CLASS}
              >
                {t(`chartMusic.scales.${scaleId}`, DEFAULT_SCALE_LABELS[scaleId])}
              </button>
            );
          })}
        </div>
      </div>

      {/* Background under the planets (off by default; the chip that suits the chart is marked) */}
      <div className="mt-3">
        <MusicBackgroundPicker
          value={background}
          suggestion={backgroundSuggestion}
          onSelect={onSelectBackground}
          scope="single"
          tone="bar"
        />
      </div>

      {/* Transport + endless play + progress bar */}
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          data-music-play=""
          data-music-status={status}
          onClick={onPlayPause}
          className={cn(
            "inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold motion-safe:transition-all",
            FOCUS_RING,
            isPlaying
              ? "border-[#e8c969] bg-[#e8c969]/25 text-[#fff4cc] shadow-[0_0_16px_-4px_rgba(232,201,105,0.65)]"
              : "border-[#e8c969]/55 bg-[#e8c969]/15 text-[#f4de95] hover:border-[#e8c969] hover:bg-[#e8c969]/25",
          )}
        >
          {isPlaying ? (
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{playButtonLabel}</span>
        </button>

        <button
          type="button"
          data-music-stop=""
          disabled={isStoppedAtZero}
          onClick={onStop}
          className={cn(
            "inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-white/80 motion-safe:transition-colors hover:border-white/35 hover:text-white disabled:cursor-default disabled:opacity-40 disabled:hover:border-white/15",
            FOCUS_RING,
          )}
        >
          <Square className="h-3 w-3" aria-hidden="true" />
          <span>{stopLabel}</span>
        </button>

        <MusicRepeatToggle loop={loop} onToggle={onToggleLoop} tone="bar" />

        <div data-music-progress="" className="flex min-w-[140px] flex-1 items-center gap-2.5">
          <div
            role="progressbar"
            aria-label={title}
            aria-valuemin={0}
            aria-valuemax={Math.round(safeDuration)}
            aria-valuenow={Math.round(safeCurrent)}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10"
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#8fb6ff] via-[#e8c969] to-[#f4de95] motion-safe:transition-[width] motion-safe:duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span data-music-time="" className="shrink-0 font-mono text-xs tabular-nums text-white/75">
            {formatMusicTime(safeCurrent)} / {formatMusicTime(safeDuration)}
            {loop && (
              <span data-music-endless="" className="ml-1 text-[#e8c969]">
                <span aria-hidden="true">∞</span>
                <span className="sr-only">{t("chartMusic.endless")}</span>
              </span>
            )}
          </span>
        </div>
      </div>

      {/* MP3 of exactly what plays: one cycle or the long version */}
      <div className="mt-2.5">
        <ChartMusicDownload kind="chart" cycleSec={safeDuration} buildScore={buildDownloadScore} />
      </div>

      {/* Solo / ensemble selector */}
      <div data-music-solo-bar="" className="mt-3 border-t border-white/10 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {soloPlanetId ? (
            <>
              <span
                data-music-solo-status=""
                className="inline-flex items-center gap-1.5 rounded-full border border-[#e8c969]/45 bg-[#e8c969]/12 px-2.5 py-0.5 text-xs font-medium text-[#f4de95]"
              >
                <span
                  aria-hidden="true"
                  className="font-serif text-sm leading-none"
                  style={{ color: PLANET_TIMBRES[soloPlanetId].color }}
                >
                  {PLANET_GLYPHS[soloPlanetId]}
                </span>
                <span>
                  {t("chartMusic.soloActive", {
                    defaultValue: "Solo: {{planet}} ({{timbre}})",
                    planet: soloPlanetName,
                    timbre: soloTimbreName,
                  })}
                </span>
              </span>
              <button
                type="button"
                data-music-return-ensemble=""
                onClick={() => onSelectSolo(null)}
                className={cn(
                  "inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[#8fb6ff]/40 bg-[#5b8def]/15 px-2.5 py-0.5 text-xs font-medium text-[#dbeafe] motion-safe:transition-colors hover:border-[#8fb6ff]/70 hover:bg-[#5b8def]/25",
                  FOCUS_RING,
                )}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{returnToEnsembleLabel}</span>
              </button>
            </>
          ) : (
            <p className="text-[11px] text-white/60">
              {t(
                "chartMusic.soloHint",
                "Tap any planet to hear its voice solo, or return to the ensemble.",
              )}
            </p>
          )}
        </div>

        <div
          role="group"
          aria-label={ensembleLabel}
          className="mt-2 flex flex-wrap items-center gap-1.5"
        >
          <button
            type="button"
            data-music-mode="ensemble"
            aria-pressed={soloPlanetId === null}
            onClick={() => onSelectSolo(null)}
            className={cn(
              "inline-flex min-h-[30px] items-center rounded-full border px-2.5 py-1 text-xs font-medium motion-safe:transition-all",
              FOCUS_RING,
              "border-white/15 bg-white/[0.03] text-white/70 hover:border-white/35 hover:text-white",
              "aria-[pressed=true]:border-[#8fb6ff]/65 aria-[pressed=true]:bg-[#5b8def]/20 aria-[pressed=true]:text-white",
            )}
          >
            {ensembleLabel}
          </button>

          {PLANET_MUSIC_IDS.map((id) => {
            const isSoloed = soloPlanetId === id;
            const planetName = t(`natalChart.points.${id}`, id);
            const timbreLabel = t(`chartMusic.timbres.${id}`, DEFAULT_TIMBRE_LABELS[id]);
            const planetColor = PLANET_TIMBRES[id].color;
            return (
              <button
                key={id}
                type="button"
                data-music-solo={id}
                aria-pressed={isSoloed}
                title={timbreLabel}
                onClick={() => onSelectSolo(isSoloed ? null : id)}
                className={cn(
                  "inline-flex min-h-[30px] items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium motion-safe:transition-all",
                  FOCUS_RING,
                  isSoloed
                    ? "border-[#e8c969] bg-[#e8c969]/18 text-white shadow-[0_0_12px_-4px_rgba(232,201,105,0.65)]"
                    : soloPlanetId !== null
                      ? "border-white/10 bg-white/[0.02] text-white/45 hover:border-white/30 hover:text-white/85"
                      : "border-white/12 bg-white/[0.03] text-white/80 hover:border-white/35 hover:text-white",
                )}
              >
                <span
                  aria-hidden="true"
                  className="font-serif text-sm leading-none"
                  style={{ color: planetColor }}
                >
                  {PLANET_GLYPHS[id]}
                </span>
                <span>{planetName}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Sync note connecting music playback with the wheel aspect filters */}
      <p data-music-filter-sync="" className="mt-2.5 text-center text-[11px] text-white/55">
        {t(
          "chartMusic.filterSyncNote",
          "Wheel aspect filters control both aspect lines and musical accents.",
        )}
      </p>

      {/* Audio error alert */}
      {status === "error" && (
        <p
          role="alert"
          data-music-error=""
          className="mt-2.5 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {errorMessage ||
            t("chartMusic.audioError", "Audio playback is unavailable right now. Please try again.")}
        </p>
      )}
    </section>
  );
}
