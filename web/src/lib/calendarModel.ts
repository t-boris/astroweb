/**
 * Pure model of the transit calendar (docs/features/transit-calendar-plain-words-colours-and-explanations): the
 * character of an aspect (DEC-025), the tier of a transiting body and the filters (DEC-027), the week as themes, days and
 * "also in effect" (DEC-013), the long themes of a year (DEC-027) and the lengths an explanation names (DEC-026).
 *
 * Dates are calendar dates `YYYY-MM-DD` in the journal's stored zone, exactly as the server dated them (see
 * journalTimeline.ts); nothing here converts a timestamp.
 */
import {
  clipInterval,
  compareIntervals,
  datesOf,
  daysBetween,
  inRange,
  intervalOverlaps,
  isSlowBody,
  type DateRange,
  type IntervalSpan,
} from "@/lib/journalTimeline";
import type { JournalAspect, JournalBodyId, JournalEntry, TransitInterval, TransitOccurrence } from "@/types/journal";

// ---- Character of an aspect (DEC-025) ----

/** Green: trine and sextile; red: square and opposition; gold: conjunction. */
export type AspectNature = "harmonious" | "tense" | "conjunction";
export const ASPECT_NATURES: readonly AspectNature[] = ["harmonious", "tense", "conjunction"];

const NATURE_OF_ASPECT: Readonly<Record<JournalAspect, AspectNature>> = {
  conjunction: "conjunction",
  sextile: "harmonious",
  trine: "harmonious",
  square: "tense",
  opposition: "tense",
};

export function aspectNature(aspect: JournalAspect): AspectNature {
  return NATURE_OF_ASPECT[aspect];
}

// ---- Tiers and filters (DEC-027) ----

/** `themes`: Jupiter to Pluto; `planets`: Sun to Mars; `moon`: the Moon. */
export type BodyTier = "themes" | "planets" | "moon";
export const BODY_TIERS: readonly BodyTier[] = ["themes", "planets", "moon"];

export function bodyTier(body: JournalBodyId): BodyTier {
  if (isSlowBody(body)) return "themes";
  return body === "Moon" ? "moon" : "planets";
}

/** Which tiers the week shows. */
export type CalendarFilters = Record<BodyTier, boolean>;

/** First use: long themes and planets on, the Moon off. */
export const DEFAULT_CALENDAR_FILTERS: Readonly<CalendarFilters> = Object.freeze({ themes: true, planets: true, moon: false });

/** Where the owner's choice is remembered on the device. */
export const CALENDAR_FILTERS_KEY = "astroweb:calendar:filters:v1";

type FilterStorage = Pick<Storage, "getItem" | "setItem">;

/** The device's storage, or null where there is none (a server render) or it may not be used (blocked cookies). */
function deviceStorage(): FilterStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The remembered filters; anything missing or unreadable falls back to the defaults, field by field. Never throws. */
export function loadCalendarFilters(storage: FilterStorage | null = deviceStorage()): CalendarFilters {
  const filters: CalendarFilters = { ...DEFAULT_CALENDAR_FILTERS };
  if (!storage) return filters;
  try {
    const raw = storage.getItem(CALENDAR_FILTERS_KEY);
    if (!raw) return filters;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return filters;
    const stored = parsed as Partial<Record<BodyTier, unknown>>;
    for (const tier of BODY_TIERS) {
      const value = stored[tier];
      if (typeof value === "boolean") filters[tier] = value;
    }
    return filters;
  } catch {
    return { ...DEFAULT_CALENDAR_FILTERS };
  }
}

/** Remembers the filters on the device; a full or blocked storage keeps the choice for this visit only. */
export function saveCalendarFilters(filters: CalendarFilters, storage: FilterStorage | null = deviceStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(CALENDAR_FILTERS_KEY, JSON.stringify({ themes: filters.themes, planets: filters.planets, moon: filters.moon }));
  } catch {
    // Nothing to do: the filters still apply until the page is reloaded.
  }
}

/** A transit of this body passes the filters. */
export function isShown(body: JournalBodyId, filters: CalendarFilters): boolean {
  return filters[bodyTier(body)];
}

