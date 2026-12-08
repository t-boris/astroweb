/**
 * Pure helpers of the turning points journal (docs/features/personal-turning-points-and-transit-journal).
 *
 * Every date here is a calendar date `YYYY-MM-DD`, computed with UTC arithmetic so it never shifts with the device's
 * zone. Transit occurrences arrive already dated in the journal's stored zone (DEC-014): the client groups them by
 * that `date` and never converts their timestamps itself.
 */
import { dateLocale, type AppLanguage } from "@/lib/language";
import type { TransitOccurrence } from "@/types/journal";

export type JournalZoom = "year" | "week";

/** The dates the server accepts (API contract 2). */
export const MIN_JOURNAL_DATE = "1900-01-01";
export const MAX_JOURNAL_DATE = "2100-12-31";
export const MIN_JOURNAL_YEAR = 1900;
export const MAX_JOURNAL_YEAR = 2100;
/** Server limits of the texts (API contract 2). */
export const NOTE_MAX_LENGTH = 2000;
export const ANSWER_MAX_LENGTH = 4000;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
const pad2 = (n: number) => String(n).padStart(2, "0");

function parts(iso: string): { year: number; month: number; day: number } {
  const m = ISO_DATE.exec(iso);
  if (!m) throw new Error(`Not a calendar date: ${iso}`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function toUtcMs(iso: string): number {
  const { year, month, day } = parts(iso);
  const d = new Date(0); // midnight UTC; setUTCFullYear avoids Date.UTC mapping years 0..99 to 19xx
  d.setUTCFullYear(year, month - 1, day);
  return d.getTime();
}

function fromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** A real calendar date written as `YYYY-MM-DD` (2026-02-30 is not one). */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  return fromUtcMs(toUtcMs(value)) === value;
}

/** A calendar date the journal can store: 1900-01-01 .. 2100-12-31. */
export function isJournalDate(value: string): boolean {
  return isIsoDate(value) && value >= MIN_JOURNAL_DATE && value <= MAX_JOURNAL_DATE;
}

export function yearOf(iso: string): number {
  return parts(iso).year;
}

export function addDays(iso: string, days: number): string {
  return fromUtcMs(toUtcMs(iso) + days * DAY_MS);
}

/** Monday of the week that contains `iso` (weeks run Monday to Sunday). */
export function weekStart(iso: string): string {
  const weekday = new Date(toUtcMs(iso)).getUTCDay(); // 0 = Sunday
  return addDays(iso, -((weekday + 6) % 7));
}

/** The seven dates, Monday to Sunday, of the week that contains `iso`; the week may cross a year boundary. */
export function weekDays(iso: string): string[] {
  const monday = weekStart(iso);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export function daysInMonth(year: number, month: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month, 0); // day 0 of the next month is the last day of this one
  return d.getUTCDate();
}

export interface MonthInfo {
  /** 1..12 */
  month: number;
  /** YYYY-MM-01 */
  first: string;
  days: number;
}

/** The twelve months of `year` with their day counts. */
export function yearMonths(year: number): MonthInfo[] {
  return Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    first: `${String(year).padStart(4, "0")}-${pad2(i + 1)}-01`,
    days: daysInMonth(year, i + 1),
  }));
}

/** The same day `delta` years away; 29 February becomes 28 February in a common year. */
export function shiftYear(iso: string, delta: number): string {
  const { year, month, day } = parts(iso);
  const target = year + delta;
  return `${String(target).padStart(4, "0")}-${pad2(month)}-${pad2(Math.min(day, daysInMonth(target, month)))}`;
}

export interface DateRange {
  start: string;
  end: string;
}

export function yearRange(year: number): DateRange {
  const y = String(year).padStart(4, "0");
  return { start: `${y}-01-01`, end: `${y}-12-31` };
}

export function weekRange(iso: string): DateRange {
  const start = weekStart(iso);
  return { start, end: addDays(start, 6) };
}

/** What a view shows and asks transits for: Jan 1..Dec 31 of the focused year, or the focused week. */
export function rangeOf(zoom: JournalZoom, focus: string): DateRange {
  return zoom === "year" ? yearRange(yearOf(focus)) : weekRange(focus);
}

export function rangeKey(range: DateRange): string {
  return `${range.start}..${range.end}`;
}

export function inRange(date: string, range: DateRange): boolean {
  return date >= range.start && date <= range.end;
}

/** Every date of the range, in order. */
export function datesOf(range: DateRange): string[] {
  const out: string[] = [];
  for (let d = range.start; d <= range.end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Items grouped by their `date`, in the order they come; dates without items are absent. */
export function groupByDate<T extends { date: string }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(item.date);
    if (list) list.push(item);
    else groups.set(item.date, [item]);
  }
  return groups;
}

