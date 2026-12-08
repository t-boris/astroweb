import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { RAW_KEY, initI18n, textOf } from "@/components/chart/__tests__/tablesTestSupport";
import { HELP_TABS } from "@/lib/helpKeys";
import { JOURNAL_ORBS, type JournalAspect, type JournalBodyId, type JournalEntry, type JournalTargetId, type TransitInterval, type TransitOccurrence } from "@/types/journal";

/** The Journal tab (REQ-001, REQ-002; DEC-021..DEC-025): server-rendered markup with the real EN and RU texts. */

const m = vi.hoisted(() => ({
  auth: { user: null as { uid: string } | null, ready: true },
  ensureSignedIn: vi.fn(),
  getJournal: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({ app: {}, db: {}, functions: {}, auth: { currentUser: null } }));
vi.mock("@/lib/useAuthUser", () => ({ useAuthUser: () => m.auth }));
vi.mock("@/lib/contentSync", () => ({ ensureSignedIn: m.ensureSignedIn }));
vi.mock("@/api/journal", () => ({
  getJournal: m.getJournal,
  saveJournalEntry: vi.fn(),
  deleteJournalEntry: vi.fn(),
  tailorJournalQuestion: vi.fn(),
  getJournalTransits: vi.fn(),
}));

import { JournalView } from "@/components/journal/JournalView";
import { JournalTimeline, type JournalTimelineProps, type TransitLayerView } from "@/components/journal/JournalTimeline";
import { JournalEntryPanel, type JournalEntryPanelProps } from "@/components/journal/JournalEntryPanel";
import { TailorConsentDialog } from "@/components/journal/TailorConsentDialog";
import { ReflectionQuestion } from "@/components/journal/ReflectionQuestion";
import { IntervalDetails } from "@/components/journal/IntervalDetails";
import { generalQuestionIndex, weekRange } from "@/lib/journalTimeline";

const WEB = join(__dirname, "..", "..", "..", "..");
const SRC = join(WEB, "src");

type Tree = { [key: string]: string | Tree };
const locale = (lang: "en" | "ru") => JSON.parse(readFileSync(join(WEB, "public", "locales", lang, "translation.json"), "utf-8")) as Tree;

function leaves(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[path] = value;
    else Object.assign(out, leaves(value, path));
  }
  return out;
}

/** A journal key that was not found renders as the key itself. */
const RAW_JOURNAL_KEY = /\bjournal\.[a-z]+\.?[A-Za-z0-9_]*/;

const html = (element: ReactElement) => renderToStaticMarkup(element);
const count = (markup: string, needle: string) => markup.split(needle).length - 1;

function entry(id: string, date: string, note: string, extra: Partial<JournalEntry> = {}): JournalEntry {
  return { id, date, note, answer: "", tailored: null, createdAt: `${date}T10:00:00.000Z`, updatedAt: `${date}T10:00:00.000Z`, ...extra };
}

function occ(id: string, date: string, time: string, extra: Partial<TransitOccurrence> = {}): TransitOccurrence {
  return { id, date, time, utc: `${date}T${time}:00.000Z`, body: "Moon", aspect: "square", target: "Sun", retrograde: false, ...extra };
}

const OCCURRENCES: TransitOccurrence[] = [
  occ("o1", "2026-03-05", "03:10", { body: "Sun", aspect: "trine", target: "Moon" }),
  occ("o2", "2026-03-05", "14:32"),
  occ("o3", "2026-03-05", "21:05", { body: "Mercury", aspect: "conjunction", target: "MC", retrograde: true }),
  occ("o4", "2026-03-06", "08:00", { body: "Venus", aspect: "sextile", target: "Mars" }),
  occ("o5", "2026-07-14", "11:11", { body: "Saturn", aspect: "opposition", target: "ASC" }),
  occ("o6", "2026-07-14", "12:12", { body: "Jupiter", aspect: "square", target: "Venus" }),
];

const ENTRIES = [entry("e1", "2026-03-05", "First day at the new job"), entry("e2", "2026-03-20", "Moved flats")];

/** An active interval as the server sends it (DEC-021); a null boundary lies beyond the server's search. */
function interval(
  body: JournalBodyId,
  aspect: JournalAspect,
  target: JournalTargetId,
  start: [string, string] | null,
  end: [string, string] | null,
  exacts: TransitOccurrence[] = [],
): TransitInterval {
  const moment = ([date, time]: [string, string]) => ({ utc: `${date}T${time}:00.000Z`, date, time });
  const anchor = start ? `${start[0]}T${start[1]}` : end ? `e${end[0]}T${end[1]}` : "open";
  return {
    id: `${body}-${aspect}-${target}-${anchor}`,
    body,
    aspect,
    target,
    orb: JOURNAL_ORBS[body],
    start: start && moment(start),
    end: end && moment(end),
    exacts,
  };
}

// Slow bodies (year bars): Jupiter began before 2026, Neptune overlaps Saturn, Pluto runs past 2026 with an open end.
const JUPITER = interval("Jupiter", "trine", "Moon", ["2025-11-20", "10:00"], ["2026-02-05", "10:00"], [
  occ("x-jup1", "2025-12-10", "03:00", { body: "Jupiter", aspect: "trine", target: "Moon" }),
  occ("x-jup2", "2026-01-15", "20:00", { body: "Jupiter", aspect: "trine", target: "Moon", retrograde: true }),
]);
const SATURN = interval("Saturn", "square", "Sun", ["2026-03-03", "09:00"], ["2026-05-20", "18:00"], [
  occ("x-sat", "2026-04-10", "14:00", { body: "Saturn", aspect: "square", target: "Sun" }),
]);
const NEPTUNE = interval("Neptune", "sextile", "Mars", ["2026-04-01", "00:30"], ["2026-07-31", "22:00"], [
  occ("x-nep", "2026-05-25", "06:00", { body: "Neptune", aspect: "sextile", target: "Mars" }),
]);
const PLUTO = interval("Pluto", "opposition", "ASC", ["2026-10-01", "12:00"], null, [
  occ("x-plu", "2026-11-20", "07:00", { body: "Pluto", aspect: "opposition", target: "ASC" }),
]);
// Faster bodies (week view only) around the week of Mar 2..8, 2026.
const MARS = interval("Mars", "conjunction", "MC", ["2026-02-27", "05:00"], ["2026-03-04", "19:00"], [
  occ("x-mars", "2026-03-02", "11:00", { body: "Mars", aspect: "conjunction", target: "MC" }),
]);
const VENUS = interval("Venus", "sextile", "Mars", ["2026-03-05", "06:00"], ["2026-03-10", "02:00"], [OCCURRENCES[3]]);
const MOON = interval("Moon", "square", "Sun", ["2026-03-05", "13:40"], ["2026-03-05", "15:20"], [OCCURRENCES[1]]);
/** In the server's order: by start, then id. */
const INTERVALS = [JUPITER, MARS, SATURN, VENUS, MOON, NEPTUNE, PLUTO];

const READY: TransitLayerView = { visible: true, status: "ready", occurrences: OCCURRENCES, intervals: INTERVALS, timeKnown: true, angles: null };
const READY_EMPTY: TransitLayerView = { visible: true, status: "ready", occurrences: [], intervals: [], timeKnown: false, angles: null };

function timeline(extra: Partial<JournalTimelineProps> = {}): ReactElement {
  const props: JournalTimelineProps = {
    zoom: "year",
    focusDate: "2026-03-05",
    today: "2026-12-07",
    entries: ENTRIES,
    selectedEntryId: null,
    transits: READY,
    selectedIntervalId: null,
    onSelectEntry: () => {},
    onSelectInterval: () => {},
    onSelectTransitDate: () => {},
    onFocusDate: () => {},
    onNavigate: () => {},
    onToday: () => {},
    onZoomChange: () => {},
    onToggleLayer: () => {},
    onRetryTransits: () => {},
    ...extra,
  };
  return <JournalTimeline {...props} />;
}

/** DEC-020: users never see AI settings, so no journal markup may name a provider or a model. */
const AI_SETTINGS = /anthropic|openai|gemini|google|claude|haiku|sonnet|opus|gpt/i;

function panel(extra: Partial<JournalEntryPanelProps> = {}): ReactElement {
  const props: JournalEntryPanelProps = {
    entries: ENTRIES,
    selectedEntry: ENTRIES[0],
    focusDate: "2026-03-05",
    quota: { used: 0, limit: 20 },
    coincidences: null,
    onSelectEntry: () => {},
    onCreate: async () => ENTRIES[0],
    onUpdate: async () => ENTRIES[0],
    onDelete: async () => {},
    onTailor: async () => ({ kind: "outcome", outcome: "tailored" }),
    ...extra,
  };
  return <JournalEntryPanel {...props} />;
}

/** Start tags carrying `data-marker="kind"`. */
function markers(markup: string, kind: string): string[] {
  return [...markup.matchAll(new RegExp(`<(?:button|li)\\b[^>]*data-marker="${kind}"[^>]*>`, "g"))].map((x) => x[0]);
}
const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
/** Intl separates date spans with thin spaces; compare labels with plain ones. */
const plain = (text: string | undefined) => (text ?? "").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

/** The interval bars of a markup with their placement. */
function bars(markup: string) {
  return markers(markup, "period").map((tag) => ({
    id: attr(tag, "data-interval-id"),
    month: attr(tag, "data-month"),
    lane: attr(tag, "data-sub-lane"),
    from: attr(tag, "data-from"),
    to: attr(tag, "data-to"),
    label: attr(tag, "aria-label") === undefined ? undefined : plain(attr(tag, "aria-label")),
    hidden: attr(tag, "aria-hidden") === "true",
    tabStop: attr(tag, "tabindex") === "0",
    startsBefore: attr(tag, "data-starts-before") === "true",
    endsAfter: attr(tag, "data-ends-after") === "true",
    column: /grid-column:([^;"]+)/.exec(tag)?.[1],
    row: /grid-row:([^;"]+)/.exec(tag)?.[1],
  }));
}

/** The exact-date diamonds drawn inside the bars. */
function exactMarks(markup: string) {
  return [...markup.matchAll(/<span[^>]*data-exact-date="([^"]+)" data-interval-id="([^"]+)"[^>]*style="grid-column:([^;]+);grid-row:([^"]+)"/g)].map(
    (x) => ({ date: x[1], id: x[2], column: x[3], row: x[4] }),
  );
}

beforeAll(async () => {
  await initI18n("en");
});

beforeEach(() => {
  m.auth = { user: null, ready: true };
  m.ensureSignedIn.mockReset();
  m.getJournal.mockReset();
});

describe("sign-in gate (REQ-001 AC1)", () => {
  it("shows a signed-out visitor a sign-in card and asks the server nothing", () => {
    const markup = html(<JournalView profileId="p1" ownerDeviceId="device" />);
    expect(markup).toContain("data-journal-signed-out");
    expect(textOf(markup)).toContain("Sign in to keep a private journal for this profile");
    expect(markup).toMatch(/<button[^>]*>.*Sign in<\/button>/);
    expect(m.getJournal).not.toHaveBeenCalled();
    expect(markup).not.toContain("data-journal-timeline");
  });

  it("stays quiet while auth is not known yet", () => {
    m.auth = { user: null, ready: false };
    const markup = html(<JournalView profileId="p1" ownerDeviceId="device" />);
    expect(textOf(markup)).toContain("Opening the journal…");
    expect(markup).not.toContain("data-journal-signed-out");
  });

  it("opens the sign-in popup first in the click handler", () => {
    const source = readFileSync(join(SRC, "components", "journal", "JournalView.tsx"), "utf-8");
    const body = source.match(/async function signIn\(\) \{([\s\S]*?)\n {2}\}/)?.[1] ?? "";
    const firstStatement = body.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("//"));
    expect(firstStatement).toBe("const pending = ensureSignedIn(ownerDeviceId);");
  });
});

describe("year view (REQ-002, DEC-011)", () => {
  it("shows exactly one counted transit marker per date with occurrences", () => {
    const markup = html(timeline());
    const tags = markers(markup, "transit");
    expect(tags.map((tag) => [attr(tag, "data-date"), attr(tag, "data-count")])).toEqual([
      ["2026-03-05", "3"],
      ["2026-03-06", "1"],
      ["2026-07-14", "2"],
    ]);
    expect(markup).toContain('aria-label="3 exact transits on March 5, 2026"');
    expect(markup).toContain('aria-label="1 exact transit on March 6, 2026"');
    // The visible count is the total of the date.
    expect(markup).toMatch(/data-date="2026-03-05" data-count="3"[^>]*>3<\/button>/);
    // No marker for a date without occurrences.
    expect(tags.some((tag) => attr(tag, "data-date") === "2026-03-07")).toBe(false);
  });

  it("puts events and transits of all twelve months on the same 31 day columns", () => {
    const markup = html(timeline());
    expect(count(markup, 'role="group" aria-label="')).toBeGreaterThanOrEqual(12);
    expect(markup).toContain('aria-label="March 2026"');
    expect(markers(markup, "event").map((tag) => attr(tag, "data-date"))).toEqual(["2026-03-05", "2026-03-20"]);
    expect(markup).toContain('aria-label="1 event on March 5, 2026"');
    // One tab stop per lane.
    const transitStops = markers(markup, "transit").filter((tag) => attr(tag, "tabindex") === "0");
    expect(transitStops).toHaveLength(1);
    expect(markup).toContain("data-journal-year-grid");
    expect(markup).toContain("overflow-x-auto");
  });

  it("marks the focused date", () => {
    const markup = html(timeline({ focusDate: "2026-07-14" }));
    expect(markup).toMatch(/data-date="2026-07-14"[^>]*data-focused="true"/);
  });
});

describe("week view (REQ-002 AC8)", () => {
  it("shows a separate marker for every occurrence, several on the same date included", () => {
    const markup = html(timeline({ zoom: "week" }));
    const tags = markers(markup, "occurrence");
    expect(tags).toHaveLength(4);
    expect(tags.filter((tag) => attr(tag, "data-date") === "2026-03-05")).toHaveLength(3);
    expect(markup).toContain('title="Moon square natal Sun, 14:32"');
    expect(markup).toContain('title="Mercury (retrograde ℞) conjunction natal Midheaven, 21:05"');
    expect(markup).toContain("<span class=\"sr-only\">Sun trine natal Moon, 03:10</span>");
    // Monday to Sunday of the focused date's week.
    const days = [...markup.matchAll(/<div data-date="(\d{4}-\d{2}-\d{2})"/g)].map((x) => x[1]);
    expect(days).toEqual(["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08"]);
    expect(markers(markup, "entry").map((tag) => attr(tag, "data-date"))).toEqual(["2026-03-05"]);
    expect(textOf(markup)).toContain("Mar 2 – 8, 2026");
  });
});

describe("coincidences (REQ-002 AC12)", () => {
  it("highlights a date with an event and a transit and frames it as a prompt, not a cause", () => {
    for (const zoom of ["year", "week"] as const) {
      const markup = html(timeline({ zoom }));
      expect(markup).toMatch(/data-date="2026-03-05" data-shared="true"/);
      expect(markup).not.toMatch(/data-date="2026-03-06" data-shared/);
      expect(textOf(markup)).toContain("Shared date · An event and an exact transit on the same day: a prompt to reflect, not a cause.");
    }
  });

  it("lists the transits of the selected entry's date with the reflection framing", () => {
    const markup = html(panel({ coincidences: { date: "2026-03-05", occurrences: OCCURRENCES.slice(0, 3), intervals: [] } }));
    const text = textOf(markup);
    expect(markup).not.toContain("data-coincidence-periods");
    expect(text).toContain("3 exact transits fell on this date:");
    expect(text).toContain("Moon square natal Sun, 14:32");
    expect(text).toContain("A shared date is not a cause and not a prediction.");
    expect(text).not.toMatch(/\b(caused|causes|predicted|predicts|because of)\b/i);
  });

  it("lists the intervals active on the entry's date separately, with their start and end dates", () => {
    const markup = html(panel({ coincidences: { date: "2026-03-05", occurrences: OCCURRENCES.slice(0, 3), intervals: [SATURN, VENUS, MOON] } }));
    expect(markup).toContain("data-coincidence-exact");
    expect(markup).toContain("data-coincidence-periods");
    expect(markup.indexOf("data-coincidence-exact")).toBeLessThan(markup.indexOf("data-coincidence-periods"));
    const text = plain(textOf(markup));
    expect(text).toContain("3 exact transits fell on this date:");
    expect(text).toContain("Periods active on this date 3 transit periods were active on this date:");
    expect(text).toContain("Saturn square natal Sun: Mar 3 – May 20, 2026");
    expect(text).toContain("Venus sextile natal Mars: Mar 5 – 10, 2026");
    expect(text).toContain("Moon square natal Sun: Mar 5, 2026");
    expect(text).toContain("A period that includes the date is a backdrop, not a cause and not a prediction.");
    expect(text).not.toMatch(/\b(caused|causes|predicted|predicts|because of)\b/i);
  });

  it("keeps the shared-date highlight for exact dates only (DEC-025)", () => {
    // "Moved flats" on Mar 20 lies inside Saturn's period but no transit is exact that day.
    for (const zoom of ["year", "week"] as const) {
      const markup = html(timeline({ zoom, focusDate: "2026-03-20" }));
      expect(markup).toMatch(/data-date="2026-03-20"/);
      expect(markup).not.toMatch(/data-date="2026-03-20" data-shared/);
    }
    const onlyPeriods = html(panel({ selectedEntry: ENTRIES[1], coincidences: { date: "2026-03-20", occurrences: [], intervals: [SATURN] } }));
    expect(onlyPeriods).not.toContain("data-coincidence-exact");
    expect(textOf(onlyPeriods)).toContain("1 transit period was active on this date:");
  });

  it("shows no coincidence block when the layer is off", () => {
    expect(html(panel({ coincidences: null }))).not.toContain("data-coincidence");
  });
});

describe("year view periods (DEC-024)", () => {
  it("draws bars only for Jupiter to Pluto and keeps the per-date exact counts", () => {
    const markup = html(timeline());
    expect([...new Set(bars(markup).map((b) => b.id))]).toEqual([JUPITER.id, SATURN.id, NEPTUNE.id, PLUTO.id]);
    // The fast bodies of the same data draw nothing in the year view.
    for (const fast of [MARS, VENUS, MOON]) expect(markup).not.toContain(fast.id);
    expect(markers(markup, "transit").map((tag) => [attr(tag, "data-date"), attr(tag, "data-count")])).toEqual([
      ["2026-03-05", "3"],
      ["2026-03-06", "1"],
      ["2026-07-14", "2"],
    ]);
    expect(markup).toContain('data-periods-legend="year"');
    expect(textOf(markup)).toContain("Periods of Jupiter to Pluto");
  });

  it("keeps one sub-lane per interval across its month rows and clips it to each month", () => {
    const all = bars(html(timeline()));
    const of = (id: string) => all.filter((b) => b.id === id).map((b) => [b.month, b.lane, b.from, b.to]);
    expect(of(SATURN.id)).toEqual([
      ["3", "0", "2026-03-03", "2026-03-31"],
      ["4", "0", "2026-04-01", "2026-04-30"],
      ["5", "0", "2026-05-01", "2026-05-20"],
    ]);
    // Neptune overlaps Saturn, so it takes the next lane, and keeps it after Saturn has ended.
    expect(of(NEPTUNE.id)).toEqual([
      ["4", "1", "2026-04-01", "2026-04-30"],
      ["5", "1", "2026-05-01", "2026-05-31"],
      ["6", "1", "2026-06-01", "2026-06-30"],
      ["7", "1", "2026-07-01", "2026-07-31"],
    ]);
    // On the same 31 day columns as the markers: day d is grid column d + 1.
    const saturnMarch = all.find((b) => b.id === SATURN.id && b.month === "3")!;
    expect([saturnMarch.column, saturnMarch.row]).toEqual(["4 / 33", "1"]);
    const neptuneJune = all.find((b) => b.id === NEPTUNE.id && b.month === "6")!;
    expect([neptuneJune.column, neptuneJune.row]).toEqual(["2 / 32", "2"]);
  });

  it("labels each interval once, with its full dates, and makes the lane one tab stop", () => {
    const all = bars(html(timeline()));
    const labelled = all.filter((b) => b.label);
    expect(labelled.map((b) => b.id)).toEqual([JUPITER.id, SATURN.id, NEPTUNE.id, PLUTO.id]);
    expect(labelled.find((b) => b.id === SATURN.id)?.label).toBe("Saturn square natal Sun, active Mar 3 – May 20, 2026, exact Apr 10, 2026");
    // The other months repeat the bar for the eye only.
    expect(all.filter((b) => !b.label).every((b) => b.hidden && !b.tabStop)).toBe(true);
    expect(all.filter((b) => b.tabStop).map((b) => b.id)).toEqual([JUPITER.id]);
  });

  it("shows that an interval goes on before January or after December", () => {
    const all = bars(html(timeline()));
    const jupiterJanuary = all.find((b) => b.id === JUPITER.id && b.month === "1")!;
    expect([jupiterJanuary.startsBefore, jupiterJanuary.from]).toEqual([true, "2026-01-01"]);
    expect(jupiterJanuary.label).toBe(
      "Jupiter trine natal Moon, active Nov 20, 2025 – Feb 5, 2026, exact Dec 10, 2025 and Jan 15, 2026; began before this year",
    );
    const plutoDecember = all.find((b) => b.id === PLUTO.id && b.month === "12")!;
    expect([plutoDecember.endsAfter, plutoDecember.to]).toEqual([true, "2026-12-31"]);
    expect(all.find((b) => b.id === PLUTO.id && b.label)?.label).toBe(
      "Pluto opposition natal Ascendant, active Oct 1, 2026 – after Dec 31, 2026, exact Nov 20, 2026; continues after this year",
    );
    // Only the year's edges carry the continue mark; month rows in between just keep the lane.
    expect(all.filter((b) => b.startsBefore || b.endsAfter).map((b) => [b.id, b.month])).toEqual([
      [JUPITER.id, "1"],
      [PLUTO.id, "12"],
    ]);
  });

  it("puts each exact marker inside its bar on the exact date's day column", () => {
    const markup = html(timeline());
    // Exact passes outside the year (Jupiter's December 2025) are not drawn; inside it, day d is column d + 1.
    expect(exactMarks(markup)).toEqual([
      { date: "2026-01-15", id: JUPITER.id, column: "16", row: "1" },
      { date: "2026-04-10", id: SATURN.id, column: "11", row: "1" },
      { date: "2026-05-25", id: NEPTUNE.id, column: "26", row: "2" },
      { date: "2026-11-20", id: PLUTO.id, column: "21", row: "1" },
    ]);
    const all = bars(markup);
    for (const mark of exactMarks(markup)) {
      const bar = all.find((b) => b.id === mark.id && mark.date >= b.from! && mark.date <= b.to!)!;
      const [first, end] = bar.column!.split(" / ").map(Number);
      expect(Number(mark.column)).toBeGreaterThanOrEqual(first);
      expect(Number(mark.column)).toBeLessThan(end);
      expect(mark.row).toBe(bar.row);
    }
  });
});

describe("week view periods (DEC-024)", () => {
  it("shows every interval active in the week as a bar over its days, packed into rows", () => {
    const markup = html(timeline({ zoom: "week" }));
    const all = bars(markup);
    expect(all.map((b) => [b.id, b.from, b.to, b.column, b.row])).toEqual([
      [MARS.id, "2026-03-02", "2026-03-04", "1 / 4", "1"],
      [SATURN.id, "2026-03-03", "2026-03-08", "2 / 8", "2"],
      [VENUS.id, "2026-03-05", "2026-03-08", "4 / 8", "1"],
      [MOON.id, "2026-03-05", "2026-03-05", "4 / 5", "3"],
    ]);
    // No two bars of one row share a day.
    for (const row of new Set(all.map((b) => b.row))) {
      const inRow = all.filter((b) => b.row === row).sort((a, b) => (a.from! < b.from! ? -1 : 1));
      for (let i = 1; i < inRow.length; i++) expect(inRow[i].from! > inRow[i - 1].to!).toBe(true);
    }
    expect(markup).toContain("data-week-periods");
    expect(textOf(markup)).toContain("Active periods");
    // The separate exact-occurrence markers stay.
    expect(markers(markup, "occurrence")).toHaveLength(4);
    expect(all.filter((b) => b.tabStop).map((b) => b.id)).toEqual([MARS.id]);
  });

  it("says when a bar begins before or goes on after the week", () => {
    const all = bars(html(timeline({ zoom: "week" })));
    const flags = Object.fromEntries(all.map((b) => [b.id, [b.startsBefore, b.endsAfter]]));
    expect(flags).toEqual({ [MARS.id]: [true, false], [SATURN.id]: [false, true], [VENUS.id]: [false, true], [MOON.id]: [false, false] });
    expect(all[0].label).toBe("Mars conjunction natal Midheaven, active Feb 27 – Mar 4, 2026, exact Mar 2, 2026; began before this week");
    expect(all[1].label).toBe("Saturn square natal Sun, active Mar 3 – May 20, 2026, exact Apr 10, 2026; continues after this week");
    expect(all[3].label).toBe("Moon square natal Sun, active Mar 5, 2026, exact Mar 5, 2026");
  });

  it("marks each exact date inside the week on its day column, in the bar's row", () => {
    expect(exactMarks(html(timeline({ zoom: "week" })))).toEqual([
      { date: "2026-03-02", id: MARS.id, column: "1", row: "1" },
      { date: "2026-03-06", id: VENUS.id, column: "5", row: "1" },
      { date: "2026-03-05", id: MOON.id, column: "4", row: "3" },
    ]);
  });

  it("clips a week across New Year to its own seven days", () => {
    const winter = interval("Saturn", "trine", "Venus", ["2026-12-20", "08:00"], ["2027-01-10", "08:00"], [
      occ("x-win", "2027-01-02", "09:30", { body: "Saturn", aspect: "trine", target: "Venus" }),
    ]);
    const markup = html(
      timeline({ zoom: "week", focusDate: "2026-12-30", transits: { ...READY_EMPTY, timeKnown: true, intervals: [winter] } }),
    );
    expect(bars(markup).map((b) => [b.from, b.to, b.column, b.startsBefore, b.endsAfter])).toEqual([
      ["2026-12-28", "2027-01-03", "1 / 8", true, true],
    ]);
    expect(exactMarks(markup).map((x) => [x.date, x.column])).toEqual([["2027-01-02", "6"]]);
  });

  it("says when the week has no transit periods", () => {
    const markup = html(timeline({ zoom: "week", transits: READY_EMPTY }));
    expect(textOf(markup)).toContain("No transit periods this week.");
    expect(bars(markup)).toHaveLength(0);
  });
});

describe("interval details (DEC-024)", () => {
  it("shows the selected bar's aspect, full dates, orb and every exact date, also outside the view", () => {
    const markup = html(timeline({ selectedIntervalId: JUPITER.id }));
    expect(markup).toContain(`data-interval-details="${JUPITER.id}"`);
    expect(markers(markup, "period").find((tag) => attr(tag, "aria-label"))).toContain('aria-pressed="true"');
    const text = plain(textOf(markup));
    expect(text).toContain("Transit period ♃ △ ☽ Jupiter trine natal Moon");
    expect(text).toContain("Active November 20, 2025 – February 5, 2026");
    expect(text).toContain("Orb within 2° of exact");
    expect(text).toContain("Exact on December 10, 2025, 03:00 January 15, 2026, 20:00 (retrograde ℞)");
    expect(text).toContain("A period is a backdrop, not a cause and not a prediction.");
    expect(text).not.toMatch(/\b(caused|causes|predicted|predicts|because of)\b/i);
  });

  it("names a boundary beyond the server's search as before or after a known date", () => {
    expect(plain(textOf(html(timeline({ selectedIntervalId: PLUTO.id }))))).toContain("Active October 1, 2026 – after December 31, 2026");
    const openStart = { ...SATURN, id: "Saturn-square-Sun-e2026-05-20T18:00", start: null };
    const details = plain(textOf(html(<IntervalDetails interval={openStart} range={weekRange("2026-03-05")} onClose={() => {}} />)));
    expect(details).toContain("Active before March 2, 2026 – May 20, 2026");
  });

  it("says when an interval never becomes exact", () => {
    const station = interval("Uranus", "square", "Moon", ["2026-02-01", "00:00"], ["2026-06-01", "00:00"]);
    const markup = html(timeline({ transits: { ...READY_EMPTY, timeKnown: true, intervals: [station] }, selectedIntervalId: station.id }));
    expect(bars(markup).find((b) => b.label)?.label).toBe("Uranus square natal Moon, active Feb 1 – Jun 1, 2026, no exact pass");
    expect(textOf(markup)).toContain("The aspect does not become exact during this period.");
  });

  it("shows the details only while the view draws that interval", () => {
    // The Moon has no bar in the year view (DEC-024), so its selection shows nothing there.
    expect(html(timeline({ selectedIntervalId: MOON.id }))).not.toContain("data-interval-details");
    expect(html(timeline({ zoom: "week", selectedIntervalId: MOON.id }))).toContain(`data-interval-details="${MOON.id}"`);
    expect(html(timeline({ transits: { visible: false }, selectedIntervalId: SATURN.id }))).not.toContain("data-interval-details");
  });
});

describe("angles place (DEC-022)", () => {
  it("names the relocation place or the birthplace its Ascendant and Midheaven use", () => {
    const relocated = html(timeline({ transits: { ...(READY as object), angles: { source: "relocation", place: "Lisbon, Portugal" } } as TransitLayerView }));
    expect(relocated).toContain('data-journal-angles="relocation"');
    expect(textOf(relocated)).toContain("Ascendant and Midheaven: relocated to Lisbon, Portugal");
    const birth = html(timeline({ transits: { ...(READY as object), angles: { source: "birth", place: "Riga, Latvia" } } as TransitLayerView }));
    expect(textOf(birth)).toContain("Ascendant and Midheaven: birthplace Riga, Latvia");
    expect(html(timeline())).not.toContain("data-journal-angles");
    expect(html(timeline({ transits: { visible: false } }))).not.toContain("data-journal-angles");
  });
});

describe("transit layer states (REQ-002 AC10, AC11)", () => {
  it("is off by default in the container and hides only the lanes", () => {
    const markup = html(timeline({ transits: { visible: false } }));
    expect(markers(markup, "transit")).toHaveLength(0);
    expect(bars(markup)).toHaveLength(0);
    expect(markup).not.toContain("data-periods-legend");
    expect(markup).not.toContain("data-transit-lane-status");
    expect(markup).not.toContain("data-shared");
    expect(markers(markup, "event")).toHaveLength(2);
    expect(markup).toMatch(/role="switch" aria-checked="false"/);
  });

  it("says the calculation is unavailable, offers Retry and keeps the events", () => {
    const markup = html(timeline({ transits: { visible: true, status: "error" } }));
    expect(markup).toContain('data-transit-lane-status="error"');
    expect(textOf(markup)).toContain("Transit calculations are unavailable right now — your journal still works.");
    expect(markup).toMatch(/<button[^>]*>.*Try again<\/button>/);
    expect(markers(markup, "event")).toHaveLength(2);
    expect(markers(markup, "transit")).toHaveLength(0);
    expect(bars(markup)).toHaveLength(0);
    expect(bars(html(timeline({ zoom: "week", transits: { visible: true, status: "error" } })))).toHaveLength(0);
  });

  it("loads quietly in the lane only", () => {
    const markup = html(timeline({ transits: { visible: true, status: "loading" } }));
    expect(markup).toContain('data-transit-lane-status="loading"');
    expect(textOf(markup)).toContain("Calculating exact transits…");
    expect(markers(markup, "event")).toHaveLength(2);
  });

  it("explains the missing angles when the birth time is unknown", () => {
    const markup = html(timeline({ transits: READY_EMPTY }));
    expect(textOf(markup)).toContain("Birth time unknown: aspects to the Ascendant and Midheaven are not shown.");
    expect(markup).not.toContain("data-journal-angles");
  });
});

describe("entry panel (REQ-001)", () => {
  it("shows the selected entry, its general question and the same-date entries", () => {
    const sameDay = [ENTRIES[0], entry("e3", "2026-03-05", "Lunch with my old team"), ENTRIES[1]];
    const markup = html(panel({ entries: sameDay }));
    const text = textOf(markup);
    expect(text).toContain("Thursday, March 5, 2026");
    expect(text).toContain("First day at the new job");
    expect(text).toContain("Events on this date");
    expect(count(markup, "aria-pressed=")).toBeGreaterThanOrEqual(2);
    expect(markup).toContain('data-question="general"');
    const general = leaves(locale("en"))[`journal.general.q${generalQuestionIndex("e1")}`];
    expect(text).toContain(general);
    expect(text).toContain("Tailor the question to my note");
    expect(markup).toContain('data-journal-new-entry=""');
    expect(markup).toContain('type="date"');
    expect(markup).toContain('value="2026-03-05"');
  });

  it("offers no tailoring for a note of fewer than three words (DEC-019)", () => {
    const short = entry("s1", "2026-03-05", "New job —");
    const markup = html(panel({ entries: [short], selectedEntry: short }));
    expect(textOf(markup)).not.toContain("Tailor the question to my note");
    expect(textOf(markup)).toContain("Write at least three words in the note to get a question about it.");
  });

  it("shows a stored tailored question", () => {
    const tailored = entry("t1", "2026-03-05", "First day at the new job", {
      tailored: { text: "Which small habit from that first week still helps you?", noteHash: "x", createdAt: "" },
    });
    const markup = html(<ReflectionQuestion entry={tailored} quota={{ used: 0, limit: 20 }} noteDirty={false} onTailor={async () => ({ kind: "ask_again" })} />);
    expect(markup).toContain('data-question="tailored"');
    expect(textOf(markup)).toContain("Which small habit from that first week still helps you?");
    expect(textOf(markup)).toContain("Question about your note");
    expect(markup).not.toMatch(AI_SETTINGS);
  });

  it("does not offer tailoring once today's quota is used up", () => {
    const markup = html(panel({ quota: { used: 20, limit: 20 } }));
    expect(textOf(markup)).not.toContain("Tailor the question to my note");
    expect(textOf(markup)).toContain("Today's 20 tailored questions are used up.");
  });

  it("asks for an event when the journal is empty", () => {
    const markup = html(panel({ entries: [], selectedEntry: null }));
    expect(textOf(markup)).toContain("No events yet. Add the first turning point you want to remember.");
  });
});

describe("consent dialog (REQ-001 AC7, DEC-012, DEC-020)", () => {
  const note = "First day at the new job — nervous & excited\n<still> \"unsure\" what's next";

  function decode(s: string): string {
    return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  }

  it("says the note goes to an external AI service, shows the exact note text and names no provider or model", () => {
    const markup = html(<TailorConsentDialog open noteText={note} dailyLimit={20} onConfirm={() => {}} onDecline={() => {}} />);
    expect(textOf(markup)).toContain(
      "To write a question about this event, the journal will send the text of this note to an external AI service.",
    );
    expect(markup).not.toMatch(AI_SETTINGS);
    const box = markup.match(/<textarea[^>]*readOnly=""[^>]*>([\s\S]*?)<\/textarea>/i) ?? markup.match(/<textarea[^>]*readonly[^>]*>([\s\S]*?)<\/textarea>/i);
    expect(box).not.toBeNull();
    expect(decode(box![1]).replace(/^\n/, "")).toBe(note);
    const text = textOf(markup);
    expect(text).toContain("Only the text of this note is sent");
    expect(text).toContain("If you change the text later, the journal will ask you again.");
    expect(markup).toMatch(/<button[^>]*>Send this note<\/button>/);
    expect(markup).toMatch(/<button[^>]*>Don&#x27;t send<\/button>/);
  });

  it("renders nothing inside while closed", () => {
    const markup = html(<TailorConsentDialog open={false} noteText={note} dailyLimit={20} onConfirm={() => {}} onDecline={() => {}} />);
    expect(markup).not.toContain("Send this note");
    expect(markup).not.toContain("nervous");
  });
});

describe("texts in both languages", () => {
  const PLURAL = /_(zero|one|two|few|many|other)$/;
  const base = (keys: string[]) => [...new Set(keys.map((k) => k.replace(PLURAL, "")))].sort();

  it("has the same journal keys in EN and RU (plural forms aside)", () => {
    const en = Object.keys(leaves(locale("en").journal as Tree));
    const ru = Object.keys(leaves(locale("ru").journal as Tree));
    expect(base(ru)).toEqual(base(en));
    for (const key of en.filter((k) => k.endsWith("_one")).map((k) => k.replace(PLURAL, ""))) {
      for (const form of ["one", "few", "many", "other"]) expect(ru, `${key}_${form}`).toContain(`${key}_${form}`);
    }
    const empty = [...Object.entries(leaves(locale("en").journal as Tree)), ...Object.entries(leaves(locale("ru").journal as Tree))].filter(
      ([, v]) => !v.trim(),
    );
    expect(empty).toEqual([]);
  });

  it("names no provider or model in the static texts", () => {
    for (const lang of ["en", "ru"] as const) {
      const all = Object.values(leaves(locale(lang).journal as Tree)).join(" ");
      expect(all).not.toMatch(AI_SETTINGS);
    }
  });

  for (const lang of ["en", "ru"] as const) {
    it(`leaks no raw key in ${lang.toUpperCase()}`, async () => {
      await initI18n(lang);
      m.auth = { user: null, ready: true };
      const markups = [
        html(timeline()),
        html(timeline({ zoom: "week" })),
        html(timeline({ transits: { visible: true, status: "error" } })),
        html(timeline({ transits: READY_EMPTY })),
        html(panel({ coincidences: { date: "2026-03-05", occurrences: OCCURRENCES.slice(0, 3), intervals: [SATURN, MOON] } })),
        html(panel({ entries: [], selectedEntry: null })),
        html(panel({ quota: { used: 20, limit: 20 } })),
        html(<TailorConsentDialog open noteText="A note" dailyLimit={20} onConfirm={() => {}} onDecline={() => {}} />),
        html(<JournalView profileId="p1" ownerDeviceId="device" />),
        html(timeline({ selectedIntervalId: PLUTO.id, transits: { ...(READY as object), angles: { source: "relocation", place: "Lisbon" } } as TransitLayerView })),
        html(timeline({ zoom: "week", selectedIntervalId: MARS.id, transits: { ...(READY as object), angles: { source: "birth", place: "Riga" } } as TransitLayerView })),
        html(timeline({ zoom: "week", transits: READY_EMPTY })),
      ];
      for (const markup of markups) {
        expect(markup).not.toMatch(RAW_KEY);
        expect(markup).not.toMatch(RAW_JOURNAL_KEY);
        expect(markup).not.toMatch(AI_SETTINGS);
      }
      if (lang === "ru") {
        const year = html(timeline());
        expect(year).toContain('aria-label="5 марта 2026 г.: 3 точных транзита"');
        expect(year).toContain('aria-label="6 марта 2026 г.: 1 точный транзит"');
        expect(html(timeline({ zoom: "week" }))).toContain('title="Луна квадратура Солнце (натал), 14:32"');
        expect(textOf(markups[8])).toContain("Войдите, чтобы вести личный дневник этого профиля");
        expect(textOf(markups[7])).toContain("дневник отправит текст этой заметки внешнему сервису ИИ");
        expect(bars(year).find((b) => b.id === SATURN.id)?.label).toBe(
          "Сатурн квадратура Солнце (натал), действует 3 мар. – 20 мая 2026 г., точный аспект 10 апр. 2026 г.",
        );
        expect(bars(markups[10]).find((b) => b.id === MARS.id)?.label).toContain("; начался до этой недели");
        const yearRu = plain(textOf(markups[9]));
        expect(yearRu).toContain("Действует 1 октября 2026 г. – после 31 декабря 2026 г.");
        expect(yearRu).toContain("Асцендент и Середина неба: релокация — Lisbon");
        expect(plain(textOf(markups[10]))).toContain("Асцендент и Середина неба: место рождения — Riga");
        expect(plain(textOf(markups[4]))).toContain("В этот день действовали 2 периода транзитов:");
        expect(textOf(markups[11])).toContain("На этой неделе периодов транзитов нет.");
      }
      await initI18n("en");
    });
  }
});

describe("profile page wiring (DEC-017)", () => {
  const source = readFileSync(join(SRC, "pages", "ProfileDetail.tsx"), "utf-8");

  it("opens the journal as the Journal tab (?tab=journal), reset for every profile", () => {
    expect(source).toContain('import { JournalView } from "@/components/journal/JournalView";');
    expect(source).toMatch(/const validTabs = \[[^\]]*"journal"[^\]]*\]/);
    expect(source).toContain('["journal", t("tabs.journal")]');
    expect(source).toContain('<TabsContent value="journal">');
    expect(source).toContain("<JournalView key={profile.id} profileId={profile.id} ownerDeviceId={deviceId} />");
  });

  it("has the tab label and its help text in both languages", () => {
    expect(HELP_TABS).toContain("journal");
    expect(leaves(locale("en"))["tabs.journal"]).toBe("Journal");
    expect(leaves(locale("ru"))["tabs.journal"]).toBe("Дневник");
    for (const lang of ["en", "ru"] as const) {
      const all = leaves(locale(lang));
      for (const key of [
        "help.tabs.journal",
        "help.journal.layer",
        "help.journal.zoom",
        "help.journal.tailor",
        "help.journal.sharedDate",
        "help.journal.periods",
      ]) {
        expect(all[key], `${lang}:${key}`).toBeTruthy();
      }
    }
  });
});
