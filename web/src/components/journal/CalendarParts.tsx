import { useTranslation } from "react-i18next";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import { ASPECT_NATURES } from "@/lib/calendarModel";
import { calendarNatureKey } from "@/lib/helpKeys";
import { EVENT_TONE, NATURE_TONES, type TransitKey } from "./calendarText";
import { aspectGlyph, journalPointGlyph } from "./journalUi";

/** Small glyphs next to the words of a transit; hidden from screen readers, which read the words. */
export function TransitGlyphs({ transit, className }: { transit: TransitKey; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("whitespace-nowrap text-[0.9em] text-muted-foreground [font-family:serif]", className)}>
      {journalPointGlyph(transit.body)} {aspectGlyph(transit.aspect)} {journalPointGlyph(transit.target)}
    </span>
  );
}

/** A heading of a calendar section with its "?" and an optional hint. */
export function SectionHeading({ helpKey, title, hint }: { helpKey: string; title: string; hint?: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <HelpBubble helpKey={helpKey}>
        <h4 className="text-xs font-medium uppercase tracking-[0.16em] text-[#8fb6ff]">{title}</h4>
      </HelpBubble>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

/**
 * What the colours mean (DEC-025): the three characters of an aspect and the owner's events, and, when a date can be
 * shared, what a shared date is. Each part has its "?".
 */
export function CalendarLegend({ showShared }: { showShared: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-start gap-x-5 gap-y-2 text-xs text-muted-foreground" data-calendar-legend="">
      <HelpBubble helpKey="journal.colors">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {ASPECT_NATURES.map((nature) => (
            <li key={nature} className="inline-flex items-center gap-1.5" data-legend-nature={nature}>
              <span className={cn("size-2.5 shrink-0 rounded-full", NATURE_TONES[nature].solid)} aria-hidden="true" />
              <span className={cn("font-medium", NATURE_TONES[nature].text)}>{t(calendarNatureKey(nature, "label"))}</span>
              <span className="hidden sm:inline">· {t(calendarNatureKey(nature, "legend"))}</span>
            </li>
          ))}
          <li className="inline-flex items-center gap-1.5" data-legend-events="">
            <span className={cn("size-2.5 shrink-0 rounded-full", EVENT_TONE.solid)} aria-hidden="true" />
            <span className={cn("font-medium", EVENT_TONE.text)}>{t("journal.timeline.events")}</span>
          </li>
        </ul>
      </HelpBubble>
      {showShared && (
        <HelpBubble helpKey="journal.sharedDate">
          <span className="inline-flex items-center gap-1.5" data-shared-legend="">
            <span className="size-3 shrink-0 rounded-sm ring-2 ring-[#7dd3fc]/70" aria-hidden="true" />
            <span>
              <span className="font-medium text-foreground/90">{t("journal.timeline.sharedDate")}</span>
              {" · "}
              {t("journal.timeline.sharedDateLegend")}
            </span>
          </span>
        </HelpBubble>
      )}
    </div>
  );
}