/** The transits (exact passes or intervals) that pass the filters, in their order. */
export function shownOnly<T extends { body: JournalBodyId }>(items: readonly T[], filters: CalendarFilters): T[] {
  return items.filter((item) => isShown(item.body, filters));
}

// ---- The week (DEC-013) ----

const byUtc = (a: TransitOccurrence, b: TransitOccurrence) => (a.utc < b.utc ? -1 : a.utc > b.utc ? 1 : 0);

/** The interval each exact pass belongs to, by the pass's id (the server gives both the same ids). */
export function intervalsByExact(intervals: readonly TransitInterval[]): Map<string, TransitInterval> {
  const owners = new Map<string, TransitInterval>();
  for (const interval of intervals) for (const exact of interval.exacts) if (!owners.has(exact.id)) owners.set(exact.id, interval);
  return owners;
}

/** An exact transit listed under its day. */
export interface AgendaItem {
  occurrence: TransitOccurrence;
  /** The active interval of the pass, when the server sent it. */
  interval: TransitInterval | null;
  /** A long theme (Jupiter to Pluto) exact this day: the peak of the theme. */
  peak: boolean;
}

export interface AgendaDay {
  date: string;
  /** The owner's events of the date, in the journal's order. */
  events: JournalEntry[];
  /** The shown exact transits of the date in time order. */
  items: AgendaItem[];
}

export interface WeekAgenda {
  /** Long themes active in the week, by start; empty while the themes filter is off. */
  themes: TransitInterval[];
  /** Every date of the week, Monday to Sunday. */
  days: AgendaDay[];
  /** Shown Sun..Mars and Moon intervals active in the week but exact only outside it, by their next exact pass. */
  alsoActive: TransitInterval[];
  /** How many items each filter holds this week, whether it is on or off. */
  counts: Record<BodyTier, number>;
}

/** The moment an "also in effect" interval is sorted by: its next exact pass after the week, else its last, else its start. */
function referenceMoment(interval: TransitInterval, range: DateRange): string {
  const next = interval.exacts.find((o) => o.date > range.end) ?? interval.exacts[interval.exacts.length - 1];
  return next?.utc ?? interval.start?.utc ?? "";
}

/**
 * The week as the calendar shows it. `occurrences` and `intervals` are what the transit layer holds for the week (any
 * extra outside it is ignored). Counts include hidden tiers, so a chip that is off still says what it would show:
 * long themes count their cards; planets and the Moon count their exact transits of the week and their "also in
 * effect" periods.
 */
