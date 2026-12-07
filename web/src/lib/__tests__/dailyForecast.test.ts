import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadDailyForecast,
  MAX_CLOCK_SKEW_MS,
  SERVER_DAY_RETRY_MS,
  type DailyForecast,
  type DailyForecastState,
} from "@/lib/dailyForecast";
import type { LocalDay } from "@/lib/localDay";

/**
 * The free daily horoscope shows and caches only the forecast for the reader's
 * local day (BUG-004). getForecast derives the day from the server clock, so a
 * reply for another day is never cached under the reader's day, and one that
 * lags just after local midnight is asked for again. A failed request is
 * retried when the browser is back online or the tab is visible again.
 */

const CHICAGO: LocalDay["timeZone"] = "America/Chicago";
const key = (date: string) => `astroweb:forecast:v2:p1:en:${date}`;
const forecast = (date: string): DailyForecast => ({ text: `Forecast for ${date}`, date });

function memoryStorage(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      items.set(k, v);
    },
  };
}

type FakeDocument = EventTarget & { visibilityState: DocumentVisibilityState };
let doc: FakeDocument;
let win: EventTarget;

beforeEach(() => {
  vi.useFakeTimers();
  doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  win = new EventTarget();
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * Starts loading the forecast for `day` at the instant `at`; the server answers
 * with `replies` in turn (the last one again and again).
 */
function start(at: string, day: LocalDay, replies: Array<DailyForecast | Error>, storage = memoryStorage()) {
  vi.setSystemTime(new Date(at));
  const fetchForecast = vi.fn(async () => {
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const onChange = vi.fn<(state: DailyForecastState) => void>();
  const stop = loadDailyForecast({ day, cacheKey: key(day.date), fetchForecast, onChange, storage });
  const state = () => onChange.mock.lastCall?.[0];
  return { fetchForecast, onChange, stop, storage, state };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("loadDailyForecast", () => {
  it("shows the cached forecast for the reader's day without asking the server, with no error left over", () => {
    const storage = memoryStorage({ [key("2026-12-07")]: JSON.stringify(forecast("2026-12-07")) });
    const { fetchForecast, state } = start("2026-12-08T02:00:00Z", { date: "2026-12-07", timeZone: CHICAGO }, [], storage);

    expect(state()).toEqual({ forecast: forecast("2026-12-07"), loading: false, error: null });
    expect(fetchForecast).not.toHaveBeenCalled();
  });

  it("ignores a cached entry for another day under the reader's key and replaces it", async () => {
    const storage = memoryStorage({ [key("2026-12-08")]: JSON.stringify(forecast("2026-12-07")) });
    const { fetchForecast, state } = start("2026-12-08T13:00:00Z", { date: "2026-12-08", timeZone: CHICAGO }, [
      forecast("2026-12-08"),
    ], storage);

    await settle();
    expect(fetchForecast).toHaveBeenCalledTimes(1);
    expect(state()).toEqual({ forecast: forecast("2026-12-08"), loading: false, error: null });
    expect(storage.items.get(key("2026-12-08"))).toBe(JSON.stringify(forecast("2026-12-08")));
  });

  it("asks the server on a miss, then shows and caches its forecast for the reader's day", async () => {
    const { state, onChange, storage } = start("2026-12-08T02:00:00Z", { date: "2026-12-07", timeZone: CHICAGO }, [
      forecast("2026-12-07"),
    ]);
    expect(onChange).toHaveBeenLastCalledWith({ forecast: null, loading: true, error: null });

    await settle();
    expect(state()).toEqual({ forecast: forecast("2026-12-07"), loading: false, error: null });
    expect(storage.items.get(key("2026-12-07"))).toBe(JSON.stringify(forecast("2026-12-07")));
  });

  it("does not cache yesterday's forecast under today's key when the device clock runs a little ahead at midnight", async () => {
    // The device reads 00:00:00 on 8 December in Chicago; the server is 2 s behind, still on 7 December.
    const { fetchForecast, state, storage } = start("2026-12-08T06:00:00Z", { date: "2026-12-08", timeZone: CHICAGO }, [
      forecast("2026-12-07"),
      forecast("2026-12-08"),
    ]);

    await settle();
    expect(storage.items.size).toBe(0);
    expect(state()).toEqual({ forecast: null, loading: true, error: null });

    await vi.advanceTimersByTimeAsync(SERVER_DAY_RETRY_MS);
    expect(fetchForecast).toHaveBeenCalledTimes(2);
    expect(state()).toEqual({ forecast: forecast("2026-12-08"), loading: false, error: null });
    expect([...storage.items]).toEqual([[key("2026-12-08"), JSON.stringify(forecast("2026-12-08"))]]);
  });

  it("stops asking once the skew window has passed and shows the server's day under its own date, uncached", async () => {
    // A device clock minutes ahead: the server stays on 7 December throughout the window.
    const { fetchForecast, state, storage } = start("2026-12-08T06:00:00Z", { date: "2026-12-08", timeZone: CHICAGO }, [
      forecast("2026-12-07"),
    ]);

    await vi.advanceTimersByTimeAsync(MAX_CLOCK_SKEW_MS + SERVER_DAY_RETRY_MS);
    expect(state()).toEqual({ forecast: forecast("2026-12-07"), loading: false, error: null });
    const calls = fetchForecast.mock.calls.length;
    expect(calls).toBeLessThanOrEqual(MAX_CLOCK_SKEW_MS / SERVER_DAY_RETRY_MS + 2);

    await vi.advanceTimersByTimeAsync(60 * MAX_CLOCK_SKEW_MS);
    expect(fetchForecast).toHaveBeenCalledTimes(calls);
    expect(storage.items.size).toBe(0);
  });

  it("never caches a reply for another day under the reader's day, as from a server that ignores the zone", async () => {
    // Chicago, 7 December 20:00: a server still on the UTC day answers for 8 December.
    const chicago = start("2026-12-08T02:00:00Z", { date: "2026-12-07", timeZone: CHICAGO }, [forecast("2026-12-08")]);
    await vi.advanceTimersByTimeAsync(MAX_CLOCK_SKEW_MS);
    expect(chicago.state()).toEqual({ forecast: forecast("2026-12-08"), loading: false, error: null });
    expect(chicago.storage.items.size).toBe(0);
    expect(chicago.fetchForecast).toHaveBeenCalledTimes(1);

    // Auckland, 8 December 09:00: the UTC day is still 7 December, long after local midnight.
    const auckland = start("2026-12-07T20:00:00Z", { date: "2026-12-08", timeZone: "Pacific/Auckland" }, [
      forecast("2026-12-07"),
    ]);
    await vi.advanceTimersByTimeAsync(MAX_CLOCK_SKEW_MS);
    expect(auckland.state()).toEqual({ forecast: forecast("2026-12-07"), loading: false, error: null });
    expect(auckland.storage.items.size).toBe(0);
    expect(auckland.fetchForecast).toHaveBeenCalledTimes(1);
  });

  it("after a failed request, asks again when the browser is back online", async () => {
    const { fetchForecast, state, storage } = start("2026-12-08T06:00:30Z", { date: "2026-12-08", timeZone: CHICAGO }, [
      new Error("network"),
      forecast("2026-12-08"),
    ]);
    await settle();
    expect(state()).toEqual({ forecast: null, loading: false, error: "network" });

    await vi.advanceTimersByTimeAsync(60 * MAX_CLOCK_SKEW_MS);
    expect(fetchForecast).toHaveBeenCalledTimes(1);

    win.dispatchEvent(new Event("online"));
    expect(state()).toEqual({ forecast: null, loading: true, error: null });
    await settle();
    expect(fetchForecast).toHaveBeenCalledTimes(2);
    expect(state()).toEqual({ forecast: forecast("2026-12-08"), loading: false, error: null });
    expect(storage.items.get(key("2026-12-08"))).toBe(JSON.stringify(forecast("2026-12-08")));

    win.dispatchEvent(new Event("online"));
    await settle();
    expect(fetchForecast).toHaveBeenCalledTimes(2);
  });

  it("after a failed request, asks again when the tab becomes visible again", async () => {
    const { fetchForecast, state } = start("2026-12-08T13:00:00Z", { date: "2026-12-08", timeZone: CHICAGO }, [
      new Error("network"),
      forecast("2026-12-08"),
    ]);
    await settle();

    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(fetchForecast).toHaveBeenCalledTimes(1);

    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(fetchForecast).toHaveBeenCalledTimes(2);
    expect(state()).toEqual({ forecast: forecast("2026-12-08"), loading: false, error: null });
  });

  it("once stopped, ignores a late reply and neither retries nor listens", async () => {
    const late = start("2026-12-08T02:00:00Z", { date: "2026-12-07", timeZone: CHICAGO }, [forecast("2026-12-07")]);
    late.stop();
    await settle();
    expect(late.onChange).toHaveBeenCalledTimes(1);
    expect(late.storage.items.size).toBe(0);

    const skewed = start("2026-12-08T06:00:00Z", { date: "2026-12-08", timeZone: CHICAGO }, [forecast("2026-12-07")]);
    await settle();
    skewed.stop();
    await vi.advanceTimersByTimeAsync(MAX_CLOCK_SKEW_MS);
    expect(skewed.fetchForecast).toHaveBeenCalledTimes(1);

    const failed = start("2026-12-08T02:00:00Z", { date: "2026-12-07", timeZone: CHICAGO }, [new Error("network")]);
    await settle();
    failed.stop();
    win.dispatchEvent(new Event("online"));
    doc.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(failed.fetchForecast).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
