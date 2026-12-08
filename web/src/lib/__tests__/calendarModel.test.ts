import { describe, expect, it } from "vitest";
import {
  CALENDAR_FILTERS_KEY,
  DEFAULT_CALENDAR_FILTERS,
  aspectNature,
  axisPoint,
  axisSpan,
  bodyTier,
  buildWeekAgenda,
  buildYearThemes,
  exactDates,
  intervalsByExact,
  isExactWithin,
  isSelected,
  isShown,
  loadCalendarFilters,
  passCount,
  saveCalendarFilters,
  sharedDates,
  shownOnly,
  themeLength,
  toggleSelection,
  type CalendarFilters,
} from "@/lib/calendarModel";
import { weekRange, yearRange } from "@/lib/journalTimeline";
import {
  JOURNAL_BODIES,
  JOURNAL_ORBS,
  type JournalAspect,
  type JournalBodyId,
  type JournalEntry,
  type JournalTargetId,
  type TransitInterval,
  type TransitOccurrence,
} from "@/types/journal";

/** The pure model of the transit calendar (DEC-013, DEC-025, DEC-026, DEC-027). */

function occ(id: string, date: string, time: string, body: JournalBodyId, aspect: JournalAspect = "square", target: JournalTargetId = "Sun", retrograde = false): TransitOccurrence {
  return { id, date, time, utc: `${date}T${time}:00.000Z`, body, aspect, target, retrograde };
}

function iv(
  body: JournalBodyId,
  aspect: JournalAspect,
  target: JournalTargetId,
  start: string | null,
  end: string | null,
  exacts: TransitOccurrence[] = [],
): TransitInterval {
  const anchor = start ?? (end ? `e${end}` : "open");
  return {
    id: `${body}-${aspect}-${target}-${anchor}`,
    body,
    aspect,
    target,
    orb: JOURNAL_ORBS[body],
    start: start ? { utc: `${start}T00:00:00.000Z`, date: start, time: "00:00" } : null,
    end: end ? { utc: `${end}T00:00:00.000Z`, date: end, time: "00:00" } : null,
    exacts,
  };
}

function entry(id: string, date: string): JournalEntry {
  return { id, date, note: id, answer: "", tailored: null, createdAt: `${date}T10:00:00.000Z`, updatedAt: `${date}T10:00:00.000Z` };
}

/** An in-memory storage; `broken` throws on every call like a blocked one. */
function memoryStorage(initial: Record<string, string> = {}, broken = false) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      if (broken) throw new Error("SecurityError");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (broken) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
  };
}

const ALL_ON: CalendarFilters = { themes: true, planets: true, moon: true };
const WEEK = weekRange("2026-03-05"); // Mon Mar 2 .. Sun Mar 8, 2026

describe("character of an aspect (DEC-025)", () => {
  it("is supportive for trine and sextile, challenging for square and opposition, intensifying for conjunction", () => {
    expect(aspectNature("trine")).toBe("harmonious");
    expect(aspectNature("sextile")).toBe("harmonious");
    expect(aspectNature("square")).toBe("tense");
    expect(aspectNature("opposition")).toBe("tense");
    expect(aspectNature("conjunction")).toBe("conjunction");
  });
});

