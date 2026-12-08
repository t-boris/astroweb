import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check } from "lucide-react";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import { toAppLanguage, type AppLanguage } from "@/lib/language";
import {
  BODY_TIERS,
  aspectNature,
  buildWeekAgenda,
  exactDates,
  isExactWithin,
  isSelected,
  sharedDates,
  type AgendaDay,
  type AgendaItem,
  type CalendarFilters,
  type TransitSelection,
} from "@/lib/calendarModel";
import { calendarFilterKey } from "@/lib/helpKeys";
import {
  formatDateList,
  formatDayMonth,
  formatJournalDateLong,
  formatWeekday,
  type DateRange,
} from "@/lib/journalTimeline";
import type { JournalEntry, TransitInterval, TransitOccurrence } from "@/types/journal";
import { CalendarLegend, SectionHeading, TransitGlyphs } from "./CalendarParts";
import { TransitExplanation } from "./TransitExplanation";
import {
  EVENT_TONE,
  NATURE_TONES,
  explainInterval,
  explainOccurrence,
  explanationId,
  natureLabel,
  themeLine,
  transitTitle,
} from "./calendarText";
import { FOCUS_RING, intervalPeriod } from "./journalUi";

/** What the transit layer holds for the shown range; null while it is hidden, loading or failed. */
export interface CalendarTransits {
  occurrences: TransitOccurrence[];
  intervals: TransitInterval[];
}

export interface CalendarWeekProps {
  /** Monday..Sunday of the shown week. */
  range: DateRange;
  focusDate: string;
  today: string;
  entries: JournalEntry[];
  selectedEntryId: string | null;
  transits: CalendarTransits | null;
  filters: CalendarFilters;
  onFiltersChange: (filters: CalendarFilters) => void;
  selection: TransitSelection | null;
  /** An item was selected (selecting it again closes it); null closes the open explanation. */
  onSelectTransit: (selection: TransitSelection | null) => void;
  onSelectEntry: (entryId: string) => void;
  onFocusDate: (date: string) => void;
}

const NO_SHARED = new Set<string>();

/**
 * The week (DEC-013): the filters (DEC-027), the colour legend (DEC-025), the themes of the week as cards, the days
 * Monday to Sunday as a list in words, and the fast periods that are in effect but exact outside the week. Without the
 * transit layer the days show the events only. Every transit opens its explanation right under itself (DEC-026).
 */
