import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronLeft, ChevronRight, Loader2, MapPin, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import { dateLocale, toAppLanguage, type AppLanguage } from "@/lib/language";
import {
  MAX_JOURNAL_DATE,
  MAX_JOURNAL_YEAR,
  MIN_JOURNAL_DATE,
  MIN_JOURNAL_YEAR,
  formatJournalDate,
  formatJournalDateLong,
  formatMonthName,
  formatWeekRange,
  formatWeekday,
  groupByDate,
  intervalOverlaps,
  isSlowBody,
  packIntervals,
  rangeOf,
  weekDays,
  yearMonths,
  yearOf,
  yearRange,
  type DateRange,
  type JournalZoom,
} from "@/lib/journalTimeline";
import { JOURNAL_SLOW_BODIES, type JournalAngles, type JournalEntry, type TransitInterval, type TransitOccurrence } from "@/types/journal";
import { pointLabel } from "@/components/chart/utils/labels";
import { IntervalDetails } from "./IntervalDetails";
import { WeekPeriodLane, YearPeriodRow } from "./JournalPeriods";
import { aspectGlyph, bodyTone, journalPointGlyph, occurrenceLabel } from "./journalUi";

/** What the transit lane shows: hidden (the default, DEC-011 layer is optional), being calculated, failed, or ready. */
export type TransitLayerView =
  | { visible: false }
  | { visible: true; status: "loading" | "error" }
  | {
      visible: true;
      status: "ready";
      occurrences: TransitOccurrence[];
      /** Every interval overlapping the displayed range (DEC-021). */
      intervals: TransitInterval[];
      timeKnown: boolean;
      /** Which place the ASC and MC targets use (DEC-022); null when the birth time is unknown. */
      angles: JournalAngles | null;
    };

export interface JournalTimelineProps {
  zoom: JournalZoom;
  /** The date in focus (YYYY-MM-DD); the year view shows its year, the week view its Monday..Sunday. */
  focusDate: string;
  /** Today in the journal's stored zone. */
  today: string;
  entries: JournalEntry[];
  selectedEntryId: string | null;
  transits: TransitLayerView;
  /** The interval bar whose details are open; shown only while the view draws that interval. */
  selectedIntervalId: string | null;
  onSelectEntry: (entryId: string) => void;
  /** A bar was selected (selecting it again closes its details); null closes them. */
  onSelectInterval: (intervalId: string | null) => void;
  /** A year-view transit marker: open the week of this date with the date in focus (REQ-002 AC7). */
  onSelectTransitDate: (date: string) => void;
  onFocusDate: (date: string) => void;
  onNavigate: (step: -1 | 1) => void;
  onToday: () => void;
  onZoomChange: (zoom: JournalZoom) => void;
  onToggleLayer: (visible: boolean) => void;
  onRetryTransits: () => void;
}

const EMPTY_OCCURRENCES = new Map<string, TransitOccurrence[]>();
const NO_INTERVALS: TransitInterval[] = [];
const pad2 = (n: number) => String(n).padStart(2, "0");

/** The month label column plus the same 31 day columns in every month row, so dates line up across months. */
const YEAR_COLUMNS = "grid-cols-[2.75rem_repeat(31,minmax(1.375rem,1fr))]";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

/**
 * The two synchronized timelines of the journal (REQ-002): the owner's events and, when the layer is on, the transits,
 * on one shared date axis. The year view has one counted exact-transit marker per date and bars for the intervals of
 * Jupiter..Pluto; the week view shows every exact occurrence separately and every active interval (DEC-024). Props
 * only: the container owns the data, the selections and the requests.
 */
