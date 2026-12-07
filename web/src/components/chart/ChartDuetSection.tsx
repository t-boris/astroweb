import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftRight,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Share2,
  Square,
  UserPlus,
} from "lucide-react";
import {
  ASPECT_COLORS,
  ASPECT_GLYPHS,
  DEFAULT_MUSIC_SETTINGS,
  DUET_EXCERPT_DURATION_SEC,
  FULL_CYCLE_DURATION_SEC,
  MUSICAL_SCALE_IDS,
  PLANET_GLYPHS,
  ZODIAC_GLYPHS,
  buildDuetScore,
  getPlaybackVisualState,
  sliceScoreToExcerpt,
  splitLongitude,
  type DuetMusicalScore,
  type HouseSystem,
  type MusicalScaleId,
} from "@astroweb/chart-core";
import { listProfiles } from "@/api/profiles";
import { getChart } from "@/api/charts";
import {
  DUET_EXCERPT_FILENAME,
  createChartAudioController,
  shareOrDownloadDuetExcerpt,
} from "@/lib/chartAudioPlayer";
import type {
  ChartAudioController,
  PlaybackSnapshot,
  WheelMusicOverlayData,
} from "@/lib/chartAudioTypes";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { HelpBubble } from "@/components/HelpBubble";
import ChartSoundGuide from "./ChartSoundGuide";
import WheelSvg from "./WheelSvg";
import { buildWheelModel } from "./wheelModel";
import AspectFilters from "./AspectFilters";
import { useAspectFilters } from "./utils/useAspectFilters";
import { pointLabel } from "./utils/labels";
import {
  canStartDuet,
  defaultDuetPair,
  eligibleSavedProfiles,
  isValidDuetPair,
  resolveDistinctPartnerSelection,
  type DuetProfilePair,
} from "./duetSelection";
import type { ChartResult, Profile } from "@/types";

export interface ChartDuetSectionProps {
  currentProfile: Profile;
  currentChart: ChartResult;
  ownerDeviceId: string;
  houseSystem: HouseSystem;
  /** Optional preloaded accessible profiles (for tests/SSR); when omitted, loads via listProfiles(ownerDeviceId). */
  initialProfiles?: Profile[];
  /** Optional preloaded second chart (for tests/SSR). */
  initialSecondChart?: ChartResult | null;
}

const RING_A_BEAM_COLOR = "#e8c969";
const RING_B_BEAM_COLOR = "#8fb6ff";

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50";

const INITIAL_SNAPSHOT: PlaybackSnapshot = {
  status: "idle",
  currentTimeSec: 0,
  durationSec: FULL_CYCLE_DURATION_SEC,
  errorMessage: null,
};

const SCALE_DEFAULTS: Record<MusicalScaleId, string> = {
  lydian: "Lydian",
  pentatonic: "Pentatonic",
  nocturne: "Nocturne",
};

function formatClockTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds + 1e-6);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function buildInitialFetchedCharts(
  currentProfile: Profile,
  houseSystem: HouseSystem,
  initialProfiles?: Profile[],
  initialSecondChart?: ChartResult | null,
): Record<string, ChartResult> {
  if (!initialSecondChart) return {};
  const seedProfiles = initialProfiles ?? (currentProfile.archived ? [] : [currentProfile]);
  const initialPair = defaultDuetPair(seedProfiles, currentProfile.id);
  const secondId =
    initialPair.profileBId && initialPair.profileBId !== currentProfile.id
      ? initialPair.profileBId
      : initialPair.profileAId && initialPair.profileAId !== currentProfile.id
        ? initialPair.profileAId
        : null;
  if (!secondId) return {};
  return { [`${secondId}:${houseSystem}`]: initialSecondChart };
}

/**
 * Duet of Two Charts studio panel (REQ-002, DEC-002..DEC-005, DEC-008).
 *
 * Pairs two distinct accessible saved profiles side by side, drives both chart wheels from one
 * synchronized playback clock starting at each ring's left edge, applies shared aspect filters to
 * both wheels and all natal + cross-chart accents, and supports 15-second opening preview and
 * standalone 15-second audio sharing.
 */
