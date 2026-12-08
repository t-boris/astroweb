import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { RAW_KEY, initI18n, textOf } from "@/components/chart/__tests__/tablesTestSupport";
import { HELP_TABS } from "@/lib/helpKeys";
import type { JournalEntry, TransitOccurrence } from "@/types/journal";

/** The Journal tab (REQ-001, REQ-002): server-rendered markup with the real EN and RU texts. */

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
import { generalQuestionIndex } from "@/lib/journalTimeline";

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

const READY: TransitLayerView = { visible: true, status: "ready", occurrences: OCCURRENCES, timeKnown: true };

function timeline(extra: Partial<JournalTimelineProps> = {}): ReactElement {
  const props: JournalTimelineProps = {
    zoom: "year",
    focusDate: "2026-03-05",
    today: "2026-12-07",
    entries: ENTRIES,
    selectedEntryId: null,
    transits: READY,
    onSelectEntry: () => {},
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
    const markup = html(panel({ coincidences: OCCURRENCES.slice(0, 3) }));
    const text = textOf(markup);
    expect(text).toContain("3 exact transits fell on this date:");
    expect(text).toContain("Moon square natal Sun, 14:32");
    expect(text).toContain("A shared date is not a cause and not a prediction.");
    expect(text).not.toMatch(/\b(caused|causes|predicted|predicts|because of)\b/i);
  });

  it("shows no coincidence block when the layer is off", () => {
    expect(html(panel({ coincidences: null }))).not.toContain("data-coincidence");
  });
});

describe("transit layer states (REQ-002 AC10, AC11)", () => {
  it("is off by default in the container and hides only the lanes", () => {
    const markup = html(timeline({ transits: { visible: false } }));
    expect(markers(markup, "transit")).toHaveLength(0);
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
  });

  it("loads quietly in the lane only", () => {
    const markup = html(timeline({ transits: { visible: true, status: "loading" } }));
    expect(markup).toContain('data-transit-lane-status="loading"');
    expect(textOf(markup)).toContain("Calculating exact transits…");
    expect(markers(markup, "event")).toHaveLength(2);
  });

  it("explains the missing angles when the birth time is unknown", () => {
    const markup = html(timeline({ transits: { visible: true, status: "ready", occurrences: [], timeKnown: false } }));
    expect(textOf(markup)).toContain("Birth time unknown: aspects to the Ascendant and Midheaven are not shown.");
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
        html(timeline({ transits: { visible: true, status: "ready", occurrences: [], timeKnown: false } })),
        html(panel({ coincidences: OCCURRENCES.slice(0, 3) })),
        html(panel({ entries: [], selectedEntry: null })),
        html(panel({ quota: { used: 20, limit: 20 } })),
        html(<TailorConsentDialog open noteText="A note" dailyLimit={20} onConfirm={() => {}} onDecline={() => {}} />),
        html(<JournalView profileId="p1" ownerDeviceId="device" />),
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
      for (const key of ["help.tabs.journal", "help.journal.layer", "help.journal.zoom", "help.journal.tailor", "help.journal.sharedDate"]) {
        expect(all[key], `${lang}:${key}`).toBeTruthy();
      }
    }
  });
});