describe("tiers and filters (DEC-027)", () => {
  it("puts Jupiter to Pluto in long themes, the Sun to Mars in planets and the Moon alone", () => {
    expect(Object.fromEntries(JOURNAL_BODIES.map((b) => [b, bodyTier(b)]))).toEqual({
      Sun: "planets",
      Moon: "moon",
      Mercury: "planets",
      Venus: "planets",
      Mars: "planets",
      Jupiter: "themes",
      Saturn: "themes",
      Uranus: "themes",
      Neptune: "themes",
      Pluto: "themes",
    });
  });

  it("shows long themes and planets and hides the Moon on first use", () => {
    expect(DEFAULT_CALENDAR_FILTERS).toEqual({ themes: true, planets: true, moon: false });
    expect(loadCalendarFilters(memoryStorage())).toEqual({ themes: true, planets: true, moon: false });
    expect(JOURNAL_BODIES.filter((b) => isShown(b, DEFAULT_CALENDAR_FILTERS))).not.toContain("Moon");
    expect(shownOnly([occ("a", "2026-03-02", "01:00", "Moon"), occ("b", "2026-03-02", "02:00", "Mars")], DEFAULT_CALENDAR_FILTERS).map((o) => o.id)).toEqual(["b"]);
  });

  it("remembers the choice on the device under its versioned key", () => {
    const storage = memoryStorage();
    saveCalendarFilters({ themes: false, planets: true, moon: true }, storage);
    expect(CALENDAR_FILTERS_KEY).toBe("astroweb:calendar:filters:v1");
    expect(JSON.parse(storage.data.get(CALENDAR_FILTERS_KEY)!)).toEqual({ themes: false, planets: true, moon: true });
    expect(loadCalendarFilters(storage)).toEqual({ themes: false, planets: true, moon: true });
  });

  it("falls back to the defaults for missing, broken or foreign data, field by field, and never throws", () => {
    const load = (raw: string) => loadCalendarFilters(memoryStorage({ [CALENDAR_FILTERS_KEY]: raw }));
    expect(load("not json")).toEqual(DEFAULT_CALENDAR_FILTERS);
    expect(load("null")).toEqual(DEFAULT_CALENDAR_FILTERS);
    expect(load("[true,true,true]")).toEqual(DEFAULT_CALENDAR_FILTERS);
    expect(load('"moon"')).toEqual(DEFAULT_CALENDAR_FILTERS);
    expect(load('{"moon":"yes","themes":false}')).toEqual({ themes: false, planets: true, moon: false });
    expect(loadCalendarFilters(memoryStorage({}, true))).toEqual(DEFAULT_CALENDAR_FILTERS);
    expect(loadCalendarFilters(null)).toEqual(DEFAULT_CALENDAR_FILTERS);
    // Outside a browser (a server render) there is no storage at all.
    expect(loadCalendarFilters()).toEqual(DEFAULT_CALENDAR_FILTERS);
    expect(() => saveCalendarFilters(DEFAULT_CALENDAR_FILTERS, memoryStorage({}, true))).not.toThrow();
    expect(() => saveCalendarFilters(DEFAULT_CALENDAR_FILTERS)).not.toThrow();
  });

  it("returns a fresh object, so changing it never changes the defaults", () => {
    const filters = loadCalendarFilters(memoryStorage());
    filters.moon = true;
    expect(DEFAULT_CALENDAR_FILTERS.moon).toBe(false);
  });
});