export function JournalTimeline(props: JournalTimelineProps) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const layerId = useId();
  const { zoom, focusDate, transits, entries } = props;

  const range = rangeOf(zoom, focusDate);
  const year = yearOf(focusDate);
  const entriesByDate = useMemo(() => groupByDate(entries), [entries]);
  const transitsReady = transits.visible && transits.status === "ready";
  const occurrencesByDate = useMemo(
    () => (transits.visible && transits.status === "ready" ? groupByDate(transits.occurrences) : EMPTY_OCCURRENCES),
    [transits],
  );
  const allIntervals = transits.visible && transits.status === "ready" ? transits.intervals : NO_INTERVALS;
  // DEC-024: the year view draws only the slow bodies; the week view every interval it overlaps.
  const viewIntervals = allIntervals.filter((i) => intervalOverlaps(i, range) && (zoom === "week" || isSlowBody(i.body)));
  const selectedInterval = viewIntervals.find((i) => i.id === props.selectedIntervalId) ?? null;
  const toggleInterval = (id: string) => props.onSelectInterval(selectedInterval?.id === id ? null : id);

  const canGoBack = zoom === "year" ? year > MIN_JOURNAL_YEAR : range.start > MIN_JOURNAL_DATE;
  const canGoForward = zoom === "year" ? year < MAX_JOURNAL_YEAR : range.end < MAX_JOURNAL_DATE;
  const periodLabel = zoom === "year" ? String(year) : formatWeekRange(range, language);

  return (
    <section className="ds-card min-w-0 space-y-4 p-4 sm:p-5" aria-label={t("journal.timeline.label")} data-journal-timeline={zoom}>
      {/* Navigation, zoom and the transit layer switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => props.onNavigate(-1)}
            disabled={!canGoBack}
            aria-label={zoom === "year" ? t("journal.timeline.previousYear") : t("journal.timeline.previousWeek")}
            className={cn(
              "inline-flex size-8 items-center justify-center rounded-md border border-border/60 bg-background/50 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground disabled:opacity-40",
              FOCUS_RING,
            )}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <h3 className="min-w-[9.5rem] px-1 text-center font-serif text-lg leading-tight text-foreground" aria-live="polite">
            {periodLabel}
          </h3>
          <button
            type="button"
            onClick={() => props.onNavigate(1)}
            disabled={!canGoForward}
            aria-label={zoom === "year" ? t("journal.timeline.nextYear") : t("journal.timeline.nextWeek")}
            className={cn(
              "inline-flex size-8 items-center justify-center rounded-md border border-border/60 bg-background/50 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground disabled:opacity-40",
              FOCUS_RING,
            )}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          <Button type="button" variant="outline" size="sm" className="ml-1 rounded-full text-xs" onClick={props.onToday}>
            {t("journal.timeline.today")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <HelpBubble helpKey="journal.zoom">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{t("journal.timeline.zoom")}</span>
            </HelpBubble>
            <div className="inline-flex rounded-full border border-border/60 bg-background/50 p-1" role="group" aria-label={t("journal.timeline.zoom")}>
              {(["year", "week"] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  aria-pressed={zoom === z}
                  onClick={() => props.onZoomChange(z)}
                  className={cn(
                    "min-h-7 rounded-full px-3.5 py-0.5 text-xs font-medium transition-colors",
                    FOCUS_RING,
                    zoom === z ? "bg-primary/20 text-[#8fb6ff] ring-1 ring-primary/60" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {z === "year" ? t("journal.timeline.year") : t("journal.timeline.week")}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <HelpBubble helpKey="journal.layer" actionable label={t("journal.timeline.layer")}>
              <Switch id={layerId} checked={transits.visible} onCheckedChange={(on) => props.onToggleLayer(on)} />
            </HelpBubble>
            <Label htmlFor={layerId} className="cursor-pointer text-sm font-normal text-foreground/90">
              {t("journal.timeline.layer")}
            </Label>
          </div>
        </div>
      </div>

      <Legend t={t} zoom={zoom} transits={transits} />

      {transits.visible && transits.status !== "ready" && (
        <TransitLaneStatus t={t} status={transits.status} onRetry={props.onRetryTransits} />
      )}

      {zoom === "year" ? (
        <YearGrid
          t={t}
          language={language}
          year={year}
          focusDate={focusDate}
          today={props.today}
          entriesByDate={entriesByDate}
          occurrencesByDate={occurrencesByDate}
          showTransitLane={transitsReady}
          intervals={viewIntervals}
          selectedIntervalId={selectedInterval?.id ?? null}
          onSelectInterval={toggleInterval}
          selectedEntryId={props.selectedEntryId}
          onSelectEntry={props.onSelectEntry}
          onSelectTransitDate={props.onSelectTransitDate}
        />
      ) : (
        <WeekGrid
          t={t}
          language={language}
          focusDate={focusDate}
          today={props.today}
          entriesByDate={entriesByDate}
          occurrencesByDate={occurrencesByDate}
          showTransitLane={transitsReady}
          intervals={viewIntervals}
          selectedIntervalId={selectedInterval?.id ?? null}
          onSelectInterval={toggleInterval}
          selectedEntryId={props.selectedEntryId}
          onSelectEntry={props.onSelectEntry}
          onFocusDate={props.onFocusDate}
        />
      )}

      {/* The details of the selected bar are announced when they change. */}
      <div aria-live="polite">
        {selectedInterval && <IntervalDetails interval={selectedInterval} range={range} onClose={() => props.onSelectInterval(null)} />}
      </div>

      {transits.visible && transits.status === "ready" && transits.angles && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-journal-angles={transits.angles.source}>
          <MapPin className="mt-px size-3.5 shrink-0 text-[#8fb6ff]" aria-hidden="true" />
          <span className="min-w-0 break-words">
            {t(transits.angles.source === "relocation" ? "journal.timeline.anglesRelocation" : "journal.timeline.anglesBirth", {
              place: transits.angles.place,
            })}
          </span>
        </p>
      )}
      {transits.visible && transits.status === "ready" && !transits.timeKnown && (
        <p className="text-xs text-muted-foreground">{t("journal.timeline.noTimeAngles")}</p>
      )}
    </section>
  );
}

