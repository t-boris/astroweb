import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CHART_LAYOUT,
  DEFAULT_MUSIC_SETTINGS,
  FULL_CYCLE_DURATION_SEC,
  buildSingleChartScore,
  eclipticToSvgAngle,
  getPlaybackVisualState,
  polarToCartesian,
  angleEntries,
  connectedIds,
  type MusicalScaleId,
  type PlanetMusicId,
} from "@astroweb/chart-core";
import { createChartAudioController } from "@/lib/chartAudioPlayer";
import type {
  ChartAudioController,
  PlaybackSnapshot,
  WheelMusicOverlayData,
} from "@/lib/chartAudioTypes";
import { useAspectFilters } from "./utils/useAspectFilters";
import { buildWheelModel } from "./wheelModel";
import WheelStage, { type WheelFocus } from "./WheelStage";
import MaximizedWheel, { MAXIMIZED_WHEEL_SIZE } from "./MaximizedWheel";
import type { TooltipTarget } from "./ChartTooltip";
import { clickReleasesPinned, keyReleasesPinned } from "./wheelSelection";
import ChartMusicBar from "./ChartMusicBar";
import AspectFilters from "./AspectFilters";
import { ImageDownloadButton } from "./image/ImageDownloadButton";
import { buildWheelImage } from "./image/buildImages";
import type { ChartResult } from "@/types";

interface NatalChartProps {
  chart: ChartResult;
  /** Offers the download of the wheel image (the profile page); other places show the wheel only. */
  allowImageDownload?: boolean;
}