// ---- Transit layer cache ----

/** What is known about the exact transits of one requested range. */
export type TransitRangeState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; occurrences: TransitOccurrence[]; timeKnown: boolean };

/** Keyed by `rangeKey` of the requested range. */
export type TransitCache = Record<string, TransitRangeState>;

export type TransitLookup = TransitRangeState | { status: "missing" };

function parseRangeKey(key: string): DateRange {
  const [start, end] = key.split("..");
  return { start, end };
}

/**
 * The exact transits of `range` from whatever the cache already holds: a week inside a loaded year needs no new
 * request. "missing" means nothing covers it yet; "error" means its own request failed.
 */
export function transitsForRange(cache: TransitCache, range: DateRange): TransitLookup {
  const entries = Object.entries(cache).map(([key, state]) => ({ range: parseRangeKey(key), state }));
  const overlapping = entries.filter((e) => e.range.start <= range.end && e.range.end >= range.start);
  const ready = overlapping.filter(
    (e): e is { range: DateRange; state: Extract<TransitRangeState, { status: "ready" }> } => e.state.status === "ready",
  );
  const covered = datesOf(range).every((date) => ready.some((e) => inRange(date, e.range)));
  if (covered) {
    const seen = new Set<string>();
    const occurrences: TransitOccurrence[] = [];
    for (const e of ready) {
      for (const o of e.state.occurrences) {
        if (!inRange(o.date, range) || seen.has(o.id)) continue;
        seen.add(o.id);
        occurrences.push(o);
      }
    }
    occurrences.sort((a, b) => (a.utc < b.utc ? -1 : a.utc > b.utc ? 1 : 0));
    return { status: "ready", occurrences, timeKnown: ready.every((e) => e.state.timeKnown) };
  }
  const own = cache[rangeKey(range)];
  if (own) return own;
  if (overlapping.some((e) => e.state.status === "loading")) return { status: "loading" };
  return { status: "missing" };
}

// ---- Reflection question (DEC-004, DEC-016, DEC-019) ----

/** DEC-019: four general questions. */
export const GENERAL_QUESTION_COUNT = 4;

/** DEC-019: the general question of an entry, 0..3, always the same for the same entry id (FNV-1a of the id). */
export function generalQuestionIndex(entryId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < entryId.length; i++) {
    hash ^= entryId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % GENERAL_QUESTION_COUNT;
}

/** DEC-019: below this many words a note has too little context for a question of its own. */
export const MIN_TAILOR_WORDS = 3;

/** Words of a text: runs separated by spaces that contain at least one letter or digit (a lone dash is not a word). */
export function wordCount(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/** SHA-256 of the text (UTF-8) as lowercase hex, the form of `JournalTailoredQuestion.noteHash`. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- Formatting in the interface language (dates never shift: they are formatted in UTC) ----

function utcDate(iso: string): Date {
  return new Date(toUtcMs(iso));
}

/** "5 March 2026" / "5 марта 2026 г." */
export function formatJournalDate(iso: string, language: AppLanguage): string {
  return new Intl.DateTimeFormat(dateLocale(language), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    utcDate(iso),
  );
}

/** "Thursday, 5 March 2026" / "четверг, 5 марта 2026 г." */
export function formatJournalDateLong(iso: string, language: AppLanguage): string {
  return new Intl.DateTimeFormat(dateLocale(language), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate(iso));
}

/** Month name of a month of the year, "Mar" / "мар." or "March" / "март". */
export function formatMonthName(year: number, month: number, language: AppLanguage, width: "short" | "long"): string {
  const first = `${String(year).padStart(4, "0")}-${pad2(month)}-01`;
  const name = new Intl.DateTimeFormat(dateLocale(language), { month: width, timeZone: "UTC" }).format(utcDate(first));
  return name.charAt(0).toLocaleUpperCase(dateLocale(language)) + name.slice(1);
}

/** Short weekday of a date: "Mon" / "пн". */
export function formatWeekday(iso: string, language: AppLanguage): string {
  return new Intl.DateTimeFormat(dateLocale(language), { weekday: "short", timeZone: "UTC" }).format(utcDate(iso));
}

/** The span of a week: "Dec 7 – 13, 2026" / "7–13 дек. 2026 г." */
export function formatWeekRange(range: DateRange, language: AppLanguage): string {
  const format = new Intl.DateTimeFormat(dateLocale(language), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return format.formatRange(utcDate(range.start), utcDate(range.end));
}
