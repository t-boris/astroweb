import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  addDays,
  clipInterval,
  daysInMonth,
  formatDateList,
  formatDateSpan,
  formatJournalDate,
  generalQuestionIndex,
  groupByDate,
  intervalBounds,
  intervalOverlaps,
  intervalsOn,
  isIsoDate,
  isJournalDate,
  isSlowBody,
  packIntervals,
  rangeKey,
  rangeOf,
  sha256Hex,
  shiftYear,
  transitsForRange,
  weekDays,
  weekRange,
  weekStart,
  wordCount,
  yearMonths,
  yearRange,
  type TransitCache,
} from "@/lib/journalTimeline";
import { journalErrorOf } from "@/lib/journalErrors";
import {
  JOURNAL_BODIES,
  JOURNAL_ORBS,
  JOURNAL_SLOW_BODIES,
  type JournalBodyId,
  type TransitInterval,
  type TransitOccurrence,
} from "@/types/journal";

/** Pure helpers of the turning points journal (REQ-002, DEC-014, DEC-019, DEC-021..DEC-025). */

function occ(id: string, date: string, time = "12:00"): TransitOccurrence {
  return { id, date, time, utc: `${date}T${time}:00.000Z`, body: "Moon", aspect: "square", target: "Sun", retrograde: false };
}

/** An interval of `body` square natal Sun; null boundaries lie beyond the server's search. */
function iv(body: JournalBodyId, start: string | null, end: string | null, exacts: string[] = [], tag = ""): TransitInterval {
  const anchor = start ? `${start}T12:00` : end ? `e${end}T12:00` : "open";
  return {
    id: `${body}-square-Sun-${anchor}${tag}`,
    body,
    aspect: "square",
    target: "Sun",
    orb: JOURNAL_ORBS[body],
    start: start ? { utc: `${start}T12:00:00.000Z`, date: start, time: "12:00" } : null,
    end: end ? { utc: `${end}T12:00:00.000Z`, date: end, time: "12:00" } : null,
    exacts: exacts.map((date) => ({ ...occ(`${body}-x-${date}`, date, "08:00"), body })),
  };
}

const ready = (extra: Partial<{ occurrences: TransitOccurrence[]; intervals: TransitInterval[]; timeKnown: boolean }> = {}) => ({
  status: "ready" as const,
  occurrences: [] as TransitOccurrence[],
  intervals: [] as TransitInterval[],
  timeKnown: true,
  angles: { source: "birth" as const, place: "Riga" },
  ...extra,
});

describe("calendar dates in UTC", () => {
  it("starts every week on Monday", () => {
    expect(weekStart("2026-12-07")).toBe("2026-12-07"); // a Monday stays
    expect(weekStart("2026-12-10")).toBe("2026-12-07"); // Thursday
    expect(weekStart("2026-12-13")).toBe("2026-12-07"); // Sunday belongs to the week before it
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
  });

  it("gives the seven days of a week that crosses New Year", () => {
    expect(weekDays("2027-01-01")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(weekRange("2026-12-30")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  });

  it("adds days across months, years and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-03-05", -7)).toBe("2026-02-26");
  });

  it("knows the length of every month, leap years included", () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
    const months = yearMonths(2024);
    expect(months).toHaveLength(12);
    expect(months[1]).toEqual({ month: 2, first: "2024-02-01", days: 29 });
    expect(months.reduce((sum, m) => sum + m.days, 0)).toBe(366);
    expect(yearMonths(2026).reduce((sum, m) => sum + m.days, 0)).toBe(365);
  });

  it("moves a date by whole years and keeps 29 February inside the month", () => {
    expect(shiftYear("2026-03-05", 1)).toBe("2027-03-05");
    expect(shiftYear("2024-02-29", 1)).toBe("2025-02-28");
    expect(shiftYear("2024-02-29", -4)).toBe("2020-02-29");
  });

  it("validates calendar dates and the journal's range", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-2-3")).toBe(false);
    expect(isJournalDate("1900-01-01")).toBe(true);
    expect(isJournalDate("1899-12-31")).toBe(false);
    expect(isJournalDate("2101-01-01")).toBe(false);
  });

  it("asks a year view for Jan 1..Dec 31 and a week view for Monday..Sunday", () => {
    expect(yearRange(2026)).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(rangeOf("year", "2026-03-05")).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(rangeOf("week", "2026-03-05")).toEqual({ start: "2026-03-02", end: "2026-03-08" });
    expect(rangeKey({ start: "2026-03-02", end: "2026-03-08" })).toBe("2026-03-02..2026-03-08");
  });

  it("formats a calendar date in the interface language without shifting it", () => {
    expect(formatJournalDate("2026-03-05", "en")).toBe("March 5, 2026");
    expect(formatJournalDate("2026-03-05", "ru")).toBe("5 марта 2026 г.");
    expect(formatJournalDate("2027-01-01", "en")).toBe("January 1, 2027");
  });
});

