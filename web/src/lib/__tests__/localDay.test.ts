import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatSingleDate, todayUtcIso } from "@/lib/directServices";
import {
  browserTimeZone,
  localDateIso,
  localDayAt,
  msUntilNextLocalDay,
  watchLocalDay,
  type LocalDay,
} from "@/lib/localDay";
import { useLocalDay } from "@/lib/useLocalDay";

/**
 * The free daily horoscope is labelled and cached for the reader's local calendar
 * day in the browser's time zone, and switches to the new day at local midnight
 * (BUG-004). Every helper takes the instant and the zone explicitly, so these
 * tests do not depend on the machine's zone.
 */

const HOUR = 3_600_000;
const CHICAGO_EVENING = new Date("2026-12-08T02:00:00Z"); // Monday 7 December, 20:00 in Chicago
const AUCKLAND_MORNING = new Date("2026-12-07T20:00:00Z"); // Tuesday 8 December, 09:00 in Auckland

describe("localDateIso", () => {
  it("is the reader's day west of UTC after UTC midnight, where the UTC day is already tomorrow", () => {
    expect(todayUtcIso(CHICAGO_EVENING)).toBe("2026-12-08");
    expect(localDateIso(CHICAGO_EVENING, "America/Chicago")).toBe("2026-12-07");
    expect(formatSingleDate(localDateIso(CHICAGO_EVENING, "America/Chicago"), "en")).toBe("December 7, 2026");
  });

  it("is the reader's day east of UTC before UTC midnight, where the UTC day is still yesterday", () => {
    expect(todayUtcIso(AUCKLAND_MORNING)).toBe("2026-12-07");
    expect(localDateIso(AUCKLAND_MORNING, "Pacific/Auckland")).toBe("2026-12-08");
    expect(formatSingleDate(localDateIso(AUCKLAND_MORNING, "Pacific/Auckland"), "en")).toBe("December 8, 2026");
  });

  it("rolls over exactly at local midnight", () => {
    expect(localDateIso(new Date("2026-12-08T05:59:59.999Z"), "America/Chicago")).toBe("2026-12-07");
    expect(localDateIso(new Date("2026-12-08T06:00:00.000Z"), "America/Chicago")).toBe("2026-12-08");
    expect(localDateIso(new Date("2026-12-07T10:59:59.999Z"), "Pacific/Auckland")).toBe("2026-12-07");
    expect(localDateIso(new Date("2026-12-07T11:00:00.000Z"), "Pacific/Auckland")).toBe("2026-12-08");
  });

  it("falls back to the UTC day for a zone the browser does not know, like the server does", () => {
    expect(localDateIso(CHICAGO_EVENING, "Mars/Olympus")).toBe("2026-12-08");
    expect(localDateIso(CHICAGO_EVENING, "")).toBe("2026-12-08");
  });
});

describe("msUntilNextLocalDay", () => {
  it("counts to the next local midnight in the given zone", () => {
    expect(msUntilNextLocalDay(CHICAGO_EVENING, "America/Chicago")).toBe(4 * HOUR);
    expect(msUntilNextLocalDay(AUCKLAND_MORNING, "Pacific/Auckland")).toBe(15 * HOUR);
    expect(msUntilNextLocalDay(new Date("2026-12-08T05:59:59.250Z"), "America/Chicago")).toBe(750);
  });

  it("follows a daylight-saving change before midnight", () => {
    // Chicago springs forward at 02:00 on 8 March (a 23-hour day) and falls back at 02:00 on 1 November (25 hours).
    expect(msUntilNextLocalDay(new Date("2026-03-08T07:00:00Z"), "America/Chicago")).toBe(22 * HOUR);
    expect(msUntilNextLocalDay(new Date("2026-11-01T06:00:00Z"), "America/Chicago")).toBe(24 * HOUR);
  });

  it("finds the first instant of the next day when the change happens at midnight", () => {
    // Santiago skips from 24:00 to 01:00 on 6 September and repeats 23:00-24:00 on 4 April.
    expect(msUntilNextLocalDay(new Date("2026-09-06T02:00:00Z"), "America/Santiago")).toBe(2 * HOUR);
    expect(msUntilNextLocalDay(new Date("2026-04-05T01:00:00Z"), "America/Santiago")).toBe(3 * HOUR);
  });
});