function Legend({ t, zoom, transits }: { t: TFunction; zoom: JournalZoom; transits: TransitLayerView }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-full bg-[#e8c969]" aria-hidden="true" />
        {t("journal.timeline.events")}
      </span>
      {transits.visible && (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-flex h-4 min-w-4 items-center justify-center rounded-[5px] border border-[#8fb6ff]/50 bg-[#8fb6ff]/15 px-0.5 text-[9.5px] font-semibold text-[#b9d0ff]"
            aria-hidden="true"
          >
            3
          </span>
          {t("journal.timeline.transits")}
        </span>
      )}
      {transits.visible && transits.status === "ready" && (
        <HelpBubble helpKey="journal.periods">
          <span className="inline-flex items-center gap-1.5" data-periods-legend={zoom}>
            {zoom === "year" ? (
              <span className="inline-flex items-center gap-0.5 text-[13px] leading-none [font-family:serif]" aria-hidden="true">
                {JOURNAL_SLOW_BODIES.map((body) => (
                  <span key={body} className={bodyTone(body).text} title={pointLabel(t, body)}>
                    {journalPointGlyph(body)}
                  </span>
                ))}
              </span>
            ) : (
              <span className="h-2.5 w-5 rounded-sm border border-[#8fb6ff]/40 bg-[#8fb6ff]/15" aria-hidden="true" />
            )}
            {zoom === "year" ? t("journal.timeline.periodsYear") : t("journal.timeline.periods")}
          </span>
        </HelpBubble>
      )}
      {transits.visible && transits.status === "ready" && (
        <span className="inline-flex items-center gap-1.5">
          <span className="size-[7px] rotate-45 rounded-[1px] bg-white shadow-[0_0_4px_rgba(255,255,255,0.75)]" aria-hidden="true" />
          {t("journal.timeline.exactInPeriod")}
        </span>
      )}
      {transits.visible && transits.status === "ready" && (
        <HelpBubble helpKey="journal.sharedDate">
          <span className="inline-flex items-center gap-1.5" data-shared-legend="">
            <span className="size-3 shrink-0 rounded-sm bg-[#e8c969]/15 ring-1 ring-[#e8c969]/60" aria-hidden="true" />
            <span>
              <span className="font-medium text-[#f2dd9a]">{t("journal.timeline.sharedDate")}</span>
              {" · "}
              {t("journal.timeline.sharedDateLegend")}
            </span>
          </span>
        </HelpBubble>
      )}
    </div>
  );
}

/** The transit lane while it cannot show markers: a quiet loading line, or the unavailable message with Retry (AC11). */
function TransitLaneStatus({ t, status, onRetry }: { t: TFunction; status: "loading" | "error"; onRetry: () => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-transit-lane-status={status}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed border-[#8fb6ff]/35 bg-[#8fb6ff]/5 px-3 py-2 text-xs text-muted-foreground"
    >
      <span className="font-medium uppercase tracking-[0.14em] text-[#8fb6ff]">{t("journal.timeline.transits")}</span>
      {status === "loading" ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="size-3.5 animate-spin text-[#8fb6ff]" aria-hidden="true" />
          {t("journal.timeline.transitsLoading")}
        </span>
      ) : (
        <>
          <span>{t("journal.timeline.transitsUnavailable")}</span>
          <Button type="button" variant="outline" size="xs" onClick={onRetry} className="rounded-full">
            <RotateCcw aria-hidden="true" />
            {t("journal.retry")}
          </Button>
        </>
      )}
    </div>
  );
}

/** Arrow keys, Home and End move between the markers of one lane, so a lane is a single tab stop. */
function moveWithinLane(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  const lane = target.dataset.lane;
  if (!lane || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const markers = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(`button[data-lane="${lane}"]`));
  const index = markers.indexOf(target as HTMLButtonElement);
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

interface GridProps {
  t: TFunction;
  language: AppLanguage;
  focusDate: string;
  today: string;
  entriesByDate: Map<string, JournalEntry[]>;
  occurrencesByDate: Map<string, TransitOccurrence[]>;
  showTransitLane: boolean;
  /** The intervals this view draws as bars (DEC-024). */
  intervals: TransitInterval[];
  selectedIntervalId: string | null;
  onSelectInterval: (intervalId: string) => void;
  selectedEntryId: string | null;
  onSelectEntry: (entryId: string) => void;
}

/** The bar of a lane that is its tab stop: the last one focused, else the first. */
function periodStopOf(ids: string[], remembered: string | undefined): string | null {
  if (remembered && ids.includes(remembered)) return remembered;
  return ids[0] ?? null;
}

/** The slow-body intervals of a year in the order their labelled bars appear: by the month they enter the year. */
function yearBarOrder(intervals: TransitInterval[], year: DateRange): string[] {
  return intervals
    .map((interval, index) => {
      const from = interval.start && interval.start.date > year.start ? interval.start.date : year.start;
      return { id: interval.id, month: from.slice(0, 7), index };
    })
    .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : a.index - b.index))
    .map((x) => x.id);
}