describe("grouping exact transits by the server's date (DEC-011, DEC-014)", () => {
  it("counts the occurrences of each date and leaves empty dates out", () => {
    const groups = groupByDate([occ("a", "2026-03-05"), occ("b", "2026-03-05"), occ("c", "2026-03-06"), occ("d", "2026-03-05")]);
    expect([...groups.keys()]).toEqual(["2026-03-05", "2026-03-06"]);
    expect(groups.get("2026-03-05")?.map((o) => o.id)).toEqual(["a", "b", "d"]);
    expect(groups.get("2026-03-06")).toHaveLength(1);
    expect(groups.has("2026-03-07")).toBe(false);
  });

  it("uses the date the server gives, never the timestamp (an occurrence near midnight keeps its date)", () => {
    // 23:50 in the journal's zone is already the next day in UTC; the date stays the journal's date.
    const late: TransitOccurrence = { ...occ("late", "2026-03-05", "23:50"), utc: "2026-03-05T22:50:00.000Z" };
    const early: TransitOccurrence = { ...occ("early", "2026-03-06", "00:10"), utc: "2026-03-05T21:10:00.000Z" };
    const groups = groupByDate([late, early]);
    expect(groups.get("2026-03-05")?.map((o) => o.id)).toEqual(["late"]);
    expect(groups.get("2026-03-06")?.map((o) => o.id)).toEqual(["early"]);
  });
});

describe("transit cache lookups", () => {
  const year2026 = rangeKey(yearRange(2026));
  const year2027 = rangeKey(yearRange(2027));

  it("serves a week from a loaded year without a new request", () => {
    const cache: TransitCache = {
      [year2026]: ready({ occurrences: [occ("a", "2026-03-05"), occ("b", "2026-03-06"), occ("c", "2026-04-01")] }),
    };
    const week = transitsForRange(cache, weekRange("2026-03-05"));
    expect(week.status).toBe("ready");
    expect(week.status === "ready" && week.occurrences.map((o) => o.id)).toEqual(["a", "b"]);
  });

  it("needs both years for a week across New Year", () => {
    const cache: TransitCache = { [year2026]: ready({ occurrences: [occ("a", "2026-12-30")] }) };
    expect(transitsForRange(cache, weekRange("2027-01-01")).status).toBe("missing");
    const both: TransitCache = {
      ...cache,
      [year2027]: ready({ timeKnown: false, occurrences: [occ("b", "2027-01-02"), occ("a", "2026-12-30")] }),
    };
    const week = transitsForRange(both, weekRange("2027-01-01"));
    expect(week.status === "ready" && week.occurrences.map((o) => o.id)).toEqual(["a", "b"]);
    expect(week.status === "ready" && week.timeKnown).toBe(false);
  });

  it("merges the intervals of two years by id for a week across New Year", () => {
    // Saturn is seen from both years: 2026 knows its exact pass in December, 2027 the one in January.
    const saturn2026 = iv("Saturn", "2026-11-20", "2027-02-10", ["2026-12-15"]);
    const saturn2027 = { ...iv("Saturn", "2026-11-20", "2027-02-10", ["2027-01-20"]) };
    const moon = iv("Moon", "2026-12-29", "2026-12-29");
    const old = iv("Jupiter", "2026-03-01", "2026-05-01");
    const cache: TransitCache = {
      [year2026]: ready({ intervals: [old, saturn2026, moon] }),
      [year2027]: ready({ intervals: [saturn2027, iv("Mars", "2027-01-03", "2027-01-06")] }),
    };
    const week = transitsForRange(cache, weekRange("2026-12-30"));
    if (week.status !== "ready") throw new Error("expected ready");
    // Every interval overlapping Dec 28 .. Jan 3 once, in the server's order (by start, then id).
    expect(week.intervals.map((i) => i.id)).toEqual([saturn2026.id, moon.id, "Mars-square-Sun-2027-01-03T12:00"]);
    expect(week.intervals[0].exacts.map((o) => o.date)).toEqual(["2026-12-15", "2027-01-20"]);
    expect(week.angles).toEqual({ source: "birth", place: "Riga" });
  });

  it("keeps a known boundary when another range only saw it open", () => {
    const open = { ...iv("Pluto", "2025-02-01", null), id: "Pluto-square-Sun-x" };
    const closed = { ...iv("Pluto", "2025-02-01", "2028-01-10"), id: "Pluto-square-Sun-x" };
    const cache: TransitCache = { [year2026]: ready({ intervals: [open] }), [year2027]: ready({ intervals: [closed] }) };
    const week = transitsForRange(cache, weekRange("2026-12-30"));
    expect(week.status === "ready" && week.intervals.map((i) => i.end?.date)).toEqual(["2028-01-10"]);
  });

  it("serves the intervals active on one date from a loaded year", () => {
    const cache: TransitCache = {
      [year2026]: ready({ intervals: [iv("Saturn", "2026-03-01", "2026-05-01"), iv("Moon", "2026-03-06", "2026-03-06")] }),
    };
    const day = transitsForRange(cache, { start: "2026-03-05", end: "2026-03-05" });
    expect(day.status === "ready" && day.intervals.map((i) => i.body)).toEqual(["Saturn"]);
  });

  it("reports loading and errors of its own range", () => {
    expect(transitsForRange({ [year2026]: { status: "loading" } }, weekRange("2026-03-05")).status).toBe("loading");
    expect(transitsForRange({ [year2026]: { status: "error" } }, yearRange(2026)).status).toBe("error");
    expect(transitsForRange({}, yearRange(2026)).status).toBe("missing");
  });
});

