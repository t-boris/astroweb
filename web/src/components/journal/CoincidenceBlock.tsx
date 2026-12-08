import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { cn } from "@/lib/utils";
import { toAppLanguage, type AppLanguage } from "@/lib/language";
import { aspectNature, intervalsByExact, isSelected, type SelectionPlace, type TransitSelection } from "@/lib/calendarModel";
import type { DateRange } from "@/lib/journalTimeline";
import type { TransitInterval, TransitOccurrence } from "@/types/journal";
import { TransitGlyphs } from "./CalendarParts";
import { TransitExplanation } from "./TransitExplanation";
import { EVENT_TONE, NATURE_TONES, explainInterval, explainOccurrence, explanationId, transitTitle, type ExplainedTransit } from "./calendarText";
import { FOCUS_RING, intervalPeriod } from "./journalUi";

/** What the selected entry's date shares with the transit layer: only the transits the filters show (DEC-027). */
export interface Coincidences {
  /** The entry's saved date. */
  date: string;
  /** Shown exact transits dated on it: these alone make it a shared date. */
  occurrences: TransitOccurrence[];
  /** Shown intervals active on it, listed separately with their dates. */
  intervals: TransitInterval[];
}

export interface CoincidenceBlockProps extends Coincidences {
  selection: TransitSelection | null;
  onSelectTransit: (selection: TransitSelection | null) => void;
}

/**
 * The shown exact transits on the selected entry's date and, in a separate list, the shown transit periods active on
 * it, each in words and colour and each opening its explanation in place. Both are framed as prompts for reflection:
 * the texts never say that a transit caused or predicted the event.
 */
export function CoincidenceBlock({ date, occurrences, intervals, selection, onSelectTransit }: CoincidenceBlockProps) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  if (occurrences.length === 0 && intervals.length === 0) return null;
  const day = { start: date, end: date };
  const owners = intervalsByExact(intervals);
  const item = (place: SelectionPlace, id: string, transit: ExplainedTransit, detail: string) => (
    <CoincidenceItem
      key={id}
      t={t}
      language={language}
      place={place}
      id={id}
      transit={transit}
      detail={detail}
      day={day}
      expanded={isSelected(selection, place, id)}
      onSelect={() => onSelectTransit({ place, id })}
      onClose={() => onSelectTransit(null)}
    />
  );

  return (
    <div className="space-y-3" data-coincidence="">
      {occurrences.length > 0 && (
        <section className={cn("space-y-2.5 rounded-xl border p-4", EVENT_TONE.border, EVENT_TONE.soft)} data-coincidence-exact="">
          <h4 className={cn("flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.18em]", EVENT_TONE.text)}>
            <span aria-hidden="true">◆</span>
            {t("journal.coincidence.heading")}
          </h4>
          <p className="text-sm text-foreground/90">{t("journal.coincidence.intro", { count: occurrences.length })}</p>
          <ul className="space-y-1">
            {occurrences.map((o) => item("entry:exact", o.id, explainOccurrence(o, owners.get(o.id) ?? null), o.time))}
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("journal.coincidence.prompt")}</p>
        </section>
      )}

      {intervals.length > 0 && (
        <section className="space-y-2.5 rounded-xl border border-border/50 bg-background/30 p-4" data-coincidence-periods="">
          <h4 className="text-xs font-medium uppercase tracking-[0.18em] text-[#b9d0ff]">{t("journal.coincidence.periodsHeading")}</h4>
          <p className="text-sm text-foreground/90">{t("journal.coincidence.periodsIntro", { count: intervals.length })}</p>
          <ul className="space-y-1">
            {intervals.map((interval) =>
              item("entry:active", interval.id, explainInterval(interval), intervalPeriod(t, interval, day, language, "short")),
            )}
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("journal.coincidence.periodsPrompt")}</p>
        </section>
      )}
    </div>
  );
}

function CoincidenceItem({
  t,
  language,
  place,
  id,
  transit,
  detail,
  day,
  expanded,
  onSelect,
  onClose,
}: {
  t: TFunction;
  language: AppLanguage;
  place: SelectionPlace;
  id: string;
  transit: ExplainedTransit;
  /** The time of an exact transit, or the dates of a period. */
  detail: string;
  day: DateRange;
  expanded: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const nature = aspectNature(transit.aspect);
  const tone = NATURE_TONES[nature];
  const title = transitTitle(t, transit, language);
  const panelId = explanationId(place, id);
  return (
    <li data-coincidence-item={id} data-nature={nature} {...(place === "entry:active" ? { "data-coincidence-period": id } : {})}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={t("calendar.explain.open", { name: title })}
        onClick={onSelect}
        className={cn(
          "flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left text-sm transition-colors hover:bg-white/[0.04]",
          tone.border,
          expanded ? tone.soft : "bg-background/20",
          FOCUS_RING,
        )}
      >
        <span className={cn("w-1 shrink-0 self-stretch rounded-full", tone.solid)} aria-hidden="true" />
        <span className="min-w-0 flex-1 leading-snug text-foreground">
          {title} <TransitGlyphs transit={transit} />
          <span className="block text-xs text-muted-foreground">{detail}</span>
        </span>
      </button>
      {expanded && <TransitExplanation id={panelId} transit={transit} range={day} onClose={onClose} />}
    </li>
  );
}
