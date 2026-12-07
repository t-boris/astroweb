/**
 * The reader's local calendar day, for the free daily horoscope (BUG-004).
 *
 * There is no app-level time zone setting: the effective viewing zone is the
 * browser's resolved IANA zone. The date helpers take the instant and the zone
 * explicitly; `watchLocalDay` re-reads the day at the next local midnight and
 * whenever the tab becomes visible again.
 */

import { todayUtcIso } from "@/lib/directServices";

export interface LocalDay {
  /** Calendar date (YYYY-MM-DD) in `timeZone`. */
  date: string;
  /** IANA zone the date is computed in; getForecast derives the same date from it. */
  timeZone: string;
}

/** The browser's resolved IANA time zone, "UTC" when the runtime reports none. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Wall-clock fields of `at` in `timeZone`, or null for a zone this browser does not know. */
function wallClock(at: Date, timeZone: string): WallClock | null {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    }).formatToParts(at);
  } catch {
    return null;
  }
  const field = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: field("year"),
    month: field("month"),
    day: field("day"),
    hour: field("hour") % 24,
    minute: field("minute"),
    second: field("second"),
  };
}

/** The wall clock read as if it were UTC, in ms (one-second precision). */
function wallClockAsUtc(w: WallClock): number {
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * Calendar date (YYYY-MM-DD) of `now` in `timeZone`. A zone this browser does
 * not know falls back to the UTC date, as getForecast does on the server.
 */
export function localDateIso(now: Date, timeZone: string): string {
  const wall = wallClock(now, timeZone);
  return wall ? `${wall.year}-${pad2(wall.month)}-${pad2(wall.day)}` : todayUtcIso(now);
}

/** The local day of `now` in `timeZone`. */
export function localDayAt(now: Date, timeZone: string): LocalDay {
  return { date: localDateIso(now, timeZone), timeZone };
}

/**
 * Milliseconds from `now` until the next local calendar day begins in
 * `timeZone`: its midnight, or the first instant after it when a
 * daylight-saving change skips midnight.
 */
export function msUntilNextLocalDay(now: Date, timeZone: string): number {
  const zone = wallClock(now, timeZone) ? timeZone : "UTC";
  const today = localDateIso(now, zone);
  const [year, month, day] = today.split("-").map(Number);
  const midnight = Date.UTC(year, month - 1, day + 1); // next midnight on a wall clock read as UTC
  const offsetAt = (at: number) => wallClockAsUtc(wallClock(new Date(at), zone)!) - Math.floor(at / 1000) * 1000;
  // Convert with the offset now, then with the offset at that guess, which covers
  // a daylight-saving change before midnight. When the change is at midnight the
  // second guess can land just before it, and the first one is the answer.
  const first = midnight - offsetAt(now.getTime());
  const second = midnight - offsetAt(first);
  const next = localDateIso(new Date(second), zone) > today ? second : first;
  return next - now.getTime();
}

/**
 * Watches the reader's local day: re-reads it at the next local midnight and
 * whenever the tab becomes visible again (timers do not run while the device
 * sleeps), and calls `onDay` when it differs from the last day seen, starting
 * from `initial`. The zone is re-read each time, so a changed system zone
 * counts too. Returns a function that stops watching.
 */
export function watchLocalDay(
  initial: LocalDay,
  onDay: (day: LocalDay) => void,
  getTimeZone: () => string = browserTimeZone,
): () => void {
  let last = initial;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const check = () => {
    const now = new Date();
    const day = localDayAt(now, getTimeZone());
    if (day.date !== last.date || day.timeZone !== last.timeZone) {
      last = day;
      onDay(day);
    }
    clearTimeout(timer);
    timer = setTimeout(check, msUntilNextLocalDay(now, day.timeZone));
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") check();
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  check();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