describe("reflection questions (DEC-019)", () => {
  it("picks the same general question 0..3 for the same entry every time", () => {
    const ids = Array.from({ length: 200 }, (_, i) => `entry-${i}-${(i * 7919).toString(36)}`);
    for (const id of ids) {
      const index = generalQuestionIndex(id);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThanOrEqual(3);
      expect(Number.isInteger(index)).toBe(true);
      expect(generalQuestionIndex(id)).toBe(index);
    }
    // Entries do not all get the same question.
    expect(new Set(ids.map(generalQuestionIndex)).size).toBe(4);
  });

  it("counts words like the server: pieces with a letter or digit", () => {
    expect(wordCount("New job —")).toBe(2);
    expect(wordCount("  first day   at work ")).toBe(4);
    expect(wordCount("Новая работа")).toBe(2);
    expect(wordCount("a — b")).toBe(2);
    expect(wordCount("moved\nto 2nd city")).toBe(4);
    expect(wordCount("")).toBe(0);
    expect(wordCount(" … — ")).toBe(0);
  });

  it("hashes a note as SHA-256 hex, the form of tailored.noteHash", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const note = "Первый день на новой работе — волнуюсь";
    expect(await sha256Hex(note)).toBe(createHash("sha256").update(note, "utf8").digest("hex"));
  });
});

describe("callable errors", () => {
  const err = (code: string, message = "") => ({ code: `functions/${code}`, message });

  it("maps the server's codes and reasons", () => {
    expect(journalErrorOf(err("permission-denied"))).toBe("denied");
    expect(journalErrorOf(err("unauthenticated"))).toBe("signed_out");
    expect(journalErrorOf(err("failed-precondition", "NOTE_CHANGED"))).toBe("note_changed");
    // DEC-020 removed the PROVIDER_CHANGED refusal: any other precondition reason is a plain failure.
    expect(journalErrorOf(err("failed-precondition", "PROVIDER_CHANGED"))).toBe("failed");
    expect(journalErrorOf(err("failed-precondition", "CONFIRMATION_REQUIRED"))).toBe("confirmation_required");
    expect(journalErrorOf(err("unavailable", "TRANSITS_UNAVAILABLE"))).toBe("unavailable");
    expect(journalErrorOf(err("resource-exhausted", "JOURNAL_FULL"))).toBe("full");
    expect(journalErrorOf(err("not-found"))).toBe("not_found");
    expect(journalErrorOf(err("deadline-exceeded"))).toBe("failed");
    expect(journalErrorOf(new Error("network"))).toBe("failed");
    expect(journalErrorOf(undefined)).toBe("failed");
  });
});