describe("the week (DEC-013)", () => {
  const satExact = occ("sat-x", "2026-04-10", "14:00", "Saturn", "square", "Sun");
  const saturn = iv("Saturn", "square", "Sun", "2026-03-03", "2026-05-20", [satExact]);
  const uraExact = occ("ura-x", "2026-03-04", "06:00", "Uranus", "trine", "Venus");
  const uranus = iv("Uranus", "trine", "Venus", "2026-01-10", "2026-04-01", [uraExact]);
  const jupiter = iv("Jupiter", "opposition", "MC", "2026-02-01", "2026-03-02"); // ends on Monday, no exact
  const pluto = iv("Pluto", "conjunction", "ASC", null, null);
  const marsExact = occ("mars-x", "2026-03-02", "11:00", "Mars", "conjunction", "MC");
  const mars = iv("Mars", "conjunction", "MC", "2026-02-27", "2026-03-04", [marsExact]);
  const venusExact = occ("venus-x", "2026-03-06", "08:00", "Venus", "sextile", "Mars");
  const venus = iv("Venus", "sextile", "Mars", "2026-03-05", "2026-03-10", [venusExact]);
  const sunOutside = iv("Sun", "trine", "Moon", "2026-03-07", "2026-03-10", [occ("sun-x", "2026-03-09", "05:00", "Sun", "trine", "Moon")]);
  const mercuryBefore = iv("Mercury", "square", "Venus", "2026-02-20", "2026-03-03", [occ("mer-x", "2026-02-25", "09:00", "Mercury", "square", "Venus")]);
  const mercuryNoExact = iv("Mercury", "opposition", "Jupiter", "2026-03-08", "2026-03-12");
  const moonExact1 = occ("moon-x1", "2026-03-05", "14:32", "Moon", "square", "Sun");
  const moon1 = iv("Moon", "square", "Sun", "2026-03-05", "2026-03-05", [moonExact1]);
  const moonOutside = iv("Moon", "trine", "Mars", "2026-03-08", "2026-03-09", [occ("moon-x2", "2026-03-09", "01:00", "Moon", "trine", "Mars")]);
  const later = iv("Saturn", "trine", "Moon", "2026-03-09", "2026-06-01"); // after the week

  const intervals = [pluto, uranus, jupiter, mercuryBefore, mars, saturn, venus, moon1, sunOutside, mercuryNoExact, moonOutside, later];
  // Out of utc order on purpose; one occurrence outside the week is ignored.
  const occurrences = [venusExact, moonExact1, uraExact, marsExact, occ("next-week", "2026-03-09", "05:00", "Sun", "trine", "Moon")];
  const entries = [entry("e1", "2026-03-05"), entry("e2", "2026-03-05"), entry("e3", "2026-03-20")];

  it("lists the long themes active in the week by start, including those that touch it on one day", () => {
    const agenda = buildWeekAgenda(WEEK, entries, occurrences, intervals, DEFAULT_CALENDAR_FILTERS);
    expect(agenda.themes.map((i) => i.id)).toEqual([pluto.id, uranus.id, jupiter.id, saturn.id]);
    expect(buildWeekAgenda(WEEK, entries, occurrences, intervals, { ...DEFAULT_CALENDAR_FILTERS, themes: false }).themes).toEqual([]);
  });

  it("has seven days Monday to Sunday with their events and their shown exact transits in time order", () => {
    const agenda = buildWeekAgenda(WEEK, entries, occurrences, intervals, ALL_ON);
    expect(agenda.days.map((d) => d.date)).toEqual(["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08"]);
    expect(agenda.days[3].events.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(agenda.days.map((d) => d.items.map((i) => i.occurrence.id))).toEqual([["mars-x"], [], ["ura-x"], ["moon-x1"], ["venus-x"], [], []]);
    // Each pass carries its interval (matched by the interval's exact ids); a slow one is the peak of its theme.
    const [mars0] = agenda.days[0].items;
    expect([mars0.interval?.id, mars0.peak]).toEqual([mars.id, false]);
    const [ura] = agenda.days[2].items;
    expect([ura.interval?.id, ura.peak]).toEqual([uranus.id, true]);
    expect(buildWeekAgenda(WEEK, entries, occurrences, [], ALL_ON).days[0].items[0].interval).toBeNull();
  });

  it("sorts several passes of one day by their moment", () => {
    const a = occ("a", "2026-03-04", "21:00", "Sun", "trine", "Moon");
    const b = occ("b", "2026-03-04", "03:00", "Venus", "square", "Mars");
    const day = buildWeekAgenda(WEEK, [], [a, b], [], ALL_ON).days[2];
    expect(day.items.map((i) => i.occurrence.id)).toEqual(["b", "a"]);
  });

  it("hides the Moon by default everywhere in the week but still counts it", () => {
    const agenda = buildWeekAgenda(WEEK, entries, occurrences, intervals, DEFAULT_CALENDAR_FILTERS);
    const all = [...agenda.days.flatMap((d) => d.items.map((i) => i.occurrence.body)), ...agenda.alsoActive.map((i) => i.body), ...agenda.themes.map((i) => i.body)];
    expect(all).not.toContain("Moon");
    expect(agenda.counts.moon).toBe(2); // one exact pass this week + one period exact next week
  });

  it("lists fast periods exact only outside the week once, by their next exact pass, then the start", () => {
    const agenda = buildWeekAgenda(WEEK, entries, occurrences, intervals, ALL_ON);
    // Keys: Mercury's last pass Feb 25; the other Mercury has none, so its start Mar 8; the Moon Mar 9 01:00; the Sun Mar 9 05:00.
    expect(agenda.alsoActive.map((i) => i.id)).toEqual([mercuryBefore.id, mercuryNoExact.id, moonOutside.id, sunOutside.id]);
    // A period with a pass inside the week is shown under its day instead.
    expect(agenda.alsoActive.map((i) => i.id)).not.toContain(mars.id);
    expect(agenda.alsoActive.map((i) => i.id)).not.toContain(venus.id);
    expect(buildWeekAgenda(WEEK, entries, occurrences, intervals, DEFAULT_CALENDAR_FILTERS).alsoActive.map((i) => i.body)).toEqual(["Mercury", "Mercury", "Sun"]);
    expect(buildWeekAgenda(WEEK, entries, occurrences, intervals, { themes: true, planets: false, moon: false }).alsoActive).toEqual([]);
  });

  it("counts each tier's items whether its filter is on or off", () => {
    const expected = { themes: 4, planets: 2 + 3, moon: 2 };
    expect(buildWeekAgenda(WEEK, entries, occurrences, intervals, DEFAULT_CALENDAR_FILTERS).counts).toEqual(expected);
    expect(buildWeekAgenda(WEEK, entries, occurrences, intervals, { themes: false, planets: false, moon: false }).counts).toEqual(expected);
  });

  it("has no transit items without the transit layer, only the events", () => {
    const agenda = buildWeekAgenda(WEEK, entries, [], [], DEFAULT_CALENDAR_FILTERS);
    expect(agenda.themes).toEqual([]);
    expect(agenda.alsoActive).toEqual([]);
    expect(agenda.counts).toEqual({ themes: 0, planets: 0, moon: 0 });
    expect(agenda.days[3].events).toHaveLength(2);
  });

  it("knows when a theme is exact inside a range and on which dates", () => {
    expect(isExactWithin(uranus, WEEK)).toBe(true);
    expect(isExactWithin(saturn, WEEK)).toBe(false);
    const loop = iv("Pluto", "square", "Moon", "2026-01-01", "2026-12-01", [
      occ("p1", "2026-02-01", "01:00", "Pluto", "square", "Moon"),
      occ("p2", "2026-02-01", "23:00", "Pluto", "square", "Moon", true),
      occ("p3", "2026-09-01", "01:00", "Pluto", "square", "Moon"),
    ]);
    expect(exactDates(loop)).toEqual(["2026-02-01", "2026-09-01"]);
    expect(intervalsByExact([loop, uranus]).get("p2")?.id).toBe(loop.id);
  });
});

describe("shared dates (DEC-027)", () => {
  const entries = [entry("e1", "2026-03-05"), entry("e2", "2026-03-06"), entry("e3", "2026-03-07")];
  const occurrences = [
    occ("m", "2026-03-05", "14:32", "Moon"),
    occ("s", "2026-03-06", "08:00", "Saturn"),
    occ("v", "2026-03-08", "08:00", "Venus"), // no event that day
  ];

  it("are event dates with an exact transit the filters show", () => {
    expect([...sharedDates(entries, occurrences, DEFAULT_CALENDAR_FILTERS)]).toEqual(["2026-03-06"]);
    expect([...sharedDates(entries, occurrences, ALL_ON)].sort()).toEqual(["2026-03-05", "2026-03-06"]);
    expect([...sharedDates(entries, occurrences, { themes: false, planets: true, moon: false })]).toEqual([]);
  });
});

describe("the year (DEC-027)", () => {
  const year = yearRange(2026);
  const jupiter = iv("Jupiter", "trine", "Moon", "2025-11-20", "2026-02-05", [
    occ("j1", "2025-12-10", "03:00", "Jupiter", "trine", "Moon"),
    occ("j2", "2026-01-15", "20:00", "Jupiter", "trine", "Moon", true),
  ]);
  const saturn = iv("Saturn", "square", "Sun", "2026-03-03", "2026-05-20", [occ("s1", "2026-04-10", "14:00", "Saturn", "square", "Sun")]);
  const pluto = iv("Pluto", "opposition", "ASC", "2026-10-01", null);
  const nextYear = iv("Neptune", "sextile", "Mars", "2027-02-01", "2027-06-01");
  const mars = iv("Mars", "conjunction", "MC", "2026-02-27", "2026-03-04");
  const moon = iv("Moon", "square", "Sun", "2026-03-05", "2026-03-05");

  it("has one row per long theme active in the year, by start, whatever the filters, with its part of the year", () => {
    const themes = buildYearThemes(year, [pluto, mars, saturn, moon, nextYear, jupiter]);
    expect(themes.map((x) => x.interval.id)).toEqual([jupiter.id, saturn.id, pluto.id]);
    expect(themes[0].span).toEqual({ from: "2026-01-01", to: "2026-02-05", startsBefore: true, endsAfter: false });
    expect(themes[2].span).toEqual({ from: "2026-10-01", to: "2026-12-31", startsBefore: false, endsAfter: true });
    // Only the passes dated inside the year are marked.
    expect(themes[0].exacts.map((o) => o.id)).toEqual(["j2"]);
    expect(themes[1].exacts.map((o) => o.id)).toEqual(["s1"]);
  });

  it("places dates on the axis of the year, one equal slot per day", () => {
    expect(axisSpan("2026-01-01", "2026-12-31", year)).toEqual({ left: 0, width: 1 });
    expect(axisSpan("2026-03-03", "2026-05-20", year).left).toBeCloseTo(61 / 365, 10);
    expect(axisSpan("2026-03-03", "2026-05-20", year).width).toBeCloseTo(79 / 365, 10);
    expect(axisPoint("2026-01-01", year)).toBeCloseTo(0.5 / 365, 10);
    expect(axisPoint("2026-12-31", year)).toBeCloseTo(364.5 / 365, 10);
    expect(axisPoint("2028-12-31", yearRange(2028))).toBeCloseTo(365.5 / 366, 10);
  });
});

describe("lengths (DEC-026)", () => {
  it("names months for a theme of two months or more, weeks for a shorter one, and the exact passes", () => {
    expect(themeLength(iv("Saturn", "square", "Sun", "2026-03-03", "2026-05-20"))).toEqual({ unit: "months", count: 3 });
    expect(themeLength(iv("Pluto", "square", "Sun", "2025-01-01", "2026-07-01"))).toEqual({ unit: "months", count: 18 });
    expect(themeLength(iv("Jupiter", "trine", "Moon", "2026-03-01", "2026-04-10"))).toEqual({ unit: "weeks", count: 6 });
    expect(themeLength(iv("Jupiter", "trine", "Moon", "2026-03-01", "2026-03-03"))).toEqual({ unit: "weeks", count: 1 });
    expect(themeLength(iv("Pluto", "square", "Sun", null, "2026-07-01"))).toBeNull();
    expect(themeLength(iv("Pluto", "square", "Sun", "2026-07-01", null))).toBeNull();
    const loop = iv("Pluto", "square", "Sun", "2026-01-01", "2026-12-01", [occ("a", "2026-02-01", "01:00", "Pluto"), occ("b", "2026-06-01", "01:00", "Pluto"), occ("c", "2026-11-01", "01:00", "Pluto")]);
    expect(passCount(loop)).toBe(3);
  });
});

describe("the open explanation (DEC-026)", () => {
  it("opens one item at a time and closes when the same item is selected again", () => {
    const theme = { place: "week:theme" as const, id: "Saturn-square-Sun-x" };
    const sameInDay = { place: "week:day" as const, id: "Saturn-square-Sun-x" };
    expect(toggleSelection(null, theme)).toEqual(theme);
    expect(toggleSelection(theme, { ...theme })).toBeNull();
    // The same transit selected in another place opens there instead.
    expect(toggleSelection(theme, sameInDay)).toEqual(sameInDay);
    expect(isSelected(theme, "week:theme", theme.id)).toBe(true);
    expect(isSelected(theme, "week:day", theme.id)).toBe(false);
    expect(isSelected(null, "week:theme", theme.id)).toBe(false);
  });
});
