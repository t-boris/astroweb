import { useMemo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import { toAppLanguage, type AppLanguage } from "@/lib/language";
import {
  aspectNature,
  axisPoint,
  axisSpan,
  buildYearThemes,
  isSelected,
  sharedDates,
  type CalendarFilters,
  type TransitSelection,
  type YearTheme,
} from "@/lib/calendarModel";
import {
  formatJournalDate,
  formatMonthName,
  groupByDate,
  inRange,
  yearMonths,
  yearRange,
  type DateRange,
  type MonthInfo,
} from "@/lib/journalTimeline";
import type { JournalEntry } from "@/types/journal";
import { CalendarLegend, TransitGlyphs } from "./CalendarParts";
import type { CalendarTransits } from "./CalendarWeek";
import { TransitExplanation } from "./TransitExplanation";
import { EVENT_TONE, NATURE_TONES, explainInterval, explanationId, transitTitle } from "./calendarText";
import { FOCUS_RING, intervalPeriod } from "./journalUi";

export interface CalendarYearProps {
  year: number;
  today: string;
  entries: JournalEntry[];
  selectedEntryId: string | null;
  transits: CalendarTransits | null;
  /** Decide only which dates count as shared; the long themes of the year ignore them (DEC-027). */
  filters: CalendarFilters;
  selection: TransitSelection | null;
  onSelectTransit: (selection: TransitSelection | null) => void;
  onSelectEntry: (entryId: string) => void;
  /** A month heading: open the week of this date (the month's first day). */
  onOpenWeek: (date: string) => void;
}

const NO_SHARED = new Set<string>();

/** The label column and the year axis; on narrow screens the label sits above its track. */
const ROW_GRID = "grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-center";

/** One column per month, as wide as its days, so the month headings line up with the dates on the axis. */
function monthColumns(months: MonthInfo[]): CSSProperties {
  return { gridTemplateColumns: months.map((m) => `${m.days}fr`).join(" ") };
}

const percent = (fraction: number) => `${(fraction * 100).toFixed(3)}%`;

/**
 * The year (DEC-027): the owner's events on their dates and one row per long theme (Jupiter to Pluto) active in the
 * year, labelled in words, coloured by character, spanning its active dates, with a marker on each exact date. No
 * per-day counters. A month heading opens the week of its first day, where the day-to-day transits are.
 */
export function CalendarYear(props: CalendarYearProps) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const { year, entries, transits } = props;
  const span = yearRange(year);
  const months = yearMonths(year);
  const columns = monthColumns(months);

  const themes = useMemo(() => (transits ? buildYearThemes(yearRange(year), transits.intervals) : []), [transits, year]);
  const shared = useMemo(
    () => (transits ? sharedDates(entries, transits.occurrences, props.filters) : NO_SHARED),
    [entries, transits, props.filters],
  );
  const todayInYear = inRange(props.today, span) ? props.today : null;

  return (
    <div className="space-y-4" data-calendar-year="">
      {transits && (
        <div className="space-y-2">
          <CalendarLegend showShared />
          <p className="text-xs text-muted-foreground" data-week-hint="">
            {t("calendar.year.weekHint")}
          </p>
        </div>
      )}

      <div className="space-y-2">
        <div className={ROW_GRID}>
          <span className="hidden sm:block" aria-hidden="true" />
          <div className="grid" style={columns} data-year-months="">
            {months.map((m) => {
              const longName = formatMonthName(year, m.month, language, "long");
              return (
                <button
                  key={m.month}
                  type="button"
                  data-open-month={m.first}
                  aria-label={t("calendar.year.openMonth", { month: longName, date: formatJournalDate(m.first, language) })}
                  title={t("calendar.year.openMonth", { month: longName, date: formatJournalDate(m.first, language) })}
                  onClick={() => props.onOpenWeek(m.first)}
                  className={cn(
                    "min-w-0 truncate rounded-md border-l border-border/30 px-0.5 py-1 text-center text-[11px] font-medium text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground sm:text-xs",
                    FOCUS_RING,
                  )}
                >
                  <span aria-hidden="true" className="sm:hidden">
                    {formatMonthName(year, m.month, language, "narrow")}
                  </span>
                  <span aria-hidden="true" className="hidden sm:inline">
                    {formatMonthName(year, m.month, language, "short")}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <EventsTrack
          t={t}
          language={language}
          year={span}
          entries={entries}
          shared={shared}
          columns={columns}
          today={todayInYear}
          selectedEntryId={props.selectedEntryId}
          onSelectEntry={props.onSelectEntry}
        />

        {transits && (
          <section className="space-y-1.5 pt-2" data-year-themes="">
            <HelpBubble helpKey="journal.yearThemes">
              <h4 className="text-xs font-medium uppercase tracking-[0.16em] text-[#8fb6ff]">{t("calendar.year.themes")}</h4>
            </HelpBubble>
            {themes.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("calendar.year.noThemes")}</p>
            ) : (
              <ul className="space-y-1">
                {themes.map((theme) => (
                  <ThemeRow
                    key={theme.interval.id}
                    t={t}
                    language={language}
                    theme={theme}
                    year={span}
                    columns={columns}
                    today={todayInYear}
                    expanded={isSelected(props.selection, "year:theme", theme.interval.id)}
                    onSelect={() => props.onSelectTransit({ place: "year:theme", id: theme.interval.id })}
                    onClose={() => props.onSelectTransit(null)}
                  />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

/** Faint month boundaries and today's line behind a track. */
function TrackBackdrop({ columns, year, today }: { columns: CSSProperties; year: DateRange; today: string | null }) {
  return (
    <>
      <span className="pointer-events-none absolute inset-0 grid" style={columns} aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="border-l border-border/25" />
        ))}
      </span>
      {today && (
        <span
          className="pointer-events-none absolute inset-y-0 w-px bg-[#8fb6ff]/60"
          style={{ left: percent(axisPoint(today, year)) }}
          aria-hidden="true"
          data-today-line=""
        />
      )}
    </>
  );
}

/** Arrow keys, Home and End move between the markers of the events track, so it is a single tab stop. */
function moveWithinTrack(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const markers = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-marker="event"]'));
  const index = markers.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? markers.length - 1
        : Math.min(markers.length - 1, Math.max(0, index + (event.key === "ArrowRight" ? 1 : -1)));
  event.preventDefault();
  markers[next]?.focus();
}

function EventsTrack({
  t,
  language,
  year,
  entries,
  shared,
  columns,
  today,
  selectedEntryId,
  onSelectEntry,
}: {
  t: TFunction;
  language: AppLanguage;
  year: DateRange;
  entries: JournalEntry[];
  shared: Set<string>;
  columns: CSSProperties;
  today: string | null;
  selectedEntryId: string | null;
  onSelectEntry: (entryId: string) => void;
}) {
  const byDate = useMemo(() => groupByDate(entries.filter((e) => inRange(e.date, year))), [entries, year]);
  const dates = [...byDate.keys()].sort();
  const [remembered, setRemembered] = useState<string | null>(null);
  const tabStop = remembered && byDate.has(remembered) ? remembered : (dates[0] ?? null);

  return (
    <div className={ROW_GRID} data-year-events="">
      <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", EVENT_TONE.text)}>
        <span className={cn("size-2.5 rounded-full", EVENT_TONE.solid)} aria-hidden="true" />
        {t("calendar.year.events")}
      </span>
      <div className="relative h-8 rounded-md bg-white/[0.02]" role="group" aria-label={t("calendar.year.events")} onKeyDown={moveWithinTrack}>
        <TrackBackdrop columns={columns} year={year} today={today} />
        {dates.map((date) => {
          const dayEntries = byDate.get(date) ?? [];
          const holdsSelected = dayEntries.some((e) => e.id === selectedEntryId);
          const label = t("journal.timeline.eventMarker", { count: dayEntries.length, date: formatJournalDate(date, language) });
          const isShared = shared.has(date);
          return (
            <button
              key={date}
              type="button"
              data-marker="event"
              data-date={date}
              {...(isShared ? { "data-shared": "true" } : {})}
              tabIndex={tabStop === date ? 0 : -1}
              aria-pressed={holdsSelected}
              aria-label={label}
              title={label}
              onFocus={() => setRemembered(date)}
              onClick={() => onSelectEntry(holdsSelected && selectedEntryId ? selectedEntryId : dayEntries[0].id)}
              style={{ left: percent(axisPoint(date, year)) }}
              className={cn("absolute top-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full", FOCUS_RING)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex items-center justify-center rounded-full text-[8.5px] font-bold leading-none text-[#06141c] shadow-[0_0_8px_rgba(125,211,252,0.55)]",
                  EVENT_TONE.solid,
                  dayEntries.length > 1 ? "size-3.5" : "size-2.5",
                  isShared && "ring-2 ring-white/80",
                  holdsSelected && "outline-2 outline-offset-2 outline-[#bae6fd]",
                )}
              >
                {dayEntries.length > 1 ? dayEntries.length : ""}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A long theme of the year: its words and colour, a bar over its active dates, its exact dates, before / after signs. */
function ThemeRow({
  t,
  language,
  theme,
  year,
  columns,
  today,
  expanded,
  onSelect,
  onClose,
}: {
  t: TFunction;
  language: AppLanguage;
  theme: YearTheme;
  year: DateRange;
  columns: CSSProperties;
  today: string | null;
  expanded: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const { interval, span, exacts } = theme;
  const nature = aspectNature(interval.aspect);
  const tone = NATURE_TONES[nature];
  const title = transitTitle(t, interval, language);
  const bar = axisSpan(span.from, span.to, year);
  const panelId = explanationId("year:theme", interval.id);
  const notes = [
    intervalPeriod(t, interval, year, language, "short"),
    span.startsBefore ? t("calendar.year.beganBefore") : null,
    span.endsAfter ? t("calendar.year.continuesAfter") : null,
  ].filter((x): x is string => Boolean(x));

  return (
    <li
      data-year-theme={interval.id}
      data-nature={nature}
      data-from={span.from}
      data-to={span.to}
      {...(span.startsBefore ? { "data-began-before": "true" } : {})}
      {...(span.endsAfter ? { "data-continues-after": "true" } : {})}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={t("calendar.explain.open", { name: title })}
        onClick={onSelect}
        className={cn(ROW_GRID, "w-full rounded-lg px-1 py-1 text-left transition-colors hover:bg-white/[0.04]", expanded && tone.soft, FOCUS_RING)}
      >
        <span className="min-w-0">
          <span className="flex items-start gap-1.5 text-sm leading-snug text-foreground">
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", tone.solid)} aria-hidden="true" />
            <span className="min-w-0">
              {title} <TransitGlyphs transit={interval} />
            </span>
          </span>
          <span className="block pl-3.5 text-[11px] leading-snug text-muted-foreground">{notes.join(" · ")}</span>
        </span>
        <span className="relative block h-6" aria-hidden="true">
          <TrackBackdrop columns={columns} year={year} today={today} />
          <span
            data-bar=""
            className={cn(
              "absolute top-1/2 h-2 -translate-y-1/2 opacity-80",
              tone.solid,
              !span.startsBefore && "rounded-l-full",
              !span.endsAfter && "rounded-r-full",
            )}
            style={{ left: percent(bar.left), width: percent(bar.width) }}
          />
          {span.startsBefore && <ChevronLeft className={cn("absolute top-1/2 -left-1 size-4 -translate-y-1/2", tone.text)} data-before-sign="" />}
          {span.endsAfter && <ChevronRight className={cn("absolute top-1/2 -right-1 size-4 -translate-y-1/2", tone.text)} data-after-sign="" />}
          {exacts.map((o) => (
            <span
              key={o.id}
              data-exact-date={o.date}
              className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1px] bg-white shadow-[0_0_4px_rgba(255,255,255,0.8)]"
              style={{ left: percent(axisPoint(o.date, year)) }}
            />
          ))}
        </span>
      </button>
      {expanded && <TransitExplanation id={panelId} transit={explainInterval(interval)} range={year} onClose={onClose} />}
    </li>
  );
}
