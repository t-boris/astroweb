import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  addDays,
  daysInMonth,
  formatJournalDate,
  generalQuestionIndex,
  groupByDate,
  isIsoDate,
  isJournalDate,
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
import type { TransitOccurrence } from "@/types/journal";

/** Pure helpers of the turning points journal (REQ-002, DEC-014, DEC-019). */

function occ(id: string, date: string, time = "12:00"): TransitOccurrence {
  return { id, date, time, utc: `${date}T${time}:00.000Z`, body: "Moon", aspect: "square", target: "Sun", retrograde: false };
}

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
      [year2026]: { status: "ready", timeKnown: true, occurrences: [occ("a", "2026-03-05"), occ("b", "2026-03-06"), occ("c", "2026-04-01")] },
    };
    const week = transitsForRange(cache, weekRange("2026-03-05"));
    expect(week.status).toBe("ready");
    expect(week.status === "ready" && week.occurrences.map((o) => o.id)).toEqual(["a", "b"]);
  });

  it("needs both years for a week across New Year", () => {
    const cache: TransitCache = { [year2026]: { status: "ready", timeKnown: true, occurrences: [occ("a", "2026-12-30")] } };
    expect(transitsForRange(cache, weekRange("2027-01-01")).status).toBe("missing");
    const both: TransitCache = {
      ...cache,
      [year2027]: { status: "ready", timeKnown: false, occurrences: [occ("b", "2027-01-02"), occ("a", "2026-12-30")] },
    };
    const week = transitsForRange(both, weekRange("2027-01-01"));
    expect(week.status === "ready" && week.occurrences.map((o) => o.id)).toEqual(["a", "b"]);
    expect(week.status === "ready" && week.timeKnown).toBe(false);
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
