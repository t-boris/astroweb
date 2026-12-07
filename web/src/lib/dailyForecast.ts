/**
 * The free daily horoscope for the reader's local day (BUG-004): the browser
 * cache, the request to getForecast and its recoveries, kept outside React so
 * the rules can be tested.
 *
 * getForecast derives the day from the server clock, so its reply can be for
 * another day than the reader's: just after local midnight when the device clock
 * runs ahead of the server's, or while the server cannot follow the zone (an
 * older server, a zone its runtime does not know). Such a reply is never cached
 * under the reader's day.
 */

import { localDateIso, type LocalDay } from "@/lib/localDay";

/**
 * How far the device clock may run ahead of the server's: a reply for an earlier
 * day that comes this soon after the reader's local midnight is asked for again.
 */
export const MAX_CLOCK_SKEW_MS = 60_000;

/** Pause before asking again while the server is still on the previous day. */
export const SERVER_DAY_RETRY_MS = 3_000;

export interface DailyForecast {
  text: string;
  /** The day (YYYY-MM-DD) the server generated the forecast for. */
  date: string;
}

export interface DailyForecastState {
  forecast: DailyForecast | null;
  loading: boolean;
  error: string | null;
}

export interface LoadDailyForecastOptions {
  /** The reader's local day; only a forecast for it is cached. */
  day: LocalDay;
  /** localStorage key of the reader's day. */
  cacheKey: string;
  /** Asks getForecast for today's forecast in `day.timeZone`. */
  fetchForecast: () => Promise<DailyForecast>;
  /** Receives every change of the block's state. */
  onChange: (state: DailyForecastState) => void;
  /** The browser cache; localStorage by default. */
  storage?: Pick<Storage, "getItem" | "setItem">;
}

/**
 * Loads the forecast for `day`: from the browser cache when it holds one for
 * that day, else from the server.
 * - A reply for an earlier day within MAX_CLOCK_SKEW_MS of the reader's local
 *   midnight is asked for again every SERVER_DAY_RETRY_MS: the server is about
 *   to reach the reader's day.
 * - Any other reply is shown under its own date, and cached only when it is for
 *   the reader's day.
 * - After a failed request it asks again once the browser is back online or
 *   the tab becomes visible again.
 * Returns a function that stops loading, retrying and listening.
 */
export function loadDailyForecast({
  day,
  cacheKey,
  fetchForecast,
  onChange,
  storage,
}: LoadDailyForecastOptions): () => void {
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stopWaiting = () => {};

  const cached = readCached(storage, cacheKey);
  if (cached?.date === day.date) {
    onChange({ forecast: cached, loading: false, error: null });
    return () => {};
  }

  const request = () => {
    onChange({ forecast: null, loading: true, error: null });
    fetchForecast().then(
      (reply) => {
        if (stopped) return;
        if (reply.date < day.date && justAfterLocalMidnight(day)) {
          retryTimer = setTimeout(request, SERVER_DAY_RETRY_MS);
          return;
        }
        if (reply.date === day.date) writeCached(storage, cacheKey, reply);
        onChange({ forecast: reply, loading: false, error: null });
      },
      (e: unknown) => {
        if (stopped) return;
        onChange({ forecast: null, loading: false, error: (e as Error).message });
        stopWaiting = onNextReturn(request);
      },
    );
  };

  request();
  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    stopWaiting();
  };
}

/** Whether the reader's local day began less than MAX_CLOCK_SKEW_MS ago. */
function justAfterLocalMidnight(day: LocalDay): boolean {
  return localDateIso(new Date(Date.now() - MAX_CLOCK_SKEW_MS), day.timeZone) < day.date;
}

/**
 * Calls `retry` once, the next time the browser comes back online or the tab
 * becomes visible again. Returns a function that stops waiting.
 */
function onNextReturn(retry: () => void): () => void {
  function stop() {
    window.removeEventListener("online", fire);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }
  function fire() {
    stop();
    retry();
  }
  function onVisibilityChange() {
    if (document.visibilityState === "visible") fire();
  }
  window.addEventListener("online", fire);
  document.addEventListener("visibilitychange", onVisibilityChange);
  return stop;
}

function readCached(storage: LoadDailyForecastOptions["storage"], cacheKey: string): DailyForecast | null {
  try {
    const raw = (storage ?? localStorage).getItem(cacheKey);
    return raw ? (JSON.parse(raw) as DailyForecast) : null;
  } catch {
    return null; // corrupt or unavailable cache
  }
}

function writeCached(storage: LoadDailyForecastOptions["storage"], cacheKey: string, forecast: DailyForecast): void {
  try {
    (storage ?? localStorage).setItem(cacheKey, JSON.stringify({ text: forecast.text, date: forecast.date }));
  } catch {
    /* non-fatal */
  }
}
