import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CALENDAR_FILTERS } from "@/lib/calendarModel";
import { JournalTimeline, type JournalTimelineProps, type TransitLayerView } from "@/components/journal/JournalTimeline";
import { JournalEntryPanel, type JournalEntryPanelProps } from "@/components/journal/JournalEntryPanel";
import {
  JOURNAL_ORBS,
  type JournalAspect,
  type JournalBodyId,
  type JournalEntry,
  type JournalTargetId,
  type TransitInterval,
  type TransitOccurrence,
} from "@/types/journal";

/**
 * Shared fixtures of the calendar tests: one consistent set of events, exact passes and intervals around the week of
 * Mon Mar 2 .. Sun Mar 8, 2026 (the server's shapes, DEC-021), and helpers that render the views with the real texts.
 */

export const WEB = join(__dirname, "..", "..", "..", "..");
export const SRC = join(WEB, "src");

export type Tree = { [key: string]: string | Tree };
export const locale = (lang: "en" | "ru") => JSON.parse(readFileSync(join(WEB, "public", "locales", lang, "translation.json"), "utf-8")) as Tree;

export function leaves(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[path] = value;
    else Object.assign(out, leaves(value, path));
  }
  return out;
}

/** A journal or calendar key that was not found renders as the key itself. */
export const RAW_JOURNAL_KEY = /\bjournal\.[a-z]+\.?[A-Za-z0-9_]*/;
export const RAW_CALENDAR_KEY = /\bcalendar\.[a-z][A-Za-z0-9_.]*/;
/** DEC-020: users never see AI settings, so no markup may name a provider or a model. */
export const AI_SETTINGS = /anthropic|openai|gemini|google|claude|haiku|sonnet|opus|gpt/i;
/** No calendar text may claim that a transit causes or predicts something. */
export const CAUSAL = /\b(caused|causes|predicted|predicts|because of|will happen)\b/i;