export function buildWeekAgenda(
  range: DateRange,
  entries: readonly JournalEntry[],
  occurrences: readonly TransitOccurrence[],
  intervals: readonly TransitInterval[],
  filters: CalendarFilters,
): WeekAgenda {
  const owners = intervalsByExact(intervals);
  const weekOccurrences = occurrences.filter((o) => inRange(o.date, range)).sort(byUtc);
  const weekIntervals = intervals.filter((i) => intervalOverlaps(i, range));
  const themes = weekIntervals.filter((i) => bodyTier(i.body) === "themes").sort(compareIntervals);
  const exactOutside = weekIntervals.filter((i) => bodyTier(i.body) !== "themes" && !i.exacts.some((o) => inRange(o.date, range)));

  const counts: Record<BodyTier, number> = { themes: themes.length, planets: 0, moon: 0 };
  for (const o of weekOccurrences) {
    const tier = bodyTier(o.body);
    if (tier !== "themes") counts[tier] += 1;
  }
  for (const i of exactOutside) counts[bodyTier(i.body)] += 1;

  const days = datesOf(range).map((date) => ({
    date,
    events: entries.filter((e) => e.date === date),
    items: weekOccurrences
      .filter((o) => o.date === date && isShown(o.body, filters))
      .map((o) => ({ occurrence: o, interval: owners.get(o.id) ?? null, peak: bodyTier(o.body) === "themes" })),
  }));

  const alsoActive = exactOutside
    .filter((i) => isShown(i.body, filters))
    .map((interval) => ({ interval, at: referenceMoment(interval, range) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : compareIntervals(a.interval, b.interval)))
    .map((x) => x.interval);

  return { themes: filters.themes ? themes : [], days, alsoActive, counts };
}

/** The event dates on which a shown exact transit falls (DEC-027): the only dates highlighted as shared. */
export function sharedDates(
  entries: readonly JournalEntry[],
  occurrences: readonly TransitOccurrence[],
  filters: CalendarFilters,
): Set<string> {
  const transitDates = new Set(occurrences.filter((o) => isShown(o.body, filters)).map((o) => o.date));
  return new Set(entries.map((e) => e.date).filter((date) => transitDates.has(date)));
}

/** An interval with an exact pass dated inside the range. */
export function isExactWithin(interval: TransitInterval, range: DateRange): boolean {
  return interval.exacts.some((o) => inRange(o.date, range));
}

/** The dates on which an interval is exact, once each, in order. */
export function exactDates(interval: TransitInterval): string[] {
  return [...new Set(interval.exacts.map((o) => o.date))];
}

// ---- The year (DEC-027) ----

/** One row of the year: a long theme, the part of it inside the year and its exact passes dated inside the year. */
export interface YearTheme {
  interval: TransitInterval;
  span: IntervalSpan;
  exacts: TransitOccurrence[];
}

/**
 * The long themes (Jupiter to Pluto) active in the year, by start. The year ignores the filters: it always shows the
 * long themes while the transit layer is on.
 */
export function buildYearThemes(year: DateRange, intervals: readonly TransitInterval[]): YearTheme[] {
  return intervals
    .filter((i) => bodyTier(i.body) === "themes")
    .sort(compareIntervals)
    .flatMap((interval) => {
      const span = clipInterval(interval, year);
      return span ? [{ interval, span, exacts: interval.exacts.filter((o) => inRange(o.date, year)) }] : [];
    });
}

/** Where dates sit on the axis of a range, as fractions 0..1 of its width (one equal slot per day). */
export interface AxisSpan {
  left: number;
  width: number;
}

export function axisSpan(from: string, to: string, range: DateRange): AxisSpan {
  const total = daysBetween(range.start, range.end) + 1;
  return { left: daysBetween(range.start, from) / total, width: (daysBetween(from, to) + 1) / total };
}

/** The middle of a date's slot on the axis of a range. */
export function axisPoint(date: string, range: DateRange): number {
  const total = daysBetween(range.start, range.end) + 1;
  return (daysBetween(range.start, date) + 0.5) / total;
}

// ---- Lengths (DEC-026) ----

const DAY_MS = 86_400_000;
const DAYS_PER_MONTH = 365.25 / 12;

/** The length of a long theme: weeks when it is shorter than two months, else months. */
export interface ThemeLength {
  unit: "weeks" | "months";
  count: number;
}

/** The length of an interval from its true start to its true end; null when a boundary lies beyond the server's search. */
export function themeLength(interval: TransitInterval): ThemeLength | null {
  if (!interval.start || !interval.end) return null;
  const days = (Date.parse(interval.end.utc) - Date.parse(interval.start.utc)) / DAY_MS;
  if (!Number.isFinite(days) || days < 0) return null;
  if (days < 2 * DAYS_PER_MONTH) return { unit: "weeks", count: Math.max(1, Math.round(days / 7)) };
  return { unit: "months", count: Math.round(days / DAYS_PER_MONTH) };
}

/** How many times the aspect becomes exact during the interval. */
export function passCount(interval: TransitInterval): number {
  return interval.exacts.length;
}

// ---- The open explanation (DEC-026) ----

/** Where a transit was selected: its explanation opens right under that item. */
export type SelectionPlace = "week:theme" | "week:day" | "week:also" | "year:theme" | "entry:exact" | "entry:active";

/** The transit whose explanation is open: the place it was selected in and the item's id (an occurrence or an interval). */
export interface TransitSelection {
  place: SelectionPlace;
  id: string;
}

/** Selecting the open item again closes it; anything else opens instead (one explanation at a time). */
export function toggleSelection(current: TransitSelection | null, next: TransitSelection): TransitSelection | null {
  return current && current.place === next.place && current.id === next.id ? null : next;
}

export function isSelected(selection: TransitSelection | null, place: SelectionPlace, id: string): boolean {
  return selection !== null && selection.place === place && selection.id === id;
}
