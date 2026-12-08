import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Compass, Download, HelpCircle, Layers, Music, Play, Repeat, Sparkles, Square, Users, X } from "lucide-react";
import {
  MUSIC_BACKGROUND_IDS,
  PLANET_GLYPHS,
  PLANET_MUSIC_IDS,
  PLANET_TIMBRES,
  buildBackgroundSampleScore,
  buildPlanetSampleScore,
  type BaseMusicalScore,
  type MusicBackgroundId,
  type MusicalScaleId,
  type PlanetMusicId,
} from "@astroweb/chart-core";
import { createChartAudioController } from "@/lib/chartAudioPlayer";
import type { ChartAudioController } from "@/lib/chartAudioTypes";
import { cn } from "@/lib/utils";

export interface ChartSoundGuideProps {
  /** Whether the button sits on the single-chart bar or the two-chart duet section. */
  context: "single" | "duet";
  /** Current musical scale so each planet and background preview matches the chart's active scale. */
  scale: MusicalScaleId;
  /** Optional initial open state (primarily for SSR tests). */
  initialOpen?: boolean;
}

type RegisterKind = "bass" | "mid" | "high";

function registerOfPlanet(planetId: PlanetMusicId): RegisterKind {
  const octave = PLANET_TIMBRES[planetId].baseOctave;
  if (octave <= 2) return "bass";
  if (octave >= 4) return "high";
  return "mid";
}