export default function NatalChart({ chart, allowImageDownload = false }: NatalChartProps) {
  const { t, i18n } = useTranslation();
  const { cx, cy, planetRadius, houseInner } = CHART_LAYOUT;

  const svgRef = useRef<SVGSVGElement>(null);
  const maximizedSvgRef = useRef<SVGSVGElement>(null);
  const [maximized, setMaximized] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Hover wins while pointing; otherwise the tapped (selected) point stays
  // focused — so the wheel is actionable on touch devices, not just on hover.
  const focusId = hoveredId ?? selectedId;
  const { activeFilters, onToggle, onShowAll, onReset } = useAspectFilters();
  const [showSymbols, setShowSymbols] = useState(true);
  const [revealed, setRevealed] = useState(false);

  // Musical playback state (controller is created lazily in browser interactions to stay SSR-safe).
  const [scale, setScale] = useState<MusicalScaleId>(DEFAULT_MUSIC_SETTINGS.scale);
  const [soloPlanetId, setSoloPlanetId] = useState<PlanetMusicId | null>(null);
  const [playback, setPlayback] = useState<PlaybackSnapshot>(() => ({
    status: "idle",
    currentTimeSec: 0,
    durationSec: FULL_CYCLE_DURATION_SEC,
    errorMessage: null,
  }));
  const controllerRef = useRef<ChartAudioController | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  const ensureController = useCallback((): ChartAudioController => {
    if (controllerRef.current) return controllerRef.current;
    const controller: ChartAudioController = createChartAudioController();
    controllerRef.current = controller;
    unsubscribeRef.current = controller.subscribe((snapshot: PlaybackSnapshot) => {
      setPlayback(snapshot);
    });
    return controller;
  }, []);

  useEffect(() => {
    return () => {
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    // Small delay before starting reveal animation (let DOM paint first)
    const timer = requestAnimationFrame(() => {
      setRevealed(true);
    });
    return () => cancelAnimationFrame(timer);
  }, []);

  // Everything the wheel draws; the image export builds the same model (see wheelModel.ts).
  const model = useMemo(() => buildWheelModel(chart, activeFilters), [chart, activeFilters]);
  const { estimated, rotation, angles, placed, visibleAspects } = model;
  const linked = useMemo(() => connectedIds(focusId, visibleAspects), [focusId, visibleAspects]);

  // Deterministic musical score synchronized with the exact same activeFilters set (DEC-007).
  const musicScore = useMemo(
    () =>
      buildSingleChartScore(chart, activeFilters, {
        settings: { scale },
        soloPlanetId,
      }),
    [chart, activeFilters, scale, soloPlanetId],
  );

  // Stop playback when switching charts/house systems; hot-swap score when filters, solo, or scale change while playing.
  const prevChartRef = useRef(chart);
  useEffect(() => {
    const controller = controllerRef.current;
    if (prevChartRef.current !== chart) {
      prevChartRef.current = chart;
      controller?.stop();
      return;
    }
    if (controller && controller.getSnapshot().status === "playing") {
      void controller.updateScore(musicScore).catch((err: unknown) => {
        setPlayback((prev) => ({
          ...prev,
          status: "error",
          errorMessage: err instanceof Error ? err.message : null,
        }));
      });
    }
  }, [chart, musicScore]);

  const handlePlayPause = useCallback(() => {
    const controller = ensureController();
    const snapshot = controller.getSnapshot();
    if (snapshot.status === "playing") {
      controller.pause();
      return;
    }
    const resumeAt =
      snapshot.status === "paused" &&
      snapshot.currentTimeSec > 0 &&
      snapshot.currentTimeSec < musicScore.durationSec
        ? snapshot.currentTimeSec
        : 0;
    void controller.play(musicScore, resumeAt).catch((err: unknown) => {
      setPlayback((prev) => ({
        ...prev,
        status: "error",
        errorMessage: err instanceof Error ? err.message : null,
      }));
    });
  }, [ensureController, musicScore]);

  const handleStop = useCallback(() => {
    controllerRef.current?.stop();
  }, []);

  const musicOverlay = useMemo<WheelMusicOverlayData | null>(() => {
    if (playback.status !== "playing" && playback.status !== "paused") return null;
    const visual = getPlaybackVisualState(musicScore, playback.currentTimeSec, "A");
    return {
      beamOffsetDeg: visual.beamOffsetDeg,
      activePlanetIds: visual.activePlanetIds,
      activeNatalAccents: visual.activeNatalAccents,
      soloPlanetId,
    };
  }, [playback.status, playback.currentTimeSec, musicScore, soloPlanetId]);

  const focus = useMemo<WheelFocus | null>(() => {
    if (focusId === null) return null;
    const point = placed.find((p) => p.id === focusId);
    if (point) {
      const target: TooltipTarget = {
        id: point.id,
        lon: point.lon,
        house: point.house,
        retrograde: point.retrograde,
      };
      const anchor = polarToCartesian(
        cx,
        cy,
        planetRadius,
        eclipticToSvgAngle(point.displayLon, rotation),
      );
      return { target, anchor };
    }
    const angle = angles ? angleEntries(angles).find((a) => a.id === focusId) : undefined;
    if (angle) {
      const target: TooltipTarget = { id: angle.id, lon: angle.lon, house: null, retrograde: false };
      const anchor = polarToCartesian(cx, cy, houseInner + 100, eclipticToSvgAngle(angle.lon, rotation));
      return { target, anchor };
    }
    return null;
  }, [focusId, placed, angles, rotation, cx, cy, planetRadius, houseInner]);

  function toggleSelected(id: string) {
    setSelectedId((prev) => (prev === id ? null : id));
  }

  // A pinned point stays until it is let go: a click anywhere else, or Escape. (A click on a point or axis keeps
  // its own rule: it pins that one, and a second click on the same one unpins it.)
  const pinned = selectedId !== null;
  useEffect(() => {
    if (!pinned) return;
    const onClick = (event: MouseEvent) => {
      if (clickReleasesPinned(event.target, [svgRef.current, maximizedSvgRef.current])) setSelectedId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (keyReleasesPinned(event.key)) setSelectedId(null);
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pinned]);

  return (
    <div className="relative w-full">
      {/* The wheel over the whole window: in the top right corner of the chart area, not of the centred wheel */}
      <button
        type="button"
        onClick={() => setMaximized(true)}
        aria-label={t("natalWheel.maximize")}
        title={t("natalWheel.maximize")}
        data-wheel-maximize
        className="absolute right-0 top-0 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/40 text-white/80 backdrop-blur-sm transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]"
      >
        <Maximize2 className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="relative mx-auto w-full max-w-[600px]">
        <WheelStage
          model={model}
          showSymbols={showSymbols}
          ariaLabel={t("natalWheel.ariaLabel")}
          revealed={revealed}
          focusId={focusId}
          linked={linked}
          onHover={setHoveredId}
          onSelect={toggleSelected}
          focus={focus}
          aspects={visibleAspects}
          svgRef={svgRef}
          musicOverlay={musicOverlay}
        />

        <MaximizedWheel
          open={maximized}
          onClose={() => {
            setMaximized(false);
            // The wheel in the dialog is removed under the pointer, so its own "pointer left" never arrives.
            setHoveredId(null);
          }}
          label={t("natalWheel.maximizedLabel")}
          closeLabel={t("natalWheel.closeMaximized")}
        >
          <WheelStage
            model={model}
            showSymbols={showSymbols}
            ariaLabel={t("natalWheel.ariaLabel")}
            focusId={focusId}
            linked={linked}
            onHover={setHoveredId}
            onSelect={toggleSelected}
            focus={focus}
            aspects={visibleAspects}
            svgRef={maximizedSvgRef}
            style={{ width: MAXIMIZED_WHEEL_SIZE }}
            musicOverlay={musicOverlay}
          />
        </MaximizedWheel>

        {estimated && (
          <p role="note" data-wheel-note="time-estimated" className="mt-3 text-center text-xs text-amber-200/80">
            {t("natalWheel.timeEstimatedNote")}
          </p>
        )}

        {/* Single-chart musical playback, scale & planet solo toolbar */}
        <ChartMusicBar
          status={playback.status}
          currentTimeSec={playback.currentTimeSec}
          durationSec={
            playback.status === "idle"
              ? musicScore.durationSec
              : playback.durationSec || musicScore.durationSec
          }
          errorMessage={playback.errorMessage}
          scale={scale}
          soloPlanetId={soloPlanetId}
          onPlayPause={handlePlayPause}
          onStop={handleStop}
          onSelectScale={setScale}
          onSelectSolo={setSoloPlanetId}
        />

        {/* Aspect type filter toggles */}
        <AspectFilters
          activeFilters={activeFilters}
          onToggle={onToggle}
          onShowAll={onShowAll}
          onReset={onReset}
        />

        {/* Display option, not a filter: the aspect glyph at the middle of each line; then the image download */}
        <div className="mt-3 flex flex-wrap items-start justify-center gap-2">
          <button
            type="button"
            aria-pressed={showSymbols}
            onClick={() => setShowSymbols((value) => !value)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-medium text-white/80 transition-all duration-200",
              showSymbols ? "border-white/40" : "border-white/10 opacity-50",
            )}
          >
            {t("natalWheel.aspectSymbols")}
          </button>
          {allowImageDownload && (
            <ImageDownloadButton
              kind="wheel"
              build={() => buildWheelImage({ chart, activeFilters, showSymbols, i18n })}
            />
          )}
        </div>
      </div>
    </div>
  );
}