export function ChartDuetSection({
  currentProfile,
  currentChart,
  ownerDeviceId,
  houseSystem,
  initialProfiles,
  initialSecondChart = null,
}: ChartDuetSectionProps) {
  const { t } = useTranslation();

  const [loadedProfiles, setLoadedProfiles] = useState<Profile[]>(() =>
    currentProfile.archived ? [] : [currentProfile],
  );
  const [profilesLoaded, setProfilesLoaded] = useState(initialProfiles !== undefined);
  const [profilesError, setProfilesError] = useState<string | null>(null);
  const [profilesReloadTick, setProfilesReloadTick] = useState(0);

  const profiles = initialProfiles ?? loadedProfiles;
  const eligible = useMemo(() => eligibleSavedProfiles(profiles), [profiles]);
  const hasEnoughProfiles = canStartDuet(eligible);

  const [pair, setPair] = useState<DuetProfilePair>(() =>
    defaultDuetPair(initialProfiles ?? (currentProfile.archived ? [] : [currentProfile]), currentProfile.id),
  );

  const effectivePair = useMemo<DuetProfilePair>(() => {
    if (isValidDuetPair(eligible, pair.profileAId, pair.profileBId)) {
      return pair;
    }
    return defaultDuetPair(eligible, currentProfile.id);
  }, [eligible, pair, currentProfile.id]);

  const profileA = useMemo(
    () => eligible.find((p) => p.id === effectivePair.profileAId) ?? null,
    [eligible, effectivePair.profileAId],
  );
  const profileB = useMemo(
    () => eligible.find((p) => p.id === effectivePair.profileBId) ?? null,
    [eligible, effectivePair.profileBId],
  );

  const [fetchedCharts, setFetchedCharts] = useState<Record<string, ChartResult>>(() =>
    buildInitialFetchedCharts(currentProfile, houseSystem, initialProfiles, initialSecondChart),
  );
  const [chartErrors, setChartErrors] = useState<Record<string, string>>({});
  const [chartRetryTick, setChartRetryTick] = useState(0);

  const { activeFilters, onToggle, onShowAll, onReset } = useAspectFilters();
  const [scale, setScale] = useState<MusicalScaleId>(DEFAULT_MUSIC_SETTINGS.scale);
  const [playbackMode, setPlaybackMode] = useState<"full" | "preview">("full");
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>(INITIAL_SNAPSHOT);

  const [shareBusy, setShareBusy] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const controllerRef = useRef<ChartAudioController | null>(null);
  const lastAppliedScoreRef = useRef<DuetMusicalScore | null>(null);

  // Load accessible saved profiles when not preloaded, and refresh after sign-in.
  useEffect(() => {
    if (initialProfiles !== undefined) return;
    const onSignedIn = () => setProfilesReloadTick((n) => n + 1);
    window.addEventListener("astroweb:signed-in", onSignedIn);
    return () => window.removeEventListener("astroweb:signed-in", onSignedIn);
  }, [initialProfiles]);

  useEffect(() => {
    if (initialProfiles !== undefined) return;
    let cancelled = false;
    void listProfiles(ownerDeviceId)
      .then((fetched) => {
        if (cancelled) return;
        const merged =
          currentProfile.archived || fetched.some((p) => p.id === currentProfile.id)
            ? fetched
            : [currentProfile, ...fetched];
        setLoadedProfiles(merged);
        setProfilesLoaded(true);
        setProfilesError(null);
      })
      .catch(() => {
        if (cancelled) return;
        setProfilesLoaded(true);
        setProfilesError(t("chartMusic.duet.profilesLoadError", "Could not load your saved profiles."));
      });
    return () => {
      cancelled = true;
    };
  }, [ownerDeviceId, currentProfile, initialProfiles, profilesReloadTick, t]);

  // Lazily mount the Web Audio playback controller in the browser only (SSR-safe).
  useEffect(() => {
    const controller = createChartAudioController();
    controllerRef.current = controller;
    const unsubscribe = controller.subscribe((next) => {
      setSnapshot(next);
    });
    return () => {
      unsubscribe();
      controller.dispose();
      controllerRef.current = null;
      lastAppliedScoreRef.current = null;
    };
  }, []);

  const cacheKeyA = effectivePair.profileAId ? `${effectivePair.profileAId}:${houseSystem}` : null;
  const cacheKeyB = effectivePair.profileBId ? `${effectivePair.profileBId}:${houseSystem}` : null;

  const chartA = useMemo<ChartResult | null>(() => {
    if (!effectivePair.profileAId) return null;
    if (effectivePair.profileAId === currentProfile.id) return currentChart;
    return cacheKeyA ? (fetchedCharts[cacheKeyA] ?? null) : null;
  }, [effectivePair.profileAId, currentProfile.id, currentChart, cacheKeyA, fetchedCharts]);

  const chartB = useMemo<ChartResult | null>(() => {
    if (!effectivePair.profileBId) return null;
    if (effectivePair.profileBId === currentProfile.id) return currentChart;
    return cacheKeyB ? (fetchedCharts[cacheKeyB] ?? null) : null;
  }, [effectivePair.profileBId, currentProfile.id, currentChart, cacheKeyB, fetchedCharts]);

  const errorA =
    effectivePair.profileAId && effectivePair.profileAId !== currentProfile.id && cacheKeyA
      ? (chartErrors[cacheKeyA] ?? null)
      : null;
  const errorB =
    effectivePair.profileBId && effectivePair.profileBId !== currentProfile.id && cacheKeyB
      ? (chartErrors[cacheKeyB] ?? null)
      : null;

  // Fetch missing charts for any selected slot that isn't the already-loaded currentProfile.
  useEffect(() => {
    if (!hasEnoughProfiles) return;
    const targets = [effectivePair.profileAId, effectivePair.profileBId].filter(
      (id): id is string =>
        Boolean(id) &&
        id !== currentProfile.id &&
        !fetchedCharts[`${id}:${houseSystem}`] &&
        !chartErrors[`${id}:${houseSystem}`],
    );
    if (targets.length === 0) return;

    let cancelled = false;
    for (const id of targets) {
      const cacheKey = `${id}:${houseSystem}`;
      void getChart(id, ownerDeviceId, houseSystem)
        .then((res) => {
          if (cancelled) return;
          setFetchedCharts((prev) => ({ ...prev, [cacheKey]: res.chart }));
        })
        .catch(() => {
          if (cancelled) return;
          setChartErrors((prev) => ({
            ...prev,
            [cacheKey]: t("chartMusic.duet.chartLoadError", "Could not load this chart for the duet."),
          }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [
    hasEnoughProfiles,
    effectivePair.profileAId,
    effectivePair.profileBId,
    currentProfile.id,
    ownerDeviceId,
    houseSystem,
    fetchedCharts,
    chartErrors,
    chartRetryTick,
    t,
  ]);

  const modelA = useMemo(
    () => (chartA ? buildWheelModel(chartA, activeFilters) : null),
    [chartA, activeFilters],
  );
  const modelB = useMemo(
    () => (chartB ? buildWheelModel(chartB, activeFilters) : null),
    [chartB, activeFilters],
  );

  const duetScore = useMemo<DuetMusicalScore | null>(() => {
    if (!hasEnoughProfiles || !chartA || !chartB) return null;
    return buildDuetScore(chartA, chartB, activeFilters, { settings: { scale } });
  }, [hasEnoughProfiles, chartA, chartB, activeFilters, scale]);

  const excerptScore = useMemo<DuetMusicalScore | null>(
    () => (duetScore ? sliceScoreToExcerpt(duetScore, DUET_EXCERPT_DURATION_SEC) : null),
    [duetScore],
  );

  // Stop playback when the selected profile pair or house system changes; hot-swap score when
  // aspect filters or scale change during live playback (DEC-007, DEC-008).
  const pairKey = `${effectivePair.profileAId ?? ""}|${effectivePair.profileBId ?? ""}|${houseSystem}`;
  const prevPairKeyRef = useRef(pairKey);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (prevPairKeyRef.current !== pairKey) {
      prevPairKeyRef.current = pairKey;
      lastAppliedScoreRef.current = null;
      controller.stop();
      return;
    }
    const targetScore = playbackMode === "preview" ? excerptScore : duetScore;
    if (!targetScore) {
      lastAppliedScoreRef.current = null;
      controller.stop();
      return;
    }
    if (targetScore === lastAppliedScoreRef.current) return;
    const current = controller.getSnapshot();
    if (current.status === "playing" || current.status === "paused") {
      lastAppliedScoreRef.current = targetScore;
      void controller.updateScore(targetScore);
    }
  }, [pairKey, playbackMode, duetScore, excerptScore]);

  const activeScore = playbackMode === "preview" ? excerptScore : duetScore;
  const isPlaybackVisible =
    (snapshot.status === "playing" || snapshot.status === "paused") && activeScore !== null;

  // Both rings share ONE playback clock so both beams start at 0° (left edge) and sweep identically (DEC-004).
  const visualA = useMemo(
    () =>
      isPlaybackVisible && activeScore
        ? getPlaybackVisualState(activeScore, snapshot.currentTimeSec, "A")
        : null,
    [isPlaybackVisible, activeScore, snapshot.currentTimeSec],
  );
  const visualB = useMemo(
    () =>
      isPlaybackVisible && activeScore
        ? getPlaybackVisualState(activeScore, snapshot.currentTimeSec, "B")
        : null,
    [isPlaybackVisible, activeScore, snapshot.currentTimeSec],
  );

  const overlayA = useMemo<WheelMusicOverlayData | null>(() => {
    if (!visualA) return null;
    return {
      beamOffsetDeg: visualA.beamOffsetDeg,
      activePlanetIds: visualA.activePlanetIds,
      activeNatalAccents: visualA.activeNatalAccents,
      beamColor: RING_A_BEAM_COLOR,
    };
  }, [visualA]);

  const overlayB = useMemo<WheelMusicOverlayData | null>(() => {
    if (!visualB) return null;
    return {
      beamOffsetDeg: visualB.beamOffsetDeg,
      activePlanetIds: visualB.activePlanetIds,
      activeNatalAccents: visualB.activeNatalAccents,
      beamColor: RING_B_BEAM_COLOR,
    };
  }, [visualB]);

  const accentCounts = useMemo(() => {
    if (!duetScore) return { natalA: 0, natalB: 0, crossChart: 0 };
    let natalA = 0;
    let natalB = 0;
    let crossChart = 0;
    for (const accent of duetScore.accents) {
      if (accent.scope === "natal-A") natalA += 1;
      else if (accent.scope === "natal-B") natalB += 1;
      else if (accent.scope === "cross-chart") crossChart += 1;
    }
    return { natalA, natalB, crossChart };
  }, [duetScore]);

  const activeCrossChartAccents = visualA?.activeCrossChartAccents ?? [];

  const canPlay = hasEnoughProfiles && duetScore !== null && excerptScore !== null;
  const isPlayingFull = snapshot.status === "playing" && playbackMode === "full";
  const isPlayingPreview = snapshot.status === "playing" && playbackMode === "preview";
  const canStop =
    canPlay && (snapshot.status === "playing" || snapshot.status === "paused" || snapshot.currentTimeSec > 0);

  function handleScaleChange(nextScale: MusicalScaleId) {
    setShareFeedback(null);
    setShareError(null);
    setScale(nextScale);
  }

  function handleToggleFilter(type: string) {
    setShareFeedback(null);
    setShareError(null);
    onToggle(type);
  }

  function handleShowAllFilters() {
    setShareFeedback(null);
    setShareError(null);
    onShowAll();
  }

  function handleResetFilters() {
    setShareFeedback(null);
    setShareError(null);
    onReset();
  }

  function handleProfileChange(slot: "A" | "B", nextId: string) {
    setShareFeedback(null);
    setShareError(null);
    setPair(
      resolveDistinctPartnerSelection(
        eligible,
        slot,
        nextId,
        effectivePair.profileAId,
        effectivePair.profileBId,
      ),
    );
  }

  function handleSwapProfiles() {
    if (!effectivePair.profileBId) return;
    handleProfileChange("A", effectivePair.profileBId);
  }

  function handleRetryChart(profileId: string) {
    const cacheKey = `${profileId}:${houseSystem}`;
    setChartErrors((prev) => {
      if (!(cacheKey in prev)) return prev;
      const next = { ...prev };
      delete next[cacheKey];
      return next;
    });
    setChartRetryTick((n) => n + 1);
  }

  function handlePlayFull() {
    if (!duetScore || !controllerRef.current) return;
    if (isPlayingFull) {
      controllerRef.current.pause();
      return;
    }
    const resumeTime =
      snapshot.status === "paused" &&
      playbackMode === "full" &&
      snapshot.currentTimeSec < duetScore.durationSec
        ? snapshot.currentTimeSec
        : 0;
    lastAppliedScoreRef.current = duetScore;
    setPlaybackMode("full");
    void controllerRef.current.play(duetScore, resumeTime);
  }

  function handlePreview15s() {
    if (!excerptScore || !controllerRef.current) return;
    if (isPlayingPreview) {
      controllerRef.current.pause();
      return;
    }
    // Always begins strictly at 0:00 for the opening 15-second excerpt (DEC-005).
    lastAppliedScoreRef.current = excerptScore;
    setPlaybackMode("preview");
    void controllerRef.current.play(excerptScore, 0);
  }

  function handleStop() {
    lastAppliedScoreRef.current = null;
    setPlaybackMode("full");
    controllerRef.current?.stop();
  }

  async function handleShareExcerpt() {
    if (!duetScore || !profileA || !profileB || shareBusy) return;
    setShareBusy(true);
    setShareFeedback(null);
    setShareError(null);
    try {
      const result = await shareOrDownloadDuetExcerpt(duetScore, {
        title: t("chartMusic.duet.shareTitle", {
          a: profileA.name,
          b: profileB.name,
          defaultValue: `Natal Duet: ${profileA.name} & ${profileB.name} (15s)`,
        }),
        text: t("chartMusic.duet.shareText", {
          a: profileA.name,
          b: profileB.name,
          defaultValue: `Opening 15-second natal chart duet for ${profileA.name} and ${profileB.name}.`,
        }),
        fileName: DUET_EXCERPT_FILENAME,
      });
      if (result.method === "share") {
        setShareFeedback(
          t("chartMusic.duet.shareSuccessShared", {
            fileName: result.fileName,
            defaultValue: `Shared opening 15s audio (${result.fileName}) — plays anywhere without an account or link.`,
          }),
        );
      } else if (result.method === "download") {
        setShareFeedback(
          t("chartMusic.duet.shareSuccessDownloaded", {
            fileName: result.fileName,
            defaultValue: `Downloaded opening 15s audio (${result.fileName}) — ready to send as an audio attachment with no account or link needed.`,
          }),
        );
      }
    } catch {
      setShareError(
        t(
          "chartMusic.duet.shareError",
          "Could not create the 15-second audio excerpt. Please try again.",
        ),
      );
    } finally {
      setShareBusy(false);
    }
  }

  function formatLeftEdge(lon: number): string {
    const { sign, degree, minute } = splitLongitude(lon);
    const glyph = ZODIAC_GLYPHS[sign] ?? "";
    const signName = t(`signs.${sign}`, sign);
    return `${glyph} ${degree}°${String(minute).padStart(2, "0")}′ ${signName}`.trim();
  }

  const fullCycleSec = duetScore?.fullCycleDurationSec ?? FULL_CYCLE_DURATION_SEC;
  const excerptWidthPct = Math.min(100, (DUET_EXCERPT_DURATION_SEC / fullCycleSec) * 100);
  const progressPct = fullCycleSec > 0 ? Math.min(100, (snapshot.currentTimeSec / fullCycleSec) * 100) : 0;
  const displayedTotalSec = playbackMode === "preview" ? DUET_EXCERPT_DURATION_SEC : fullCycleSec;

  const playbackControls = (
    <div className="space-y-3 rounded-xl border border-border/60 bg-background/50 p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!canPlay}
          onClick={handlePlayFull}
          data-duet-play
          className="bg-[#e8c969] font-semibold text-[#1a1606] hover:bg-[#f2dd9a]"
        >
          {isPlayingFull ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
          {isPlayingFull
            ? t("chartMusic.pause", "Pause")
            : t("chartMusic.duet.play", "Play duet")}
        </Button>

        <Button
          type="button"
          size="sm"
          variant={isPlayingPreview ? "secondary" : "outline"}
          disabled={!canPlay}
          aria-pressed={isPlayingPreview}
          onClick={handlePreview15s}
          data-duet-preview
          className={cn(
            isPlayingPreview && "border-[#8fb6ff]/60 bg-[#8fb6ff]/15 text-[#8fb6ff]",
          )}
        >
          {isPlayingPreview ? (
            <Pause className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4" aria-hidden="true" />
          )}
          {t("chartMusic.duet.preview15s", "Preview 15s")}
        </Button>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canStop}
          onClick={handleStop}
          data-duet-stop
        >
          <Square className="h-3.5 w-3.5" aria-hidden="true" />
          {t("chartMusic.stop", "Stop")}
        </Button>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canPlay || shareBusy}
          onClick={() => void handleShareExcerpt()}
          data-duet-share
          className="border-[#8fb6ff]/40 text-[#8fb6ff] hover:bg-[#8fb6ff]/10 hover:text-[#b4ceff]"
        >
          {shareBusy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Share2 className="h-4 w-4" aria-hidden="true" />
          )}
          {shareBusy
            ? t("chartMusic.duet.sharing15s", "Preparing 15s audio…")
            : t("chartMusic.duet.share15s", "Share 15s audio")}
        </Button>

        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {formatClockTime(snapshot.currentTimeSec)} / {formatClockTime(displayedTotalSec)}
          {playbackMode === "preview"
            ? ` · ${t("chartMusic.duet.modePreview", "15s preview")}`
            : ""}
        </span>
      </div>

      {/* Synchronized sweep progress bar with highlighted 0:00–0:15 opening excerpt band */}
      <div className="space-y-1">
        <div
          className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-label={t("chartMusic.duet.progressLabel", "Duet sweep progress")}
          aria-valuemin={0}
          aria-valuemax={displayedTotalSec}
          aria-valuenow={Math.round(snapshot.currentTimeSec * 10) / 10}
        >
          <div
            data-duet-excerpt-region
            className="absolute inset-y-0 left-0 border-r border-[#8fb6ff]/70 bg-[#8fb6ff]/20"
            style={{ width: `${excerptWidthPct}%` }}
            title={t("chartMusic.duet.excerptRegionLabel", "0:00–0:15 opening excerpt")}
          />
          <div
            className="relative h-full rounded-full bg-gradient-to-r from-[#e8c969] to-[#8fb6ff] transition-[width] duration-75"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>0:00</span>
          <span className="text-[#8fb6ff]">
            {t("chartMusic.duet.excerptRegionLabel", "0:00–0:15 opening excerpt")}
          </span>
          <span>{formatClockTime(fullCycleSec)}</span>
        </div>
      </div>

      {shareFeedback && (
        <p role="status" data-duet-share-status className="text-xs text-emerald-300">
          {shareFeedback}
        </p>
      )}
      {shareError && (
        <p role="alert" data-duet-share-error className="text-xs text-destructive">
          {shareError}
        </p>
      )}
      {snapshot.status === "error" && (
        <p role="alert" data-duet-audio-error className="text-xs text-destructive">
          {snapshot.errorMessage ||
            t(
              "chartMusic.audioError",
              "Audio playback could not start. Check your device audio settings and try again.",
            )}
        </p>
      )}
    </div>
  );

  return (
    <section
      data-duet-section
      aria-label={t("chartMusic.duet.title", "Duet of Two Charts")}
      className="space-y-5 rounded-xl border border-border/60 bg-background/40 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <HelpBubble helpKey="chartMusic.duet" label={t("chartMusic.duet.title", "Duet of Two Charts")}>
              <h3 className="flex items-center gap-2 font-serif text-xl text-[#e8c969]">
                <Music className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{t("chartMusic.duet.title", "Duet of Two Charts")}</span>
              </h3>
            </HelpBubble>
            <ChartSoundGuide context="duet" scale={scale} />
          </div>
          <p className="text-sm text-muted-foreground">
            {t(
              "chartMusic.duet.description",
              "Play two saved natal charts together as synchronized rings. Both beams sweep in lockstep from each ring's left edge, sounding natal and cross-chart aspect accents.",
            )}
          </p>
        </div>

        {/* Compact musical scale selector */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("chartMusic.duet.scaleLabel", "Scale")}>
          <span className="mr-1 text-[11px] uppercase tracking-wider text-muted-foreground">
            {t("chartMusic.duet.scaleLabel", "Scale")}
          </span>
          {MUSICAL_SCALE_IDS.map((scaleId) => {
            const active = scale === scaleId;
            return (
              <button
                key={scaleId}
                type="button"
                aria-pressed={active}
                data-duet-scale={scaleId}
                onClick={() => handleScaleChange(scaleId)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-[#e8c969]/70 bg-[#e8c969]/15 text-[#e8c969]"
                    : "border-border/50 text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                {t(`chartMusic.scales.${scaleId}`, SCALE_DEFAULTS[scaleId])}
              </button>
            );
          })}
        </div>
      </div>

      {!hasEnoughProfiles ? (
        <div className="space-y-4">
          <div
            data-duet-need-second-profile
            className="flex flex-col items-start justify-between gap-4 rounded-xl border border-[#e8c969]/35 bg-[#e8c969]/8 p-4 sm:flex-row sm:items-center"
          >
            <div className="space-y-1">
              <p className="font-serif text-base text-[#e8c969]">
                {t(
                  "chartMusic.duet.needSecondProfileTitle",
                  "Add a second saved profile to play a duet",
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {t(
                  "chartMusic.duet.needSecondProfileDescription",
                  "Duets pair two distinct saved profiles from your account. Create one more profile to unlock synchronized two-chart playback, 15-second preview, and standalone 15-second audio sharing.",
                )}
              </p>
              {!profilesLoaded && (
                <p className="text-xs text-muted-foreground">
                  {t("chartMusic.duet.profilesLoading", "Checking saved profiles…")}
                </p>
              )}
              {profilesError && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <p role="alert" className="text-xs text-destructive">
                    {profilesError}
                  </p>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setProfilesReloadTick((n) => n + 1)}
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    {t("chartMusic.duet.retry", "Retry")}
                  </Button>
                </div>
              )}
            </div>

            <Link
              to="/profile/new"
              data-duet-create-profile
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-[#e8c969] px-4 py-2 text-sm font-semibold text-[#1a1606] transition-colors hover:bg-[#f2dd9a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e8c969]"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {t("chartMusic.duet.createSecondProfile", "Create second profile")}
            </Link>
          </div>

          {playbackControls}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Saved-profile pair selectors (DEC-003: accessible saved profiles only, no manual birth form) */}
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
            <div className="space-y-1.5">
              <label
                htmlFor="duet-profile-a"
                className="flex items-center gap-2 text-xs font-medium text-foreground"
              >
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: RING_A_BEAM_COLOR }}
                  aria-hidden="true"
                />
                {t("chartMusic.duet.profileALabel", "Chart A (Gold ring)")}
              </label>
              <select
                id="duet-profile-a"
                data-duet-select="A"
                className={SELECT_CLASS}
                value={effectivePair.profileAId ?? ""}
                onChange={(e) => handleProfileChange("A", e.target.value)}
              >
                {eligible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.birthDate}
                  </option>
                ))}
              </select>
            </div>

            <Button
              type="button"
              size="icon"
              variant="outline"
              onClick={handleSwapProfiles}
              aria-label={t("chartMusic.duet.swapProfiles", "Swap charts")}
              title={t("chartMusic.duet.swapProfiles", "Swap charts")}
              data-duet-swap
              className="justify-self-center"
            >
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
            </Button>

            <div className="space-y-1.5">
              <label
                htmlFor="duet-profile-b"
                className="flex items-center gap-2 text-xs font-medium text-foreground"
              >
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: RING_B_BEAM_COLOR }}
                  aria-hidden="true"
                />
                {t("chartMusic.duet.profileBLabel", "Chart B (Blue ring)")}
              </label>
              <select
                id="duet-profile-b"
                data-duet-select="B"
                className={SELECT_CLASS}
                value={effectivePair.profileBId ?? ""}
                onChange={(e) => handleProfileChange("B", e.target.value)}
              >
                {eligible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.birthDate}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {playbackControls}

          {/* Live accent counts & currently sounding cross-chart aspect pill */}
          {duetScore && profileA && profileB && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                data-duet-count="natal-A"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#e8c969]/35 bg-[#e8c969]/10 px-2.5 py-1 text-[#e8c969]"
              >
                {t("chartMusic.duet.natalAAccents", {
                  a: profileA.name,
                  count: accentCounts.natalA,
                  defaultValue: `${profileA.name} natal accents: ${accentCounts.natalA}`,
                })}
              </span>
              <span
                data-duet-count="natal-B"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#8fb6ff]/35 bg-[#8fb6ff]/10 px-2.5 py-1 text-[#8fb6ff]"
              >
                {t("chartMusic.duet.natalBAccents", {
                  b: profileB.name,
                  count: accentCounts.natalB,
                  defaultValue: `${profileB.name} natal accents: ${accentCounts.natalB}`,
                })}
              </span>
              <span
                data-duet-count="cross-chart"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-2.5 py-1 text-foreground"
              >
                {t("chartMusic.duet.crossChartAccents", {
                  count: accentCounts.crossChart,
                  defaultValue: `Cross-chart accents: ${accentCounts.crossChart}`,
                })}
              </span>

              {activeCrossChartAccents.map((accent) => {
                const color = ASPECT_COLORS[accent.aspectType] ?? "#e8c969";
                return (
                  <span
                    key={accent.key}
                    data-duet-active-cross-aspect={accent.aspectType}
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium shadow-xs"
                    style={{
                      borderColor: color,
                      color,
                      backgroundColor: `${color}22`,
                    }}
                  >
                    <span>
                      {PLANET_GLYPHS[accent.aPlanet] ?? ""} {pointLabel(t, accent.aPlanet)}
                    </span>
                    <span aria-hidden="true">{ASPECT_GLYPHS[accent.aspectType] ?? "·"}</span>
                    <span>
                      {PLANET_GLYPHS[accent.bPlanet] ?? ""} {pointLabel(t, accent.bPlanet)}
                    </span>
                    <span className="text-[11px] opacity-85">
                      ({t(`chart.aspects.${accent.aspectType}`, accent.aspectType)})
                    </span>
                  </span>
                );
              })}
            </div>
          )}

          {/* Both chart rings side by side, each keeping its own wheelRotation */}
          <div className="grid gap-5 md:grid-cols-2">
            <div
              data-duet-ring="A"
              className="space-y-3 rounded-xl border border-[#e8c969]/25 bg-black/25 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: RING_A_BEAM_COLOR }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-serif text-base text-[#e8c969]">
                    {profileA?.name ?? t("chartMusic.duet.ringALabel", "Chart A")}
                  </span>
                </div>
                {modelA && (
                  <span
                    data-duet-left-edge="A"
                    className="rounded-full border border-[#e8c969]/30 bg-[#e8c969]/10 px-2.5 py-0.5 text-[11px] text-[#e8c969]"
                  >
                    {t("chartMusic.duet.leftEdge", "Left edge")}: {formatLeftEdge(modelA.rotation)}
                  </span>
                )}
              </div>

              {errorA && effectivePair.profileAId ? (
                <div role="alert" className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <p className="text-sm text-destructive">{errorA}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleRetryChart(effectivePair.profileAId!)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("chartMusic.duet.retry", "Retry")}
                  </Button>
                </div>
              ) : !modelA ? (
                <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{t("chartMusic.duet.loadingChart", "Loading natal chart…")}</span>
                </div>
              ) : (
                <WheelSvg
                  model={modelA}
                  showSymbols
                  ariaLabel={t("chartMusic.duet.wheelAriaLabel", {
                    name: profileA?.name ?? "Chart A",
                    defaultValue: `Natal chart duet wheel for ${profileA?.name ?? "Chart A"}`,
                  })}
                  musicOverlay={overlayA}
                  rootProps={{ className: "w-full h-auto" }}
                />
              )}
            </div>

            <div
              data-duet-ring="B"
              className="space-y-3 rounded-xl border border-[#8fb6ff]/25 bg-black/25 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: RING_B_BEAM_COLOR }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-serif text-base text-[#8fb6ff]">
                    {profileB?.name ?? t("chartMusic.duet.ringBLabel", "Chart B")}
                  </span>
                </div>
                {modelB && (
                  <span
                    data-duet-left-edge="B"
                    className="rounded-full border border-[#8fb6ff]/30 bg-[#8fb6ff]/10 px-2.5 py-0.5 text-[11px] text-[#8fb6ff]"
                  >
                    {t("chartMusic.duet.leftEdge", "Left edge")}: {formatLeftEdge(modelB.rotation)}
                  </span>
                )}
              </div>

              {errorB && effectivePair.profileBId ? (
                <div role="alert" className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <p className="text-sm text-destructive">{errorB}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleRetryChart(effectivePair.profileBId!)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("chartMusic.duet.retry", "Retry")}
                  </Button>
                </div>
              ) : !modelB ? (
                <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{t("chartMusic.duet.loadingChart", "Loading natal chart…")}</span>
                </div>
              ) : (
                <WheelSvg
                  model={modelB}
                  showSymbols
                  ariaLabel={t("chartMusic.duet.wheelAriaLabel", {
                    name: profileB?.name ?? "Chart B",
                    defaultValue: `Natal chart duet wheel for ${profileB?.name ?? "Chart B"}`,
                  })}
                  musicOverlay={overlayB}
                  rootProps={{ className: "w-full h-auto" }}
                />
              )}
            </div>
          </div>

          {/* Shared wheel aspect filters controlling both rings and all natal + cross-chart accents */}
          <AspectFilters
            activeFilters={activeFilters}
            onToggle={handleToggleFilter}
            onShowAll={handleShowAllFilters}
            onReset={handleResetFilters}
          />
        </div>
      )}
    </section>
  );
}

export default ChartDuetSection;
