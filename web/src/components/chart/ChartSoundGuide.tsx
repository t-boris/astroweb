import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Compass, Download, Music, Play, Repeat, Square, Users, X } from "lucide-react";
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
import { AtlasIcon } from "@/components/ui/atlas-icon";
import "./sound-guide.css";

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
 * Sound-guide button and accessible modal popup explaining the rules of every sound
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
  const [chapter, setChapter] = useState<"voices" | "backgrounds" | "rules">(context === "duet" ? "rules" : "voices");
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
      icon: <Compass size={21} aria-hidden="true" />,
      title: t("chartMusic.guide.rules.beamTitle", "Sweeping beam & timing"),
      body: t(
        "chartMusic.guide.rules.beamBody",
        "The beam starts on the left edge (9 o’clock — House 1 cusp, or 0° Aries if birth time is unknown) and circles counter-clockwise in 24 seconds. Each planet sounds the instant the beam crosses it.",
      ),
    },
    {
      id: "pitch",
      icon: <Music size={21} aria-hidden="true" />,
      title: t("chartMusic.guide.rules.pitchTitle", "Pitch & scale"),
      body: t(
        "chartMusic.guide.rules.pitchBody",
        "A planet’s zodiac position chooses its musical note within the selected scale (Celestial, Warm, or Nocturne). Inner and outer planets sit in their own registers from shimmering highs to deep bass.",
      ),
    },
    {
      id: "aspects",
      icon: <AtlasIcon name="aspect" />,
      title: t("chartMusic.guide.rules.aspectsTitle", "Aspect accents (paired voices)"),
      body: t(
        "chartMusic.guide.rules.aspectsBody",
        "When two planets share an enabled aspect, both timbres sound briefly together as the beam reaches the second planet (or together at their shared entry if simultaneous). Toggling an aspect in the wheel filter removes or restores its accent without shifting planet timing.",
      ),
    },
    {
      id: "duet",
      icon: <Users size={21} aria-hidden="true" />,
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
        aria-haspopup="dialog"
        onClick={() => {
          setChapter(context === "duet" ? "rules" : "voices");
          setOpen(true);
        }}
        className="sound-guide-trigger"
      >
        <AtlasIcon name="sound" />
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
        className="sound-guide open:flex"
      >
        {open && (
          <>
            <header className="sound-guide-heading">
              <div className="sound-guide-emblem"><AtlasIcon name="sound" /></div>
              <h2 id={titleId}>{titleText}</h2>
              <button type="button" data-sound-guide-close="" aria-label={closeLabel}
                onClick={handleClose} className="sound-guide-close"><X size={19} aria-hidden="true" /></button>
            </header>
            <div className="sound-guide-index" role="group" aria-labelledby={titleId}>
              {(["voices", "backgrounds", "rules"] as const).map(id => (
                <button key={id} type="button" aria-pressed={chapter === id} aria-controls={`${titleId}-${id}`}
                  onClick={() => {
                    if (chapter !== id) {
                      controllerRef.current?.stop();
                      setChapter(id);
                    }
                  }}>
                  {t(`chartMusic.guide.chapters.${id}`)}
                </button>
              ))}
            </div>
            <section hidden={chapter !== "voices"} id={`${titleId}-voices`} className="sound-guide-page" aria-label={t("chartMusic.guide.planetsHeading")}>
              <h3>{t("chartMusic.guide.planetsHeading")}</h3>
              <p>{t("chartMusic.guide.tapToPreview")}</p>
              <ul className="sound-guide-list">
                {PLANET_MUSIC_IDS.map(planetId => {
                  const planet = t(`natalChart.points.${planetId}`, planetId);
                  const timbre = t(`chartMusic.timbres.${planetId}`, DEFAULT_TIMBRE_LABELS[planetId]);
                  const register = registerOfPlanet(planetId);
                  const sample: GuideSample = { kind: "planet", id: planetId };
                  const active = sameSample(playingSample, sample);
                  return (
                    <li key={planetId} data-sound-guide-planet={planetId} data-playing={active}>
                      <span className="sound-guide-glyph" aria-hidden="true">{PLANET_GLYPHS[planetId]}</span>
                      <div>
                        <h4>{planet} <span>· {timbre}</span></h4>
                        <span className="sound-guide-register">{t(`chartMusic.guide.registers.${register}`, DEFAULT_REGISTER_LABELS[register])}</span>
                        <p>{t(`chartMusic.guide.timbreDescriptions.${planetId}`, DEFAULT_TIMBRE_DESCRIPTIONS[planetId])}</p>
                      </div>
                      <button type="button" className="sound-guide-play" data-sound-sample={planetId}
                        aria-pressed={active} aria-label={t("chartMusic.guide.playSampleAria", {planet, timbre})}
                        onClick={() => handleAudition(sample)}>
                        {active ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="sound-guide-note">{t("chartMusic.guide.soloTip")}</p>
            </section>

            <section hidden={chapter !== "backgrounds"} id={`${titleId}-backgrounds`} className="sound-guide-page"
              data-sound-guide-backgrounds="" aria-label={t("chartMusic.guide.backgroundsHeading")}>
              <h3>{t("chartMusic.guide.backgroundsHeading")}</h3>
              <p>{t("chartMusic.guide.backgroundsNote")}</p>
              <ul className="sound-guide-list">
                {GUIDE_BACKGROUNDS.map(id => {
                  const name = t(`chartMusic.backgrounds.${id}`);
                  const sample: GuideSample = { kind: "background", id };
                  const active = sameSample(playingSample, sample);
                  return (
                    <li key={id} data-sound-guide-background={id} data-playing={active}>
                      <div><h4>{name}</h4><p>{t(`chartMusic.guide.backgrounds.${id}`)}</p></div>
                      <button type="button" className="sound-guide-play" data-sound-sample-background={id}
                        aria-label={t("chartMusic.guide.playBackgroundAria", {name})} aria-pressed={active} onClick={() => handleAudition(sample)}>
                        {active ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section hidden={chapter !== "rules"} id={`${titleId}-rules`} className="sound-guide-page"
              aria-label={t("chartMusic.guide.rulesHeading")}>
              <h3>{t("chartMusic.guide.rulesHeading")}</h3>
              <p>{t("chartMusic.guide.subtitle")}</p>
              <div className="sound-guide-rules">
                {orderedRules.map(({id, title, body, icon}) => (
                  <div key={id} data-sound-guide-rule={id}>
                    {icon}
                    <div><h4>{title}</h4><p>{body}</p></div>
                  </div>
                ))}
              </div>
              <div data-sound-guide-endless="" className="sound-guide-notes">
                <p><Repeat aria-hidden="true" />{t("chartMusic.guide.endless")}</p>
                <p><Download aria-hidden="true" />{t("chartMusic.guide.download")}</p>
              </div>
            </section>
            <footer className="sound-guide-footer">
              <button type="button" onClick={handleClose} className="atlas-dial">{t("chartMusic.guide.gotIt")}</button>
            </footer>
          </>
        )}
      </dialog>
    </>
  );
}
