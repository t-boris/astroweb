import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Repeat } from "lucide-react";
import { MUSIC_BACKGROUND_IDS, type MusicBackgroundId } from "@astroweb/chart-core";
import { HelpBubble } from "@/components/HelpBubble";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";
import type { BackgroundSuggestion } from "./chartMusicModel";

/**
 * The background chips and the endless-play toggle of the chart music (chart music REQ-003, REQ-004, DEC-002,
 * DEC-006). The single chart's bar and the duet use the same controls in their own look ("bar" and "duet").
 */

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

/** Option chips of the single chart's bar (scale and background). */
export const BAR_CHIP_CLASS = `min-h-[28px] rounded-full border px-2.5 py-0.5 text-[11px] font-medium motion-safe:transition-colors ${FOCUS_RING} border-white/12 bg-white/[0.03] text-white/65 hover:border-white/30 hover:text-white/90 aria-[pressed=true]:border-[#8fb6ff]/60 aria-[pressed=true]:bg-[#5b8def]/20 aria-[pressed=true]:text-[#eaf0ff]`;

/** Option chips of the duet (scale and background). */
export const DUET_CHIP_CLASS = `rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${FOCUS_RING} border-border/50 text-muted-foreground hover:border-border hover:text-foreground aria-[pressed=true]:border-[#e8c969]/70 aria-[pressed=true]:bg-[#e8c969]/15 aria-[pressed=true]:text-[#e8c969]`;

type Tone = "bar" | "duet";

const LABEL_CLASS: Record<Tone, string> = {
  bar: "text-[11px] uppercase tracking-wider text-white/50",
  duet: "text-[11px] uppercase tracking-wider text-muted-foreground",
};

const NOTE_CLASS: Record<Tone, string> = {
  bar: "text-[11px] leading-snug text-white/65",
  duet: "text-xs leading-snug text-muted-foreground",
};

const REPEAT_CLASS: Record<Tone, string> = {
  bar: `inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-white/80 motion-safe:transition-colors hover:border-white/35 hover:text-white aria-[pressed=true]:border-[#8fb6ff]/65 aria-[pressed=true]:bg-[#5b8def]/20 aria-[pressed=true]:text-white ${FOCUS_RING}`,
  duet: cn(
    buttonVariants({ variant: "outline", size: "sm" }),
    "aria-[pressed=true]:border-[#e8c969]/70 aria-[pressed=true]:bg-[#e8c969]/15 aria-[pressed=true]:text-[#e8c969]",
  ),
};

export interface MusicBackgroundPickerProps {
  value: MusicBackgroundId;
  /** The background that suits the chart (both charts in the duet), or null when no element leads. */
  suggestion: BackgroundSuggestion | null;
  onSelect: (background: MusicBackgroundId) => void;
  /** Whose charts the suggestion speaks of: the listener's chart, or the two charts of the duet. */
  scope: "single" | "duet";
  tone: Tone;
}

/**
 * "Background" with its five chips; the chip that suits the chart carries ✦ and a line under the chips says why.
 * The suggestion is a hint only: nothing is switched on by itself (DEC-002).
 */
export function MusicBackgroundPicker({ value, suggestion, onSelect, scope, tone }: MusicBackgroundPickerProps) {
  const { t } = useTranslation();
  const label = t("chartMusic.background.label");
  const suggestionId = useId();
  const chipClass = tone === "bar" ? BAR_CHIP_CLASS : DUET_CHIP_CLASS;

  return (
    <div data-music-background="" className="space-y-1.5">
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
        <HelpBubble helpKey="chartMusic.background" label={label}>
          <span className={cn("mr-1", LABEL_CLASS[tone])}>{label}</span>
        </HelpBubble>
        {MUSIC_BACKGROUND_IDS.map((id) => {
          const suggested = suggestion?.background === id;
          return (
            <button
              key={id}
              type="button"
              data-music-background-option={id}
              data-music-background-suggested={suggested ? "" : undefined}
              aria-pressed={value === id}
              aria-describedby={suggested ? suggestionId : undefined}
              onClick={() => onSelect(id)}
              className={chipClass}
            >
              {t(`chartMusic.backgrounds.${id}`)}
              {suggested && (
                <span aria-hidden="true" className="ml-1 text-[#e8c969]">
                  ✦
                </span>
              )}
            </button>
          );
        })}
      </div>
      {suggestion && (
        <p id={suggestionId} data-music-background-suggestion={suggestion.background} className={NOTE_CLASS[tone]}>
          <span className="font-medium text-[#e8c969]">
            <span aria-hidden="true">✦ </span>
            {scope === "duet" ? t("chartMusic.background.suitsDuet") : t("chartMusic.background.suits")}
          </span>
          {" · "}
          {scope === "duet"
            ? t(`chartMusic.background.reasonDuet.${suggestion.element}`)
            : t(`chartMusic.background.reason.${suggestion.element}`)}
        </p>
      )}
    </div>
  );
}

export interface MusicRepeatToggleProps {
  loop: boolean;
  onToggle: () => void;
  tone: Tone;
}

/** "Play without stopping": a toggle next to Play (DEC-004). */
export function MusicRepeatToggle({ loop, onToggle, tone }: MusicRepeatToggleProps) {
  const { t } = useTranslation();
  const label = t("chartMusic.repeat");
  return (
    <HelpBubble helpKey="chartMusic.repeat" actionable label={label}>
      <button type="button" data-music-repeat="" aria-pressed={loop} onClick={onToggle} className={REPEAT_CLASS[tone]}>
        <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </button>
    </HelpBubble>
  );
}
