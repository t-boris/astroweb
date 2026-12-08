import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Compass, Maximize2 } from "lucide-react";
import { AtlasIcon } from "@/components/ui/atlas-icon";
import { cn } from "@/lib/utils";
import {
  CHART_LAYOUT,
  DEFAULT_MUSIC_SETTINGS,
  FULL_CYCLE_DURATION_SEC,
  buildSingleChartScore,
  cyclePositionSec,
  eclipticToSvgAngle,
  getPlaybackVisualState,
  isBirthSkyAvailable,
  isTimeEstimated,
  polarToCartesian,
  angleEntries,
  connectedIds,
  suggestedBackground,
  type MusicalScaleId,
  type PlanetMusicId,
} from "@astroweb/chart-core";
import { createChartAudioController } from "@/lib/chartAudioPlayer";
import { useChartMusicPrefs } from "@/lib/chartMusicPrefs";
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
import type { MusicDownloadForm } from "./chartMusicModel";
import AspectFilters from "./AspectFilters";
import { ImageDownloadButton } from "./image/ImageDownloadButton";
import { buildWheelImage } from "./image/buildImages";
import BirthSkyFlow from "./BirthSkyFlow";
import type { BirthSkyInitialFocus, NatalChartBirthSkyConfig } from "./birthSkyTypes";
import type { ChartResult } from "@/types";

interface NatalChartProps {
  chart: ChartResult;
  readingPoint?: string;
  onPickPoint?: (id: string) => void;
  pointPicker?: React.ReactNode;
  /** Offers the download of the wheel image (the profile page); other places show the wheel only. */
  allowImageDownload?: boolean;
  /**
   * Birth-sky flow configuration from ProfileDetail (handling birthplace chart in relocation mode
   * and hiding the feature when birth time is unknown). When omitted, standalone wheels enable
   * birth sky automatically whenever `isBirthSkyAvailable(chart)` is true; pass `false` to disable.
   */
  birthSky?: NatalChartBirthSkyConfig | false;
}

const ANGLE_IDS = new Set(["ASC", "DSC", "MC", "IC"]);
const TOOLTIP_HOVER_LEAVE_DELAY_MS = 120;