describe("watchLocalDay", () => {
  type FakeDocument = EventTarget & { visibilityState: DocumentVisibilityState };
  let doc: FakeDocument;
  const setVisibility = (state: DocumentVisibilityState) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
    vi.stubGlobal("document", doc);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const chicago = () => "America/Chicago";
  const start = (iso: string, timeZone = chicago) => {
    vi.setSystemTime(new Date(iso));
    const onDay = vi.fn<(day: LocalDay) => void>();
    const stop = watchLocalDay(localDayAt(new Date(), timeZone()), onDay, timeZone);
    return { onDay, stop };
  };

  it("reports the new day when an open page crosses local midnight, and every midnight after", () => {
    const { onDay, stop } = start("2026-12-08T05:59:00Z"); // 23:59 on 7 December in Chicago
    vi.advanceTimersByTime(59_999);
    expect(onDay).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDay).toHaveBeenLastCalledWith({ date: "2026-12-08", timeZone: "America/Chicago" });
    vi.advanceTimersByTime(24 * HOUR);
    expect(onDay).toHaveBeenLastCalledWith({ date: "2026-12-09", timeZone: "America/Chicago" });
    expect(onDay).toHaveBeenCalledTimes(2);
    stop();
  });

  it("re-checks when the tab becomes visible again after the timer could not run (sleep)", () => {
    const { onDay, stop } = start("2026-12-08T02:00:00Z");
    setVisibility("hidden");
    vi.setSystemTime(new Date("2026-12-08T13:00:00Z")); // the clock moved on, the timer did not fire
    expect(onDay).not.toHaveBeenCalled();
    setVisibility("visible");
    expect(onDay).toHaveBeenCalledWith({ date: "2026-12-08", timeZone: "America/Chicago" });
    setVisibility("visible");
    expect(onDay).toHaveBeenCalledTimes(1);
    stop();
  });

  it("reports a change of the browser's zone even on the same instant", () => {
    let zone = "America/Chicago";
    const { onDay, stop } = start("2026-12-08T02:00:00Z", () => zone);
    zone = "Pacific/Auckland";
    setVisibility("visible");
    expect(onDay).toHaveBeenCalledWith({ date: "2026-12-08", timeZone: "Pacific/Auckland" });
    stop();
  });

  it("stops scheduling and listening once stopped", () => {
    const { onDay, stop } = start("2026-12-08T05:59:00Z");
    stop();
    vi.advanceTimersByTime(48 * HOUR);
    setVisibility("visible");
    expect(onDay).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("browserTimeZone and useLocalDay", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  /** Makes the browser report `timeZone` as its own zone. */
  const stubBrowserZone = (timeZone: string | undefined) => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...real.call(this), timeZone } as Intl.ResolvedDateTimeFormatOptions;
    });
  };

  it("uses the browser's resolved IANA zone, or UTC when the browser reports none", () => {
    stubBrowserZone("Pacific/Auckland");
    expect(browserTimeZone()).toBe("Pacific/Auckland");
    stubBrowserZone(undefined);
    expect(browserTimeZone()).toBe("UTC");
  });

  it("starts from the reader's local day in the browser's zone", () => {
    const Probe = () => {
      const day = useLocalDay();
      return `${day.date} ${day.timeZone}`;
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(CHICAGO_EVENING);
    stubBrowserZone("America/Chicago");
    expect(renderToStaticMarkup(createElement(Probe))).toBe("2026-12-07 America/Chicago");
    vi.setSystemTime(AUCKLAND_MORNING);
    stubBrowserZone("Pacific/Auckland");
    expect(renderToStaticMarkup(createElement(Probe))).toBe("2026-12-08 Pacific/Auckland");
  });
});