export const html = (element: ReactElement) => renderToStaticMarkup(element);
export const count = (markup: string, needle: string) => markup.split(needle).length - 1;
/** Intl separates date spans with thin spaces; compare text with plain ones. */
export const plain = (text: string | undefined) => (text ?? "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
export const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** Start tags of the given element carrying the given attribute. */
export function tags(markup: string, element: string, attribute: string): string[] {
  return [...markup.matchAll(new RegExp(`<${element}\\b[^>]*\\s${attribute}="[^"]*"[^>]*>`, "g"))].map((x) => x[0]);
}

/** The markup of the first element `<tag ... attribute="value"...>` up to its matching close tag. */
export function elementOf(markup: string, tag: string, attribute: string, value: string): string {
  const open = new RegExp(`<${tag}\\b[^>]*\\s${attribute}="${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`).exec(markup);
  if (!open) return "";
  let depth = 0;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  re.lastIndex = open.index;
  for (let m = re.exec(markup); m; m = re.exec(markup)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return markup.slice(open.index, m.index + m[0].length);
  }
  return markup.slice(open.index);
}

export function entry(id: string, date: string, note: string, extra: Partial<JournalEntry> = {}): JournalEntry {
  return { id, date, note, answer: "", tailored: null, createdAt: `${date}T10:00:00.000Z`, updatedAt: `${date}T10:00:00.000Z`, ...extra };
}

export function occ(
  id: string,
  date: string,
  time: string,
  body: JournalBodyId,
  aspect: JournalAspect,
  target: JournalTargetId,
  retrograde = false,
): TransitOccurrence {
  return { id, date, time, utc: `${date}T${time}:00.000Z`, body, aspect, target, retrograde };
}

/** An active interval as the server sends it; a null boundary lies beyond the server's search. */
export function interval(
  body: JournalBodyId,
  aspect: JournalAspect,
  target: JournalTargetId,
  start: [string, string] | null,
  end: [string, string] | null,
  exacts: TransitOccurrence[] = [],
): TransitInterval {
  const moment = ([date, time]: [string, string]) => ({ utc: `${date}T${time}:00.000Z`, date, time });
  const anchor = start ? `${start[0]}T${start[1]}` : end ? `e${end[0]}T${end[1]}` : "open";
  return { id: `${body}-${aspect}-${target}-${anchor}`, body, aspect, target, orb: JOURNAL_ORBS[body], start: start && moment(start), end: end && moment(end), exacts };
}

// Exact passes. Week of Mar 2..8, 2026 unless noted.
export const X_MARS = occ("x-mars", "2026-03-02", "11:00", "Mars", "conjunction", "MC");
export const X_URANUS = occ("x-ura", "2026-03-04", "06:00", "Uranus", "trine", "Venus");
export const X_SUN = occ("x-sun", "2026-03-05", "03:10", "Sun", "trine", "Moon");
export const X_MOON = occ("x-moon", "2026-03-05", "14:32", "Moon", "square", "Sun");
export const X_MERCURY = occ("x-mer", "2026-03-05", "21:05", "Mercury", "conjunction", "MC", true);
export const X_VENUS = occ("x-ven", "2026-03-06", "08:00", "Venus", "sextile", "Mars");
export const X_SUN_OUT = occ("x-sun-out", "2026-03-09", "05:00", "Sun", "sextile", "Jupiter");
export const X_MOON_OUT = occ("x-moon-out", "2026-03-09", "01:00", "Moon", "trine", "Mars");
export const X_JUPITER_1 = occ("x-jup1", "2025-12-10", "03:00", "Jupiter", "trine", "Moon");
export const X_JUPITER_2 = occ("x-jup2", "2026-01-15", "20:00", "Jupiter", "trine", "Moon", true);
export const X_SATURN = occ("x-sat", "2026-04-10", "14:00", "Saturn", "square", "Sun");
export const X_NEPTUNE = occ("x-nep", "2026-05-25", "06:00", "Neptune", "sextile", "Mars");
export const X_PLUTO = occ("x-plu", "2026-11-20", "07:00", "Pluto", "opposition", "ASC");

// Long themes (Jupiter to Pluto).
export const JUPITER = interval("Jupiter", "trine", "Moon", ["2025-11-20", "10:00"], ["2026-02-05", "10:00"], [X_JUPITER_1, X_JUPITER_2]);
export const URANUS = interval("Uranus", "trine", "Venus", ["2026-02-10", "08:00"], ["2026-04-02", "08:00"], [X_URANUS]);
export const SATURN = interval("Saturn", "square", "Sun", ["2026-03-03", "09:00"], ["2026-05-20", "18:00"], [X_SATURN]);
export const NEPTUNE = interval("Neptune", "sextile", "Mars", ["2026-04-01", "00:30"], ["2026-07-31", "22:00"], [X_NEPTUNE]);
export const PLUTO = interval("Pluto", "opposition", "ASC", ["2026-10-01", "12:00"], null, [X_PLUTO]);
// Planets and the Moon.
export const MARS = interval("Mars", "conjunction", "MC", ["2026-02-27", "05:00"], ["2026-03-04", "19:00"], [X_MARS]);
export const SUN = interval("Sun", "trine", "Moon", ["2026-03-04", "02:00"], ["2026-03-06", "04:00"], [X_SUN]);
export const MERCURY = interval("Mercury", "conjunction", "MC", ["2026-03-03", "07:00"], ["2026-03-09", "12:00"], [X_MERCURY]);
export const MOON = interval("Moon", "square", "Sun", ["2026-03-05", "13:40"], ["2026-03-05", "15:20"], [X_MOON]);
export const VENUS = interval("Venus", "sextile", "Mars", ["2026-03-05", "06:00"], ["2026-03-10", "02:00"], [X_VENUS]);
export const SUN_OUT = interval("Sun", "sextile", "Jupiter", ["2026-03-07", "18:00"], ["2026-03-10", "16:00"], [X_SUN_OUT]);
export const MOON_OUT = interval("Moon", "trine", "Mars", ["2026-03-08", "22:00"], ["2026-03-09", "03:00"], [X_MOON_OUT]);

const byUtc = (a: { utc: string }, b: { utc: string }) => (a.utc < b.utc ? -1 : a.utc > b.utc ? 1 : 0);
export const OCCURRENCES: TransitOccurrence[] = [
  X_JUPITER_2,
  X_MARS,
  X_URANUS,
  X_SUN,
  X_MOON,
  X_MERCURY,
  X_VENUS,
  X_MOON_OUT,
  X_SUN_OUT,
  X_SATURN,
  X_NEPTUNE,
  X_PLUTO,
].sort(byUtc);
/** In the server's order: by start, then id. */
export const INTERVALS = [JUPITER, URANUS, MARS, SATURN, MERCURY, SUN, VENUS, MOON, SUN_OUT, MOON_OUT, NEPTUNE, PLUTO];

export const ENTRIES = [entry("e1", "2026-03-05", "First day at the new job"), entry("e2", "2026-03-20", "Moved flats")];

export const READY: TransitLayerView = { visible: true, status: "ready", occurrences: OCCURRENCES, intervals: INTERVALS, timeKnown: true, angles: null };
export const READY_EMPTY: TransitLayerView = { visible: true, status: "ready", occurrences: [], intervals: [], timeKnown: false, angles: null };

export function timeline(extra: Partial<JournalTimelineProps> = {}): ReactElement {
  const props: JournalTimelineProps = {
    zoom: "week",
    focusDate: "2026-03-05",
    today: "2026-03-04",
    entries: ENTRIES,
    selectedEntryId: null,
    transits: READY,
    filters: DEFAULT_CALENDAR_FILTERS,
    onFiltersChange: () => {},
    selection: null,
    onSelectTransit: () => {},
    onSelectEntry: () => {},
    onOpenWeek: () => {},
    onFocusDate: () => {},
    onNavigate: () => {},
    onToday: () => {},
    onZoomChange: () => {},
    onToggleLayer: () => {},
    onRetryTransits: () => {},
    ...extra,
  };
  return createElement(JournalTimeline, props);
}

export function panel(extra: Partial<JournalEntryPanelProps> = {}): ReactElement {
  const props: JournalEntryPanelProps = {
    entries: ENTRIES,
    selectedEntry: ENTRIES[0],
    focusDate: "2026-03-05",
    quota: { used: 0, limit: 20 },
    coincidences: null,
    transitSelection: null,
    onSelectTransit: () => {},
    onSelectEntry: () => {},
    onCreate: async () => ENTRIES[0],
    onUpdate: async () => ENTRIES[0],
    onDelete: async () => {},
    onTailor: async () => ({ kind: "outcome", outcome: "tailored" }),
    ...extra,
  };
  return createElement(JournalEntryPanel, props);
}