export function CalendarWeek(props: CalendarWeekProps) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const { range, entries, transits, filters } = props;

  const agenda = useMemo(
    () => buildWeekAgenda(range, entries, transits?.occurrences ?? [], transits?.intervals ?? [], filters),
    [range, entries, transits, filters],
  );
  const shared = useMemo(() => (transits ? sharedDates(entries, transits.occurrences, filters) : NO_SHARED), [entries, transits, filters]);
  const weekHasEvents = agenda.days.some((d) => d.events.length > 0);
  const select = (next: TransitSelection) => props.onSelectTransit(next);
  const close = () => props.onSelectTransit(null);

  return (
    <div className="space-y-5" data-calendar-week="">
      <div className="atlas-week" role="group" aria-label={t("journal.timeline.week")}>
        {agenda.days.map(day => (
          <button key={day.date} type="button" aria-pressed={day.date === props.focusDate}
            aria-label={formatJournalDateLong(day.date, language)} onClick={() => props.onFocusDate(day.date)}>
            <span>{formatWeekday(day.date, language)}</span>
            <strong>{Number(day.date.slice(-2))}</strong>
            <i aria-hidden="true">{day.events.length ? "●" : day.items.length ? "⌒" : "·"}</i>
          </button>
        ))}
      </div>
      {transits && (
        <div className="space-y-3">
          <FilterChips t={t} filters={filters} counts={agenda.counts} onChange={props.onFiltersChange} />
          <CalendarLegend showShared />
        </div>
      )}

      {transits && filters.themes && (
        <section className="space-y-2" data-calendar-themes="">
          <SectionHeading helpKey="journal.themes" title={t("calendar.week.themes")} hint={t("calendar.week.themesHint")} />
          {agenda.themes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("calendar.week.noThemes")}</p>
          ) : (
            <ul className="grid gap-2 md:grid-flow-row-dense md:grid-cols-2">
              {agenda.themes.map((interval) => (
                <ThemeCard
                  key={interval.id}
                  t={t}
                  language={language}
                  interval={interval}
                  week={range}
                  expanded={isSelected(props.selection, "week:theme", interval.id)}
                  onSelect={() => select({ place: "week:theme", id: interval.id })}
                  onClose={close}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-2" data-calendar-days="">
        <SectionHeading helpKey="journal.days" title={t("calendar.week.days")} />
        <ol className="space-y-1.5">
          {agenda.days.map((day) => (
            <DayRow
              key={day.date}
              t={t}
              language={language}
              day={day}
              week={range}
              layerReady={transits !== null}
              focused={day.date === props.focusDate}
              isToday={day.date === props.today}
              shared={shared.has(day.date)}
              selectedEntryId={props.selectedEntryId}
              selection={props.selection}
              onSelect={select}
              onClose={close}
              onSelectEntry={props.onSelectEntry}
              onFocusDate={props.onFocusDate}
            />
          ))}
        </ol>
        {!weekHasEvents && <p className="text-xs text-muted-foreground">{t("journal.timeline.noEventsWeek")}</p>}
      </section>

      {transits && agenda.alsoActive.length > 0 && (
        <section className="space-y-2" data-calendar-also="">
          <SectionHeading helpKey="journal.alsoActive" title={t("calendar.week.alsoActive")} />
          <ul className="space-y-1.5">
            {agenda.alsoActive.map((interval) => (
              <AlsoActiveItem
                key={interval.id}
                t={t}
                language={language}
                interval={interval}
                week={range}
                expanded={isSelected(props.selection, "week:also", interval.id)}
                onSelect={() => select({ place: "week:also", id: interval.id })}
                onClose={close}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function FilterChips({
  t,
  filters,
  counts,
  onChange,
}: {
  t: TFunction;
  filters: CalendarFilters;
  counts: Record<keyof CalendarFilters, number>;
  onChange: (filters: CalendarFilters) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-calendar-filters="">
      <HelpBubble helpKey="journal.filters">
        <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{t("calendar.filters.label")}</span>
      </HelpBubble>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("calendar.filters.label")}>
        {BODY_TIERS.map((tier) => {
          const on = filters[tier];
          return (
            <button
              key={tier}
              type="button"
              aria-pressed={on}
              data-calendar-filter={tier}
              data-count={counts[tier]}
              onClick={() => onChange({ ...filters, [tier]: !on })}
              className={cn(
                "flex min-h-10 flex-col items-start rounded-xl border px-3 py-1 text-left transition-colors",
                FOCUS_RING,
                on ? "border-primary/70 bg-primary/15 text-foreground" : "border-border/60 bg-background/40 text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <span
                  className={cn("flex size-3.5 items-center justify-center rounded-[4px] border", on ? "border-primary bg-primary text-[#070a14]" : "border-border")}
                  aria-hidden="true"
                >
                  {on && <Check className="size-3" strokeWidth={3} />}
                </span>
                {t(calendarFilterKey(tier, "label"))}
                <span className="rounded-full bg-white/10 px-1.5 text-[11px] tabular-nums leading-4">{counts[tier]}</span>
              </span>
              <span className="text-[11px] leading-tight text-muted-foreground">{t(calendarFilterKey(tier, "hint"))}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface ItemProps {
  t: TFunction;
  language: AppLanguage;
  week: DateRange;
  expanded: boolean;
  onSelect: () => void;
  onClose: () => void;
}

/** A long theme of the week: words, colour, active dates, exact dates, one line of meaning, "exact this week". */
function ThemeCard({ t, language, interval, week, expanded, onSelect, onClose }: ItemProps & { interval: TransitInterval }) {
  const nature = aspectNature(interval.aspect);
  const tone = NATURE_TONES[nature];
  const title = transitTitle(t, interval, language);
  const dates = exactDates(interval);
  const exactThisWeek = isExactWithin(interval, week);
  const panelId = explanationId("week:theme", interval.id);
  return (
    <li
      className={cn("min-w-0", expanded && "md:col-span-2")}
      data-theme-card={interval.id}
      data-nature={nature}
      {...(exactThisWeek ? { "data-exact-this-week": "true" } : {})}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={t("calendar.explain.open", { name: title })}
        onClick={onSelect}
        className={cn(
          "flex w-full gap-3 rounded-xl border bg-background/30 p-3 text-left transition-colors hover:bg-white/[0.04]",
          tone.border,
          // Closed cards share a grid row and match its height; an open card spans the row alone and must leave room
          // for its explanation inside the same list item.
          expanded ? tone.soft : "h-full",
          FOCUS_RING,
        )}
      >
        <span className={cn("w-1 shrink-0 self-stretch rounded-full", tone.solid)} aria-hidden="true" />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-[15px] font-medium leading-snug text-foreground">
              {title} <TransitGlyphs transit={interval} />
            </span>
            {exactThisWeek && (
              <span className={cn("rounded-full border px-2 py-px text-[11px] font-medium", tone.border, tone.text)}>
                {t("calendar.week.exactThisWeek")}
              </span>
            )}
          </span>
          <span className="block text-xs text-muted-foreground">
            <span className={cn("font-medium", tone.text)}>{natureLabel(t, nature)}</span>
            {" · "}
            {t("calendar.explain.active", { period: intervalPeriod(t, interval, week, language, "short") })}
          </span>
          <span className="block text-xs text-muted-foreground">
            {dates.length > 0 ? t("calendar.week.exactOn", { date: formatDateList(dates, language) }) : t("calendar.explain.noExact")}
          </span>
          <span className="block text-xs text-foreground/80">{themeLine(t, interval)}</span>
        </span>
      </button>
      {expanded && <TransitExplanation id={panelId} transit={explainInterval(interval)} range={week} onClose={onClose} />}
    </li>
  );
}

/** One day of the week: its events first, then its shown exact transits in time order, or "quiet day". */
function DayRow({
  t,
  language,
  day,
  week,
  layerReady,
  focused,
  isToday,
  shared,
  selectedEntryId,
  selection,
  onSelect,
  onClose,
  onSelectEntry,
  onFocusDate,
}: {
  t: TFunction;
  language: AppLanguage;
  day: AgendaDay;
  week: DateRange;
  layerReady: boolean;
  focused: boolean;
  isToday: boolean;
  shared: boolean;
  selectedEntryId: string | null;
  selection: TransitSelection | null;
  onSelect: (selection: TransitSelection) => void;
  onClose: () => void;
  onSelectEntry: (entryId: string) => void;
  onFocusDate: (date: string) => void;
}) {
  const quiet = layerReady && day.events.length === 0 && day.items.length === 0;
  return (
    <li
      data-calendar-day={day.date}
      {...(isToday ? { "data-today": "true" } : {})}
      {...(focused ? { "data-focused": "true" } : {})}
      {...(shared ? { "data-shared": "true" } : {})}
      className={cn(
        "grid gap-x-3 gap-y-1.5 rounded-xl border border-border/40 bg-background/25 p-2 sm:grid-cols-[7.5rem_minmax(0,1fr)]",
        shared && "ring-1 ring-[#7dd3fc]/60",
        focused && "border-primary/70 bg-primary/[0.06]",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5 sm:flex-col sm:items-start">
        <button
          type="button"
          aria-pressed={focused}
          aria-label={formatJournalDateLong(day.date, language)}
          {...(isToday ? { "aria-current": "date" as const } : {})}
          onClick={() => onFocusDate(day.date)}
          className={cn(
            "flex items-baseline gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-white/5",
            FOCUS_RING,
            isToday ? "text-primary" : "text-foreground/90",
          )}
        >
          <span className="text-xs uppercase tracking-wide">{formatWeekday(day.date, language)}</span>
          <span className="font-serif text-base leading-tight">{formatDayMonth(day.date, language)}</span>
        </button>
        {isToday && (
          <span className="rounded-full bg-primary/20 px-2 py-px text-[10px] font-medium uppercase tracking-wide text-primary">
            {t("journal.timeline.today")}
          </span>
        )}
        {shared && (
          <span className="rounded-full border border-[#7dd3fc]/50 px-2 py-px text-[10px] font-medium text-sky-800" data-shared-badge="">
            {t("journal.timeline.sharedDate")}
          </span>
        )}
      </div>

      <div className="min-w-0 space-y-1">
        {day.events.length > 0 && (
          <ul className="space-y-1">
            {day.events.map((entry) => {
              const selected = entry.id === selectedEntryId;
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    data-marker="entry"
                    data-date={day.date}
                    aria-pressed={selected}
                    title={entry.note}
                    onClick={() => onSelectEntry(entry.id)}
                    className={cn(
                      "flex w-full gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors",
                      FOCUS_RING,
                      EVENT_TONE.border,
                      selected ? "bg-[#7dd3fc]/20" : cn(EVENT_TONE.soft, "hover:bg-[#7dd3fc]/15"),
                    )}
                  >
                    <span className={cn("w-1 shrink-0 self-stretch rounded-full", EVENT_TONE.solid)} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className={cn("block text-[10px] font-medium uppercase tracking-wide", EVENT_TONE.text)}>{t("calendar.week.yourEvent")}</span>
                      <span className="line-clamp-2 block break-words text-sm text-foreground">
                        {entry.note.length > 140 ? `${entry.note.slice(0, 140)}…` : entry.note}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {day.items.length > 0 && (
          <ul className="space-y-1">
            {day.items.map((item) => (
              <DayItem
                key={item.occurrence.id}
                t={t}
                language={language}
                item={item}
                week={week}
                expanded={isSelected(selection, "week:day", item.occurrence.id)}
                onSelect={() => onSelect({ place: "week:day", id: item.occurrence.id })}
                onClose={onClose}
              />
            ))}
          </ul>
        )}
        {quiet && (
          <p className="px-1 py-1 text-sm text-muted-foreground" data-quiet-day="">
            {t("calendar.week.quietDay")}
          </p>
        )}
      </div>
    </li>
  );
}

/** An exact transit of the day with its time; a fast one gives its active dates, a long theme says it peaks. */
function DayItem({ t, language, item, week, expanded, onSelect, onClose }: ItemProps & { item: AgendaItem }) {
  const { occurrence, interval, peak } = item;
  const nature = aspectNature(occurrence.aspect);
  const tone = NATURE_TONES[nature];
  const title = transitTitle(t, occurrence, language);
  const panelId = explanationId("week:day", occurrence.id);
  return (
    <li data-agenda-item={occurrence.id} data-nature={nature} {...(peak ? { "data-peak": "true" } : {})}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={t("calendar.explain.open", { name: title })}
        onClick={onSelect}
        className={cn(
          "flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors hover:bg-white/[0.04]",
          tone.border,
          expanded ? tone.soft : "bg-background/20",
          FOCUS_RING,
        )}
      >
        <span className={cn("w-1 shrink-0 self-stretch rounded-full", tone.solid)} aria-hidden="true" />
        <span className="w-11 shrink-0 pt-px text-xs tabular-nums text-muted-foreground">{occurrence.time}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-snug text-foreground">
            {title}
            {occurrence.retrograde && <span aria-hidden="true"> ℞</span>} <TransitGlyphs transit={occurrence} />
          </span>
          {peak ? (
            <span className={cn("mt-0.5 inline-block rounded-full border px-2 py-px text-[11px] font-medium", tone.border, tone.text)}>
              {t("calendar.week.peak")}
            </span>
          ) : (
            interval && (
              <span className="block text-xs text-muted-foreground">
                {t("calendar.week.activeSpan", { period: intervalPeriod(t, interval, week, language, "short") })}
              </span>
            )
          )}
        </span>
      </button>
      {expanded && <TransitExplanation id={panelId} transit={explainOccurrence(occurrence, interval)} range={week} onClose={onClose} />}
    </li>
  );
}

/** A fast period active in the week whose exact pass falls outside it. */
function AlsoActiveItem({ t, language, interval, week, expanded, onSelect, onClose }: ItemProps & { interval: TransitInterval }) {
  const nature = aspectNature(interval.aspect);
  const tone = NATURE_TONES[nature];
  const title = transitTitle(t, interval, language);
  const dates = exactDates(interval);
  const panelId = explanationId("week:also", interval.id);
  return (
    <li data-also-active={interval.id} data-nature={nature}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={t("calendar.explain.open", { name: title })}
        onClick={onSelect}
        className={cn(
          "flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors hover:bg-white/[0.04]",
          tone.border,
          expanded ? tone.soft : "bg-background/20",
          FOCUS_RING,
        )}
      >
        <span className={cn("w-1 shrink-0 self-stretch rounded-full", tone.solid)} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-snug text-foreground">
            {title} <TransitGlyphs transit={interval} />
          </span>
          <span className="block text-xs text-muted-foreground">
            {t("calendar.week.activeSpan", { period: intervalPeriod(t, interval, week, language, "short") })}
            {dates.length > 0 && <> · {t("calendar.week.exactOn", { date: formatDateList(dates, language) })}</>}
          </span>
        </span>
      </button>
      {expanded && <TransitExplanation id={panelId} transit={explainInterval(interval)} range={week} onClose={onClose} />}
    </li>
  );
}
