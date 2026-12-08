import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Repeat } from "lucide-react";
import { MUSIC_BACKGROUND_IDS, type MusicBackgroundId } from "@astroweb/chart-core";
import { HelpBubble } from "@/components/HelpBubble";
import type { BackgroundSuggestion } from "./chartMusicModel";

/**
 * The background chips and the endless-play toggle of the chart music (chart music REQ-003, REQ-004, DEC-002,
 * DEC-006). The single chart's bar and the duet share these controls.
 */

export interface MusicBackgroundPickerProps {
  value: MusicBackgroundId;
  /** The background that suits the chart (both charts in the duet), or null when no element leads. */
  suggestion: BackgroundSuggestion | null;
  onSelect: (background: MusicBackgroundId) => void;
  /** Whose charts the suggestion speaks of: the listener's chart, or the two charts of the duet. */
  scope: "single" | "duet";
}

/**
 * "Background" with its five chips; the chip that suits the chart carries ✦ and a line under the chips says why.
 * The suggestion is a hint only: nothing is switched on by itself (DEC-002).
 */
export function MusicBackgroundPicker({ value, suggestion, onSelect, scope }: MusicBackgroundPickerProps) {
  const { t } = useTranslation();
  const label = t("chartMusic.background.label");
  const suggestionId = useId();

  return (
    <div data-music-background="" className="space-y-1.5">
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
        <HelpBubble helpKey="chartMusic.background" label={label}>
          <span className="mr-1 text-xs text-muted-foreground">{label}</span>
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
              className="music-key"
            >
              {t(`chartMusic.backgrounds.${id}`)}
              {suggested && (
                <span aria-hidden="true" className="ml-1 text-brass">
                  ✦
                </span>
              )}
            </button>
          );
        })}
      </div>
      {suggestion && (
        <p id={suggestionId} data-music-background-suggestion={suggestion.background} className="text-xs text-muted-foreground">
          <span className="font-medium text-brass">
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
}

/** "Play without stopping": a toggle next to Play (DEC-004). */
export function MusicRepeatToggle({ loop, onToggle }: MusicRepeatToggleProps) {
  const { t } = useTranslation();
  const label = t("chartMusic.repeat");
  return (
    <HelpBubble helpKey="chartMusic.repeat" actionable label={label}>
      <button type="button" data-music-repeat="" aria-pressed={loop} onClick={onToggle} className="music-key">
        <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </button>
    </HelpBubble>
  );
}