export default function NatalChart({ chart, allowImageDownload = false, birthSky, readingPoint, onPickPoint, pointPicker }: NatalChartProps) {
  const { t, i18n } = useTranslation();
  const { cx, cy, planetRadius, houseInner } = CHART_LAYOUT;

  const svgRef = useRef<SVGSVGElement>(null);
  const maximizedSvgRef = useRef<SVGSVGElement>(null);
  const [maximized, setMaximized] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Hover wins while pointing; otherwise the tapped (selected) point stays
  // focused — so the wheel is actionable on touch devices, not just on hover.
  const tooltipId = hoveredId ?? selectedId;
  const focusId = tooltipId ?? readingPoint ?? null;
  const { activeFilters, onToggle, onShowAll, onReset } = useAspectFilters();
  const [showSymbols, setShowSymbols] = useState(true);
  const [revealed, setRevealed] = useState(false);

  // Birth-sky availability and birthplace metadata (never mounted while closed so the wheel keeps one role="img").
  const birthSkyConfig = birthSky && typeof birthSky === "object" ? birthSky : null;
  const birthSkyAvailable =
    birthSky === false
      ? false
      : birthSkyConfig
        ? birthSkyConfig.available && !isTimeEstimated(chart)
        : isBirthSkyAvailable(chart);
  const effectiveBirthChart = birthSkyConfig ? birthSkyConfig.birthChart : chart;
  const birthSkyLoading = birthSkyConfig ? Boolean(birthSkyConfig.loading) : false;
  const birthSkyError = birthSkyConfig ? (birthSkyConfig.error ?? null) : null;
  const birthSkyOnRetry = birthSkyConfig ? birthSkyConfig.onRetry : undefined;
  const birthPlaceName = birthSkyConfig ? (birthSkyConfig.birthPlaceName ?? null) : null;
  const birthDate = birthSkyConfig ? (birthSkyConfig.birthDate ?? null) : null;
  const birthTime = birthSkyConfig ? (birthSkyConfig.birthTime ?? null) : null;
  const relocatedFrom = birthSkyConfig ? (birthSkyConfig.relocatedFrom ?? null) : null;

  const [birthSkyOpen, setBirthSkyOpen] = useState(false);
  const [birthSkyFocus, setBirthSkyFocus] = useState<BirthSkyInitialFocus>("overview");
  const [birthSkyFocusReq, setBirthSkyFocusReq] = useState(0);
  const showBirthSky = birthSkyOpen && birthSkyAvailable;

  // Smooth desktop hover transition across the 12px gap between ASC and its interactive tooltip.
  const hoveredIdRef = useRef<string | null>(null);
  const tooltipHoveredRef = useRef(false);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateHoveredId = useCallback((id: string | null) => {
    hoveredIdRef.current = id;
    setHoveredId(id);
  }, []);

  const clearHoverLeaveTimer = useCallback(() => {
    if (hoverLeaveTimerRef.current !== null) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoverLeaveTimer();
    };
  }, [clearHoverLeaveTimer]);

  const handleWheelHover = useCallback(
    (id: string | null) => {
      clearHoverLeaveTimer();
      if (id !== null) {
        updateHoveredId(id);
        return;
      }
      if (hoveredIdRef.current === "ASC" && birthSkyAvailable) {
        hoverLeaveTimerRef.current = setTimeout(() => {
          hoverLeaveTimerRef.current = null;
          if (!tooltipHoveredRef.current) {
            updateHoveredId(null);
          }
        }, TOOLTIP_HOVER_LEAVE_DELAY_MS);
        return;
      }
      updateHoveredId(null);
    },
    [clearHoverLeaveTimer, birthSkyAvailable, updateHoveredId],
  );

  const handleTooltipPointerEnter = useCallback(() => {
    tooltipHoveredRef.current = true;
    clearHoverLeaveTimer();
  }, [clearHoverLeaveTimer]);

  const handleTooltipPointerLeave = useCallback(() => {
    tooltipHoveredRef.current = false;
    clearHoverLeaveTimer();
    hoverLeaveTimerRef.current = setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      if (!tooltipHoveredRef.current) {
        updateHoveredId(null);
      }
    }, TOOLTIP_HOVER_LEAVE_DELAY_MS);
  }, [clearHoverLeaveTimer, updateHoveredId]);

  // Musical playback state (controller is created lazily in browser interactions to stay SSR-safe).
  const [scale, setScale] = useState<MusicalScaleId>(DEFAULT_MUSIC_SETTINGS.scale);
  const [soloPlanetId, setSoloPlanetId] = useState<PlanetMusicId | null>(null);
  // Background and endless play are remembered in this browser and shared with the duet (chart music DEC-006).
  const [{ background, loop }, updateMusicPrefs] = useChartMusicPrefs();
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
    // Hidden/background WebKit tabs pause requestAnimationFrame indefinitely; reveal via microtask there.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      let cancelled = false;
      void Promise.resolve().then(() => {
        if (!cancelled) setRevealed(true);
      });
      return () => {
        cancelled = true;
      };
    }
    const timer = requestAnimationFrame(() => {
      setRevealed(true);
    });
    return () => cancelAnimationFrame(timer);
  }, []);

  // Everything the wheel draws; the image export builds the same model (see wheelModel.ts).
  const model = useMemo(() => buildWheelModel(chart, activeFilters), [chart, activeFilters]);
  const { estimated, rotation, angles, placed, visibleAspects } = model;
  const linked = useMemo(() => connectedIds(focusId, visibleAspects), [focusId, visibleAspects]);

  // Deterministic musical score synchronized with the exact same activeFilters set (DEC-007); endless play loops it.
  const musicScore = useMemo(
    () =>
      buildSingleChartScore(chart, activeFilters, {
        settings: { scale, background },
        soloPlanetId,
        form: loop ? "loop" : "once",
      }),
    [chart, activeFilters, scale, background, soloPlanetId, loop],
  );

  // The download is a score of its own length with the same settings, built when a length is chosen.
  const buildDownloadScore = useCallback(
    (form: MusicDownloadForm) =>
      buildSingleChartScore(chart, activeFilters, { settings: { scale, background }, soloPlanetId, form }),
    [chart, activeFilters, scale, background, soloPlanetId],
  );

  // The background whose element leads the chart's planets: a hint on its chip, never switched on by itself.
  const backgroundSuggestion = useMemo(() => suggestedBackground([chart]), [chart]);

  // Stop playback when switching charts/house systems; hot-swap the score when filters, solo, scale, background or
  // endless play change while playing or paused, keeping the position.
  const prevChartRef = useRef(chart);
  useEffect(() => {
    const controller = controllerRef.current;
    if (prevChartRef.current !== chart) {
      prevChartRef.current = chart;
      controller?.stop();
      return;
    }
    const status = controller?.getSnapshot().status;
    if (controller && (status === "playing" || status === "paused")) {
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

  const handleOpenBirthSky = useCallback(() => {
    clearHoverLeaveTimer();
    tooltipHoveredRef.current = false;
    setMaximized(false);
    updateHoveredId(null);
    setBirthSkyFocus("overview");
    setBirthSkyOpen(true);
    controllerRef.current?.stop();
  }, [clearHoverLeaveTimer, updateHoveredId]);

  const handleShowInSky = useCallback(() => {
    clearHoverLeaveTimer();
    tooltipHoveredRef.current = false;
    setMaximized(false);
    updateHoveredId(null);
    setSelectedId(null);
    setBirthSkyFocus("asc");
    setBirthSkyFocusReq((n) => n + 1);
    setBirthSkyOpen(true);
    controllerRef.current?.stop();
  }, [clearHoverLeaveTimer, updateHoveredId]);

  const handleExitBirthSky = useCallback(
    (lastSelectedId: string | null) => {
      clearHoverLeaveTimer();
      tooltipHoveredRef.current = false;
      setBirthSkyOpen(false);
      updateHoveredId(null);
      if (!relocatedFrom && lastSelectedId) {
        setSelectedId(lastSelectedId);
      } else {
        setSelectedId(null);
      }
    },
    [clearHoverLeaveTimer, relocatedFrom, updateHoveredId],
  );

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
    if (tooltipId === null) return null;
    const point = placed.find((p) => p.id === tooltipId);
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
    const angle = angles ? angleEntries(angles).find((a) => a.id === tooltipId) : undefined;
    if (angle) {
      const target: TooltipTarget = { id: angle.id, lon: angle.lon, house: null, retrograde: false };
      const anchor = polarToCartesian(cx, cy, houseInner + 100, eclipticToSvgAngle(angle.lon, rotation));
      return { target, anchor };
    }
    return null;
  }, [tooltipId, placed, angles, rotation, cx, cy, planetRadius, houseInner]);

  function toggleSelected(id: string) {
    onPickPoint?.(id);
    setSelectedId((prev) => (prev === id ? null : id));
  }

  // A pinned point stays until it is let go: a click anywhere else, or Escape. (A click on a point or axis keeps
  // its own rule: it pins that one, and a second click on the same one unpins it.)
  const pinned = selectedId !== null && !showBirthSky;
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

  const initialTrackedPlanetId =
    !relocatedFrom && birthSkyFocus === "overview" && selectedId && !ANGLE_IDS.has(selectedId)
      ? selectedId
      : null;

  return (
    <div className="atlas-instrument atlas-wheel relative w-full">
      {/* Birth sky launch button: top-left corner of the chart area, hidden when birth time is unknown */}
      {birthSkyAvailable && !showBirthSky && (
        <button
          type="button"
          onClick={handleOpenBirthSky}
          aria-label={t("natalWheel.birthSky")}
          title={t("natalWheel.birthSky")}
          data-open-birth-sky="true"
          className="absolute left-0 top-0 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-black/45 px-3 py-1.5 text-xs font-medium text-amber-100 backdrop-blur-sm transition-colors hover:border-amber-200/60 hover:bg-amber-400/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]"
        >
          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t("natalWheel.birthSky")}</span>
        </button>
      )}
      {/* The wheel over the whole window: in the top right corner of the chart area, not of the centred wheel */}
      {!showBirthSky && (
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
      )}
      <div className="relative mx-auto w-full max-w-[600px]">
        {showBirthSky ? (
          <BirthSkyFlow
            birthChart={effectiveBirthChart}
            loading={birthSkyLoading}
            error={birthSkyError}
            onRetry={birthSkyOnRetry}
            birthPlaceName={birthPlaceName}
            birthDate={birthDate}
            birthTime={birthTime}
            relocatedFrom={relocatedFrom}
            initialFocus={birthSkyFocus}
            focusRequestId={birthSkyFocusReq}
            initialTrackedPlanetId={initialTrackedPlanetId}
            activeFilters={activeFilters}
            showSymbols={showSymbols}
            onExit={handleExitBirthSky}
          />
        ) : (
          <>
            <WheelStage
              model={model}
              showSymbols={showSymbols}
              ariaLabel={t("natalWheel.ariaLabel")}
              revealed={revealed}
              focusId={focusId}
              linked={linked}
              onHover={handleWheelHover}
              onSelect={toggleSelected}
              focus={focus}
              aspects={visibleAspects}
              svgRef={svgRef}
              musicOverlay={musicOverlay}
              onShowInSky={birthSkyAvailable ? handleShowInSky : undefined}
              onTooltipPointerEnter={handleTooltipPointerEnter}
              onTooltipPointerLeave={handleTooltipPointerLeave}
            />

            <MaximizedWheel
              open={maximized}
              onClose={() => {
                setMaximized(false);
                // The wheel in the dialog is removed under the pointer, so its own "pointer left" never arrives.
                clearHoverLeaveTimer();
                tooltipHoveredRef.current = false;
                updateHoveredId(null);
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
                onHover={handleWheelHover}
                onSelect={toggleSelected}
                focus={focus}
                aspects={visibleAspects}
                svgRef={maximizedSvgRef}
                style={{ width: MAXIMIZED_WHEEL_SIZE }}
                musicOverlay={musicOverlay}
                onShowInSky={birthSkyAvailable ? handleShowInSky : undefined}
                onTooltipPointerEnter={handleTooltipPointerEnter}
                onTooltipPointerLeave={handleTooltipPointerLeave}
              />
            </MaximizedWheel>

            {estimated && (
              <p role="note" data-wheel-note="time-estimated" className="mt-3 text-center text-xs text-amber-200/80">
                {t("natalWheel.timeEstimatedNote")}
              </p>
            )}

            {/* Single-chart musical playback, scale & planet solo toolbar */}
            {pointPicker}
            <details className="atlas-instrument-tools">
              <summary><AtlasIcon name="sound" />{t("atlas.music")}{playback.status === "playing" && <span aria-hidden="true"> ♪</span>}</summary>
              <ChartMusicBar
              status={playback.status}
              currentTimeSec={cyclePositionSec(musicScore, playback.currentTimeSec)}
              durationSec={musicScore.fullCycleDurationSec}
              errorMessage={playback.errorMessage}
              scale={scale}
              soloPlanetId={soloPlanetId}
              background={background}
              backgroundSuggestion={backgroundSuggestion}
              loop={loop}
              onPlayPause={handlePlayPause}
              onStop={handleStop}
              onSelectScale={setScale}
              onSelectSolo={setSoloPlanetId}
              onSelectBackground={(next) => updateMusicPrefs({ background: next })}
              onToggleLoop={() => updateMusicPrefs({ loop: !loop })}
              buildDownloadScore={buildDownloadScore}
            />
            </details>
          </>
        )}

        {/* Aspect type filter toggles */}
        <details className="atlas-instrument-tools">
          <summary><AtlasIcon name="aspect" />{t("atlas.options")}</summary>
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
              build={() =>
                buildWheelImage({
                  chart: showBirthSky && effectiveBirthChart ? effectiveBirthChart : chart,
                  activeFilters,
                  showSymbols,
                  i18n,
                })
              }
            />
          )}
        </div>
        </details>
      </div>
    </div>
  );
}