const DEFAULT_REGISTER_LABELS: Record<RegisterKind, string> = {
  bass: "Bass",
  mid: "Mid",
  high: "High",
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

const DEFAULT_TIMBRE_DESCRIPTIONS: Record<PlanetMusicId, string> = {
  Sun: "Warm brassy horn — bright, steady core voice.",
  Moon: "Silvery bell-like celesta — soft, shimmering chimes.",
  Mercury: "Crisp plucked harp — quick, nimble articulated notes.",
  Venus: "Velvet electric piano — smooth, warm singing tone.",
  Mars: "Punchy marimba — sharp, energetic rhythmic pulse.",
  Jupiter: "Noble warm organ — broad, uplifting harmonic chordal voice.",
  Saturn: "Deep wooden cello — grounded, steady bass tone.",
  Uranus: "Crystalline high chime — bright, sparkling electric overtone.",
  Neptune: "Dreamy glass pad — airy, floating shimmer.",
  Pluto: "Deep resonant gong — dark, mystical sub-bass undertone.",
};

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

/** The backgrounds that make a sound ("No background" has nothing to hear). */
const GUIDE_BACKGROUNDS = MUSIC_BACKGROUND_IDS.filter(
  (id): id is Exclude<MusicBackgroundId, "none"> => id !== "none",
);

/** What is sounding in the guide: one planet's voice or one background. */
type GuideSample = { readonly kind: "planet"; readonly id: PlanetMusicId } | { readonly kind: "background"; readonly id: MusicBackgroundId };

function sameSample(a: GuideSample | null, b: GuideSample): boolean {
  return a !== null && a.kind === b.kind && a.id === b.id;
}

function sampleScore(sample: GuideSample, scale: MusicalScaleId): BaseMusicalScore {
  return sample.kind === "planet"
    ? buildPlanetSampleScore(sample.id, scale)
    : buildBackgroundSampleScore(sample.id, scale);
}

/**
 * Visible "?" sound-guide button and accessible modal popup explaining the rules of every sound
 * (sweeping beam timing, pitch, aspect accents, duet stereo/cross-chart accents, all 10 planet
 * timbres and the four backgrounds with instant click-to-audition samples, endless play and the MP3 download).
 */
export default function ChartSoundGuide({
  context,
  scale,
  initialOpen = false,
}: ChartSoundGuideProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const controllerRef = useRef<ChartAudioController | null>(null);
  const pressedOutsideRef = useRef(false);

  const [open, setOpen] = useState(initialOpen);
  const [playingSample, setPlayingSample] = useState<GuideSample | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      controllerRef.current?.stop();
    }
  }, [open]);

  useEffect(() => {
    return () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, []);

  function ensureSampleController(): ChartAudioController {
    if (controllerRef.current) return controllerRef.current;
    const controller = createChartAudioController();
    controller.subscribe((snapshot) => {
      if (snapshot.status !== "playing") {
        setPlayingSample(null);
      }
    });
    controllerRef.current = controller;
    return controller;
  }

  function handleAudition(sample: GuideSample) {
    const controller = ensureSampleController();
    if (sameSample(playingSample, sample) && controller.getSnapshot().status === "playing") {
      controller.stop();
      setPlayingSample(null);
      return;
    }
    setPlayingSample(sample);
    void controller.play(sampleScore(sample, scale), 0).catch(() => {
      setPlayingSample(null);
    });
  }

  function handleClose() {
    controllerRef.current?.stop();
    setPlayingSample(null);
    setOpen(false);
  }

  function isPointerOutsideDialog(event: React.PointerEvent<HTMLDialogElement>): boolean {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  const triggerLabel = t("chartMusic.guide.openButton", "What do the sounds mean?");
  const triggerShort = t("chartMusic.guide.openButtonShort", "Sounds");
  const titleText = t("chartMusic.guide.title", "What each sound means");
  const closeLabel = t("chartMusic.guide.close", "Close sound guide");

  const rules = [
    {
      id: "beam",
      icon: Compass,
      accent: "#e8c969",
      title: t("chartMusic.guide.rules.beamTitle", "Sweeping beam & timing"),
      body: t(
        "chartMusic.guide.rules.beamBody",
        "The beam starts on the left edge (9 o’clock — House 1 cusp, or 0° Aries if birth time is unknown) and circles counter-clockwise in 24 seconds. Each planet sounds the instant the beam crosses it.",
      ),
    },
    {
      id: "pitch",
      icon: Music,
      accent: "#8fb6ff",
      title: t("chartMusic.guide.rules.pitchTitle", "Pitch & scale"),
      body: t(
        "chartMusic.guide.rules.pitchBody",
        "A planet’s zodiac position chooses its musical note within the selected scale (Celestial, Warm, or Nocturne). Inner and outer planets sit in their own registers from shimmering highs to deep bass.",
      ),
    },
    {
      id: "aspects",
      icon: Sparkles,
      accent: "#c084fc",
      title: t("chartMusic.guide.rules.aspectsTitle", "Aspect accents (paired voices)"),
      body: t(
        "chartMusic.guide.rules.aspectsBody",
        "When two planets share an enabled aspect, both timbres sound briefly together as the beam reaches the second planet (or together at their shared entry if simultaneous). Toggling an aspect in the wheel filter removes or restores its accent without shifting planet timing.",
      ),
    },
    {
      id: "duet",
      icon: Users,
      accent: "#34d399",
      title: t("chartMusic.guide.rules.duetTitle", "Duet stereo & cross-chart accents"),
      body: t(
        "chartMusic.guide.rules.duetBody",
        "In a duet, both beams start together at each ring’s left edge at equal speed. Chart A sits slightly left (gold beam) and Chart B slightly right (blue beam). You hear each chart’s natal accents plus cross-chart accents linking planets between the two charts.",
      ),
    },
  ];

  // Put the duet rule first when opened from the Duet section so the most relevant rule is on top.
  const orderedRules = context === "duet" ? [rules[3], rules[2], rules[0], rules[1]] : rules;

  return (
    <>
      <button
        type="button"
        data-music-sound-guide={context}
        aria-label={triggerLabel}
        title={triggerLabel}
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex min-h-[28px] items-center gap-1.5 rounded-full border border-[#8fb6ff]/35 bg-[#8fb6ff]/10 px-2.5 py-1 text-[11px] font-medium text-[#dbeafe] motion-safe:transition-colors hover:border-[#8fb6ff]/70 hover:bg-[#8fb6ff]/20 hover:text-white",
          FOCUS_RING,
        )}
      >
        <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[#8fb6ff]" aria-hidden="true" />
        <span>{triggerShort}</span>
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        data-sound-guide-dialog={open ? "open" : "closed"}
        data-sound-guide-context={context}
        onClose={handleClose}
        onPointerDown={(event) => {
          pressedOutsideRef.current = isPointerOutsideDialog(event);
        }}
        onPointerUp={(event) => {
          if (pressedOutsideRef.current && isPointerOutsideDialog(event)) {
            handleClose();
          }
          pressedOutsideRef.current = false;
        }}
        className="m-auto max-h-[86dvh] w-[min(94vw,44rem)] max-w-none flex-col overflow-hidden overscroll-contain rounded-2xl border border-white/15 bg-[#0c1122] p-0 text-foreground shadow-[0_24px_80px_rgba(0,0,0,0.75)] open:flex backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[#05070f]/80 backdrop:backdrop-blur-sm"
      >
        {open && (
          <>
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#e8c969]/40 bg-[#e8c969]/12 text-[#e8c969]">
                    <Layers className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h1 id={titleId} className="font-serif text-lg font-semibold text-[#e8c969] sm:text-xl">
                    {titleText}
                  </h1>
                </div>
                <p className="text-xs text-white/70">
                  {t(
                    "chartMusic.guide.subtitle",
                    "Every sound on the chart follows clear astrological rules. Tap any planet below to hear its voice.",
                  )}
                </p>
              </div>
              <button
                type="button"
                data-sound-guide-close=""
                aria-label={closeLabel}
                title={closeLabel}
                onClick={handleClose}
                className={cn(
                  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white/80 transition-colors hover:bg-white/15 hover:text-white",
                  FOCUS_RING,
                )}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable body */}
            <div className="space-y-5 overflow-y-auto px-5 py-4">
              {/* Sound rules */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8fb6ff]">
                  {t("chartMusic.guide.rulesHeading", "How the chart becomes music")}
                </h2>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {orderedRules.map((rule) => {
                    const Icon = rule.icon;
                    return (
                      <div
                        key={rule.id}
                        data-sound-guide-rule={rule.id}
                        className="rounded-xl border border-white/10 bg-white/[0.03] p-3"
                      >
                        <div className="flex items-center gap-2">
                          <Icon
                            className="h-4 w-4 shrink-0"
                            style={{ color: rule.accent }}
                            aria-hidden="true"
                          />
                          <h3 className="text-xs font-semibold text-white/95">{rule.title}</h3>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-white/72">{rule.body}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* All 10 planet voices */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8fb6ff]">
                    {t("chartMusic.guide.planetsHeading", "Each planet’s voice")}
                  </h2>
                  <span className="text-[11px] text-white/55">
                    {t("chartMusic.guide.tapToPreview", "Tap ▶ to hear a sample")}
                  </span>
                </div>

                <ul className="grid gap-2 sm:grid-cols-2" role="list">
                  {PLANET_MUSIC_IDS.map((planetId) => {
                    const timbre = PLANET_TIMBRES[planetId];
                    const register = registerOfPlanet(planetId);
                    const planetName = t(`natalChart.points.${planetId}`, planetId);
                    const timbreName = t(`chartMusic.timbres.${planetId}`, DEFAULT_TIMBRE_LABELS[planetId]);
                    const timbreDesc = t(
                      `chartMusic.guide.timbreDescriptions.${planetId}`,
                      DEFAULT_TIMBRE_DESCRIPTIONS[planetId],
                    );
                    const registerLabel = t(
                      `chartMusic.guide.registers.${register}`,
                      DEFAULT_REGISTER_LABELS[register],
                    );
                    const isSamplePlaying = sameSample(playingSample, { kind: "planet", id: planetId });
                    const sampleAria = t("chartMusic.guide.playSampleAria", {
                      planet: planetName,
                      timbre: timbreName,
                      defaultValue: `Play sample of ${planetName} (${timbreName})`,
                    });

                    return (
                      <li
                        key={planetId}
                        data-sound-guide-planet={planetId}
                        className={cn(
                          "flex items-start justify-between gap-2.5 rounded-xl border p-2.5 transition-colors",
                          isSamplePlaying
                            ? "border-[#e8c969]/65 bg-[#e8c969]/12"
                            : "border-white/10 bg-white/[0.025]",
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              aria-hidden="true"
                              className="font-serif text-base leading-none"
                              style={{ color: timbre.color }}
                            >
                              {PLANET_GLYPHS[planetId]}
                            </span>
                            <span className="text-xs font-semibold text-white">{planetName}</span>
                            <span className="text-[11px] font-medium text-[#e8c969]">
                              · {timbreName}
                            </span>
                            <span className="rounded-full border border-white/12 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-white/65">
                              {registerLabel}
                            </span>
                          </div>
                          <p className="text-[11px] leading-snug text-white/70">{timbreDesc}</p>
                        </div>

                        <button
                          type="button"
                          data-sound-sample={planetId}
                          aria-label={sampleAria}
                          title={sampleAria}
                          onClick={() => handleAudition({ kind: "planet", id: planetId })}
                          className={cn(
                            "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors",
                            FOCUS_RING,
                            isSamplePlaying
                              ? "border-[#e8c969] bg-[#e8c969]/25 text-[#fff4cc]"
                              : "border-white/15 bg-white/[0.04] text-white/80 hover:border-[#e8c969]/70 hover:text-[#f4de95]",
                          )}
                        >
                          {isSamplePlaying ? (
                            <Square className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Play className="h-3.5 w-3.5 translate-x-[0.5px]" aria-hidden="true" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* The four backgrounds, each with a sample */}
              <div data-sound-guide-backgrounds="" className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8fb6ff]">
                  {t("chartMusic.guide.backgroundsHeading")}
                </h2>
                <p className="text-xs leading-relaxed text-white/72">{t("chartMusic.guide.backgroundsNote")}</p>

                <ul className="grid gap-2 sm:grid-cols-2" role="list">
                  {GUIDE_BACKGROUNDS.map((backgroundId) => {
                    const name = t(`chartMusic.backgrounds.${backgroundId}`);
                    const isSamplePlaying = sameSample(playingSample, { kind: "background", id: backgroundId });
                    const sampleAria = t("chartMusic.guide.playBackgroundAria", { name });
                    return (
                      <li
                        key={backgroundId}
                        data-sound-guide-background={backgroundId}
                        className={cn(
                          "flex items-start justify-between gap-2.5 rounded-xl border p-2.5 transition-colors",
                          isSamplePlaying
                            ? "border-[#e8c969]/65 bg-[#e8c969]/12"
                            : "border-white/10 bg-white/[0.025]",
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="text-xs font-semibold text-white">{name}</span>
                          <p className="text-[11px] leading-snug text-white/70">
                            {t(`chartMusic.guide.backgrounds.${backgroundId}`)}
                          </p>
                        </div>

                        <button
                          type="button"
                          data-sound-sample-background={backgroundId}
                          aria-label={sampleAria}
                          title={sampleAria}
                          onClick={() => handleAudition({ kind: "background", id: backgroundId })}
                          className={cn(
                            "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors",
                            FOCUS_RING,
                            isSamplePlaying
                              ? "border-[#e8c969] bg-[#e8c969]/25 text-[#fff4cc]"
                              : "border-white/15 bg-white/[0.04] text-white/80 hover:border-[#e8c969]/70 hover:text-[#f4de95]",
                          )}
                        >
                          {isSamplePlaying ? (
                            <Square className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Play className="h-3.5 w-3.5 translate-x-[0.5px]" aria-hidden="true" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Endless play and the MP3 download */}
              <div data-sound-guide-endless="" className="space-y-1.5 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <p className="flex items-start gap-2 text-xs leading-relaxed text-white/72">
                  <Repeat className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e8c969]" aria-hidden="true" />
                  <span>{t("chartMusic.guide.endless")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs leading-relaxed text-white/72">
                  <Download className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8fb6ff]" aria-hidden="true" />
                  <span>{t("chartMusic.guide.download")}</span>
                </p>
              </div>

              {/* Solo tip */}
              <p className="rounded-xl border border-[#8fb6ff]/20 bg-[#8fb6ff]/8 px-3.5 py-2.5 text-xs leading-relaxed text-[#dbeafe]">
                {t(
                  "chartMusic.guide.soloTip",
                  "Tip: click any planet pill under the chart wheel to listen to that single planet in solo mode, then click Full ensemble to bring all voices back.",
                )}
              </p>
            </div>

            {/* Footer */}
            <div className="flex justify-end border-t border-white/10 px-5 py-3">
              <button
                type="button"
                onClick={handleClose}
                className={cn(
                  "inline-flex min-h-[34px] items-center rounded-full border border-[#e8c969]/60 bg-[#e8c969]/15 px-4 py-1.5 text-xs font-semibold text-[#f4de95] transition-colors hover:border-[#e8c969] hover:bg-[#e8c969]/25",
                  FOCUS_RING,
                )}
              >
                {t("chartMusic.guide.gotIt", "Got it")}
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