describe("transit intervals (DEC-021, DEC-023, DEC-024)", () => {
  const year = yearRange(2026);

  it("mirrors the orbs and the slow bodies of the contract", () => {
    expect(JOURNAL_BODIES.map((b) => JOURNAL_ORBS[b])).toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
    expect(JOURNAL_SLOW_BODIES).toEqual(["Jupiter", "Saturn", "Uranus", "Neptune", "Pluto"]);
    expect(JOURNAL_BODIES.filter(isSlowBody)).toEqual(["Jupiter", "Saturn", "Uranus", "Neptune", "Pluto"]);
  });

  it("overlaps a range by date, boundary dates included, and treats a null boundary as beyond any date", () => {
    const week = weekRange("2026-03-05"); // Mar 2..8
    expect(intervalOverlaps(iv("Moon", "2026-03-08", "2026-03-08"), week)).toBe(true);
    expect(intervalOverlaps(iv("Moon", "2026-03-09", "2026-03-09"), week)).toBe(false);
    expect(intervalOverlaps(iv("Mars", "2026-02-20", "2026-03-02"), week)).toBe(true);
    expect(intervalOverlaps(iv("Pluto", null, "2026-03-02"), week)).toBe(true);
    expect(intervalOverlaps(iv("Pluto", null, null), week)).toBe(true);
    expect(intervalsOn([iv("Sun", "2026-03-04", "2026-03-06"), iv("Sun", "2026-03-07", "2026-03-08")], "2026-03-06").length).toBe(1);
  });

  it("clips an interval to a range and says when it goes on beyond either end", () => {
    expect(clipInterval(iv("Saturn", "2025-11-01", "2026-02-10"), year)).toEqual({
      from: "2026-01-01",
      to: "2026-02-10",
      startsBefore: true,
      endsAfter: false,
    });
    expect(clipInterval(iv("Pluto", "2026-12-01", null), year)).toEqual({ from: "2026-12-01", to: "2026-12-31", startsBefore: false, endsAfter: true });
    expect(clipInterval(iv("Mars", "2026-03-03", "2026-03-06"), weekRange("2026-03-05"))).toEqual({
      from: "2026-03-03",
      to: "2026-03-06",
      startsBefore: false,
      endsAfter: false,
    });
    expect(clipInterval(iv("Mars", "2027-01-03", "2027-01-06"), year)).toBeNull();
  });

  it("packs by start into the fewest lanes, never two intervals on one date in a lane", () => {
    const a = iv("Jupiter", "2025-12-01", "2026-03-10"); // before the year
    const b = iv("Saturn", "2026-02-01", "2026-06-01");
    const c = iv("Uranus", "2026-03-10", "2026-04-01"); // shares Mar 10 with a
    const d = iv("Neptune", "2026-03-11", "2026-08-01"); // a is over by then
    const e = iv("Pluto", "2026-06-02", "2026-12-31"); // b is over by then
    const lanes = packIntervals([e, d, c, b, a], year);
    expect(Object.fromEntries(lanes)).toEqual({ [a.id]: 0, [b.id]: 1, [c.id]: 2, [d.id]: 0, [e.id]: 1 });
    // Every lane holds dates once only.
    for (const lane of new Set(lanes.values())) {
      const spans = [a, b, c, d, e].filter((i) => lanes.get(i.id) === lane).map((i) => clipInterval(i, year)!);
      for (let x = 1; x < spans.length; x++) expect(spans[x].from > spans[x - 1].to).toBe(true);
    }
    expect(packIntervals([iv("Moon", "2027-01-01", "2027-01-01")], year).size).toBe(0);
  });

  it("names a null boundary by the earliest or latest date the interval is known to be active", () => {
    const week = weekRange("2026-03-05");
    expect(intervalBounds(iv("Pluto", null, "2026-04-01"), week)).toEqual({ from: "2026-03-02", to: "2026-04-01", openStart: true, openEnd: false });
    // An exact pass further out than the range is the better bound.
    expect(intervalBounds(iv("Pluto", null, null, ["2025-10-01", "2027-02-01"]), week)).toEqual({
      from: "2025-10-01",
      to: "2027-02-01",
      openStart: true,
      openEnd: true,
    });
    expect(intervalBounds(iv("Saturn", "2026-01-05", "2026-06-01"), week)).toEqual({
      from: "2026-01-05",
      to: "2026-06-01",
      openStart: false,
      openEnd: false,
    });
  });

  it("formats spans and lists of dates in the interface language", () => {
    const plain = (text: string) => text.replace(/\s+/g, " "); // Intl uses thin and narrow no-break spaces
    expect(plain(formatDateSpan("2026-03-03", "2026-05-20", "en", "short"))).toBe("Mar 3 – May 20, 2026");
    expect(plain(formatDateSpan("2025-11-03", "2026-02-20", "en", "long"))).toBe("November 3, 2025 – February 20, 2026");
    expect(plain(formatDateList(["2026-04-10", "2026-08-02"], "en"))).toBe("Apr 10, 2026 and Aug 2, 2026");
    expect(plain(formatDateSpan("2026-03-03", "2026-05-20", "ru", "long"))).toMatch(/3 марта ?– ?20 мая 2026/);
  });
});