/** The marker of a lane that is its tab stop: the last one focused, else the first on or after the focused date. */
function tabStopOf(dates: string[], remembered: string | undefined, focusDate: string): string | null {
  if (dates.length === 0) return null;
  if (remembered && dates.includes(remembered)) return remembered;
  return dates.find((d) => d >= focusDate) ?? dates[dates.length - 1];
}

function YearGrid({
  t,
  language,
  year,
  focusDate,
  today,
  entriesByDate,
  occurrencesByDate,
  showTransitLane,
  intervals,
  selectedIntervalId,
  onSelectInterval,
  selectedEntryId,
  onSelectEntry,
  onSelectTransitDate,
}: GridProps & { year: number; onSelectTransitDate: (date: string) => void }) {
  const months = yearMonths(year);
  const prefix = `${String(year).padStart(4, "0")}-`;
  const span = yearRange(year);
  // DEC-024: one sub-lane per interval for the whole year, so a bar keeps its height in every month row.
  const lanes = packIntervals(intervals, span);
  const [remembered, setRemembered] = useState<{ events?: string; transits?: string; periods?: string }>({});
  const periodStop = periodStopOf(yearBarOrder(intervals, span), remembered.periods);
  const eventDates = [...entriesByDate.keys()].filter((d) => d.startsWith(prefix)).sort();
  const transitDates = showTransitLane ? [...occurrencesByDate.keys()].filter((d) => d.startsWith(prefix)).sort() : [];
  const eventStop = tabStopOf(eventDates, remembered.events, focusDate);
  const transitStop = tabStopOf(transitDates, remembered.transits, focusDate);
  const monthYear = new Intl.DateTimeFormat(dateLocale(language), { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="relative -mx-1 overflow-x-auto overscroll-x-contain px-1 pb-1" data-journal-year-grid="">
      <div className="min-w-[46rem]" onKeyDown={moveWithinLane}>
        <div className={cn("grid", YEAR_COLUMNS)} aria-hidden="true">
          <span />
          {Array.from({ length: 31 }, (_, i) => (
            <span key={i} className="text-center text-[10px] tabular-nums text-muted-foreground/80">
              {i + 1}
            </span>
          ))}
        </div>
        <div className="mt-1 space-y-1">
          {months.map((m) => (
            <div
              key={m.month}
              role="group"
              aria-label={monthYear.format(new Date(`${m.first}T00:00:00Z`))}
              className={cn("rounded-md", m.month % 2 === 0 && "bg-white/[0.015]")}
            >
              <div className={cn("grid items-stretch", YEAR_COLUMNS)}>
                <div className="flex items-center text-xs font-medium text-muted-foreground">
                  {formatMonthName(year, m.month, language, "short")}
                </div>
                {Array.from({ length: 31 }, (_, i) => {
                  const day = i + 1;
                  if (day > m.days) return <div key={day} aria-hidden="true" />;
                  const date = `${m.first.slice(0, 8)}${pad2(day)}`;
                  const dayEntries = entriesByDate.get(date) ?? [];
                  const dayOccurrences = showTransitLane ? (occurrencesByDate.get(date) ?? []) : [];
                  const shared = dayEntries.length > 0 && dayOccurrences.length > 0;
                  const focused = date === focusDate;
                  const dateText = formatJournalDate(date, language);
                  const holdsSelected = dayEntries.some((e) => e.id === selectedEntryId);
                  return (
                    <div
                      key={day}
                      data-date={date}
                      {...(shared ? { "data-shared": "true" } : {})}
                      {...(focused ? { "data-focused": "true" } : {})}
                      className={cn(
                        "flex flex-col items-center gap-0.5 rounded-md py-0.5",
                        shared && "bg-[#e8c969]/12 ring-1 ring-inset ring-[#e8c969]/55",
                        // Focus is a blue ring; on a shared date the gold background stays visible under it.
                        focused && (shared ? "ring-2 ring-inset ring-primary/85" : "bg-primary/15 ring-1 ring-inset ring-primary/75"),
                        date === today && !focused && "bg-white/[0.04]",
                      )}
                    >
                      <div className="flex h-5 items-center justify-center">
                        {dayEntries.length > 0 && (
                          <button
                            type="button"
                            data-lane="events"
                            data-marker="event"
                            data-date={date}
                            tabIndex={eventStop === date ? 0 : -1}
                            aria-pressed={holdsSelected}
                            aria-label={t("journal.timeline.eventMarker", { count: dayEntries.length, date: dateText })}
                            title={t("journal.timeline.eventMarker", { count: dayEntries.length, date: dateText })}
                            onFocus={() => setRemembered((r) => ({ ...r, events: date }))}
                            onClick={() => onSelectEntry(holdsSelected ? selectedEntryId! : dayEntries[0].id)}
                            className={cn("flex size-5 items-center justify-center rounded-full transition-transform hover:scale-110", FOCUS_RING)}
                          >
                            <span
                              className={cn(
                                "flex items-center justify-center rounded-full bg-[#e8c969] text-[8.5px] font-bold leading-none text-[#1a1606] shadow-[0_0_8px_rgba(232,201,105,0.55)]",
                                dayEntries.length > 1 ? "size-3.5" : "size-2.5",
                                holdsSelected && "ring-2 ring-[#f5df96] ring-offset-1 ring-offset-[#070a14]",
                              )}
                              aria-hidden="true"
                            >
                              {dayEntries.length > 1 ? dayEntries.length : ""}
                            </span>
                          </button>
                        )}
                      </div>
                      {showTransitLane && (
                        <div className="flex h-5 items-center justify-center">
                          {dayOccurrences.length > 0 && (
                            <button
                              type="button"
                              data-lane="transits"
                              data-marker="transit"
                              data-date={date}
                              data-count={dayOccurrences.length}
                              tabIndex={transitStop === date ? 0 : -1}
                              aria-label={t("journal.timeline.transitMarker", { count: dayOccurrences.length, date: dateText })}
                              title={t("journal.timeline.transitMarker", { count: dayOccurrences.length, date: dateText })}
                              onFocus={() => setRemembered((r) => ({ ...r, transits: date }))}
                              onClick={() => onSelectTransitDate(date)}
                              className={cn(
                                "flex h-4 min-w-4 items-center justify-center rounded-[5px] border px-0.5 text-[9.5px] font-semibold leading-none tabular-nums transition-colors",
                                shared
                                  ? "border-[#e8c969]/70 bg-[#e8c969]/20 text-[#f5df96] hover:bg-[#e8c969]/35"
                                  : "border-[#8fb6ff]/50 bg-[#8fb6ff]/15 text-[#b9d0ff] hover:bg-[#8fb6ff]/30",
                                FOCUS_RING,
                              )}
                            >
                              {dayOccurrences.length}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {showTransitLane && (
                <YearPeriodRow
                  t={t}
                  language={language}
                  month={m}
                  year={span}
                  intervals={intervals}
                  lanes={lanes}
                  columns={YEAR_COLUMNS}
                  selectedId={selectedIntervalId}
                  tabStop={periodStop}
                  onSelect={onSelectInterval}
                  onFocusBar={(id) => setRemembered((r) => ({ ...r, periods: id }))}
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WeekGrid({
  t,
  language,
  focusDate,
  today,
  entriesByDate,
  occurrencesByDate,
  showTransitLane,
  intervals,
  selectedIntervalId,
  onSelectInterval,
  selectedEntryId,
  onSelectEntry,
  onFocusDate,
}: GridProps & { onFocusDate: (date: string) => void }) {
  const days = weekDays(focusDate);
  const [rememberedPeriod, setRememberedPeriod] = useState<string | undefined>(undefined);
  const periodStop = periodStopOf(intervals.map((i) => i.id), rememberedPeriod);
  const weekHasEvents = days.some((d) => entriesByDate.has(d));
  const weekHasTransits = days.some((d) => occurrencesByDate.has(d));

  return (
    <div className="space-y-2">
      {/* relative: the screen-reader labels (absolutely positioned) stay inside the scroll box instead of widening the page */}
      <div className="relative -mx-1 overflow-x-auto overscroll-x-contain px-1 pb-1" data-journal-week-grid="">
        <div className="min-w-[36rem] space-y-2" onKeyDown={moveWithinLane}>
          <div className="grid grid-cols-7 gap-1.5">
            {days.map((date) => {
              const dayEntries = entriesByDate.get(date) ?? [];
              const dayOccurrences = showTransitLane ? (occurrencesByDate.get(date) ?? []) : [];
              const shared = dayEntries.length > 0 && dayOccurrences.length > 0;
              const focused = date === focusDate;
              const isToday = date === today;
              return (
                <div
                  key={date}
                  data-date={date}
                  {...(shared ? { "data-shared": "true" } : {})}
                  {...(focused ? { "data-focused": "true" } : {})}
                  className={cn(
                    "flex min-w-0 flex-col gap-1.5 rounded-xl border border-border/40 bg-background/30 p-1.5",
                    shared && "border-[#e8c969]/55 bg-[#e8c969]/[0.07]",
                    focused && (shared ? "ring-2 ring-primary/70" : "border-primary/75 bg-primary/10 ring-1 ring-primary/35"),
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={focused}
                    aria-label={formatJournalDateLong(date, language)}
                    {...(isToday ? { "aria-current": "date" as const } : {})}
                    onClick={() => onFocusDate(date)}
                    className={cn(
                      "flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/5",
                      FOCUS_RING,
                      isToday ? "text-[#8fb6ff]" : "text-muted-foreground",
                    )}
                  >
                    <span className="text-[10px] uppercase tracking-wide">{formatWeekday(date, language)}</span>
                    <span className={cn("font-serif text-lg leading-tight", focused ? "text-foreground" : "text-foreground/85")}>
                      {Number(date.slice(8))}
                    </span>
                    {shared && (
                      <span className="text-[10px] leading-none text-[#e8c969]" aria-hidden="true">
                        ◆
                      </span>
                    )}
                  </button>

                  <div className="flex min-h-8 flex-col gap-1">
                    {dayEntries.map((entry) => {
                      const selected = entry.id === selectedEntryId;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          data-lane="week-events"
                          data-marker="entry"
                          data-date={date}
                          aria-pressed={selected}
                          title={entry.note}
                          onClick={() => onSelectEntry(entry.id)}
                          className={cn(
                            "line-clamp-3 rounded-lg border px-1.5 py-1 text-left text-[11px] leading-snug transition-colors",
                            FOCUS_RING,
                            selected
                              ? "border-[#e8c969] bg-[#e8c969]/20 text-foreground"
                              : "border-[#e8c969]/35 bg-[#e8c969]/[0.07] text-foreground/90 hover:border-[#e8c969]/70",
                          )}
                        >
                          {entry.note.length > 140 ? `${entry.note.slice(0, 140)}…` : entry.note}
                        </button>
                      );
                    })}
                  </div>

                  {showTransitLane && dayOccurrences.length > 0 && (
                    <ul className="flex flex-col gap-1 border-t border-border/30 pt-1.5">
                      {dayOccurrences.map((o) => {
                        const label = occurrenceLabel(t, o, language);
                        return (
                          <li
                            key={o.id}
                            data-marker="occurrence"
                            data-date={date}
                            title={label}
                            className={cn(
                              "rounded-md border px-1 py-0.5 text-center",
                              shared ? "border-[#e8c969]/45 bg-[#e8c969]/10" : "border-[#8fb6ff]/30 bg-[#8fb6ff]/10",
                            )}
                          >
                            <span aria-hidden="true" className="block whitespace-nowrap text-[13px] leading-tight text-[#c5d8ff] [font-family:serif]">
                              {journalPointGlyph(o.body)}
                              {o.retrograde ? <sup className="text-[8px]">℞</sup> : null} {aspectGlyph(o.aspect)} {journalPointGlyph(o.target)}
                            </span>
                            <span aria-hidden="true" className="block text-[10px] tabular-nums text-muted-foreground">
                              {o.time}
                            </span>
                            <span className="sr-only">{label}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
          {showTransitLane && (
            <WeekPeriodLane
              t={t}
              language={language}
              days={days}
              intervals={intervals}
              selectedId={selectedIntervalId}
              tabStop={periodStop}
              onSelect={onSelectInterval}
              onFocusBar={setRememberedPeriod}
            />
          )}
        </div>
      </div>
      {(!weekHasEvents || (showTransitLane && !weekHasTransits)) && (
        <p className="text-xs text-muted-foreground">
          {[!weekHasEvents ? t("journal.timeline.noEventsWeek") : null, showTransitLane && !weekHasTransits ? t("journal.timeline.noTransitsWeek") : null]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
    </div>
  );
}
