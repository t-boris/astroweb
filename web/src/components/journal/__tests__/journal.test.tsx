import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RAW_KEY, initI18n, textOf } from "@/components/chart/__tests__/tablesTestSupport";
import { HELP_TABS } from "@/lib/helpKeys";
import { resolveTabParam } from "@/lib/profileTabs";
import { generalQuestionIndex } from "@/lib/journalTimeline";
import {
  AI_SETTINGS,
  ENTRIES,
  RAW_CALENDAR_KEY,
  RAW_JOURNAL_KEY,
  READY,
  READY_EMPTY,
  SRC,
  X_MERCURY,
  X_SUN,
  MERCURY,
  SATURN,
  SUN,
  entry,
  html,
  leaves,
  locale,
  panel,
  tags,
  timeline,
  type Tree,
} from "./calendarFixtures";

/**
 * The Calendar tab (DEC-012; journal REQ-001, REQ-002): sign-in, the entry editor, the consent dialog, the transit
 * layer's states, the texts and the page wiring. The week, year and explanations are in calendar.test.tsx.
 */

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
import { TailorConsentDialog } from "@/components/journal/TailorConsentDialog";
import { ReflectionQuestion } from "@/components/journal/ReflectionQuestion";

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
    expect(textOf(markup)).toContain("Sign in to keep a private calendar for this profile");
    expect(markup).toMatch(/<button[^>]*>.*Sign in<\/button>/);
    expect(m.getJournal).not.toHaveBeenCalled();
    expect(markup).not.toContain("data-journal-timeline");
  });

  it("names the Calendar in the page heading (DEC-012)", () => {
    const text = textOf(html(<JournalView profileId="p1" ownerDeviceId="device" />));
    expect(text).toContain("Calendar");
    expect(text).not.toMatch(/journal/i);
  });

  it("stays quiet while auth is not known yet", () => {
    m.auth = { user: null, ready: false };
    const markup = html(<JournalView profileId="p1" ownerDeviceId="device" />);
    expect(textOf(markup)).toContain("Opening the calendar…");
    expect(markup).not.toContain("data-journal-signed-out");
  });

  it("opens the sign-in popup first in the click handler", () => {
    const source = readFileSync(join(SRC, "components", "journal", "JournalView.tsx"), "utf-8");
    const body = source.match(/async function signIn\(\) \{([\s\S]*?)\n {2}\}/)?.[1] ?? "";
    const firstStatement = body.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("//"));
    expect(firstStatement).toBe("const pending = ensureSignedIn(ownerDeviceId);");
  });
});

describe("transit layer (REQ-003 AC7; journal REQ-002 AC10, AC11)", () => {
  it("hides the whole transit layer when the switch is off and keeps the events", () => {
    for (const zoom of ["week", "year"] as const) {
      const markup = html(timeline({ zoom, transits: { visible: false } }));
      expect(markup).toMatch(/role="switch" aria-checked="false"/);
      for (const part of ["data-calendar-filters", "data-calendar-legend", "data-calendar-themes", "data-calendar-also", "data-year-themes", "data-agenda-item", "data-quiet-day", "data-shared", "data-transit-lane-status"]) {
        expect(markup, `${zoom}: ${part}`).not.toContain(part);
      }
    }
    const week = html(timeline({ transits: { visible: false } }));
    expect(tags(week, "button", "data-marker").map((tag) => /data-date="([^"]+)"/.exec(tag)?.[1])).toEqual(["2026-03-05"]);
    const year = html(timeline({ zoom: "year", transits: { visible: false } }));
    expect(tags(year, "button", "data-marker").map((tag) => /data-date="([^"]+)"/.exec(tag)?.[1])).toEqual(["2026-03-05", "2026-03-20"]);
  });

  it("says the calculation is unavailable, offers Retry and keeps the events", () => {
    for (const zoom of ["week", "year"] as const) {
      const markup = html(timeline({ zoom, transits: { visible: true, status: "error" } }));
      expect(markup).toContain('data-transit-lane-status="error"');
      expect(textOf(markup)).toContain("Transit calculations are unavailable right now — your calendar still works.");
      expect(markup).toMatch(/<button[^>]*>.*Try again<\/button>/);
      expect(markup).toContain("data-marker=");
      expect(markup).not.toContain("data-agenda-item");
      expect(markup).not.toContain("data-year-theme=");
    }
  });

  it("loads quietly and keeps the events", () => {
    const markup = html(timeline({ transits: { visible: true, status: "loading" } }));
    expect(markup).toContain('data-transit-lane-status="loading"');
    expect(textOf(markup)).toContain("Calculating exact transits…");
    expect(markup).toContain('data-marker="entry"');
  });

  it("explains the missing angles when the birth time is unknown", () => {
    const markup = html(timeline({ transits: READY_EMPTY }));
    expect(textOf(markup)).toContain("Birth time unknown: aspects to the Ascendant and Midheaven are not shown.");
    expect(markup).not.toContain("data-journal-angles");
  });

  it("names the relocation place or the birthplace its Ascendant and Midheaven use (journal DEC-022)", () => {
    const relocated = html(timeline({ transits: { ...(READY as object), angles: { source: "relocation", place: "Lisbon, Portugal" } } as typeof READY }));
    expect(relocated).toContain('data-journal-angles="relocation"');
    expect(textOf(relocated)).toContain("Ascendant and Midheaven: relocated to Lisbon, Portugal");
    const birth = html(timeline({ zoom: "year", transits: { ...(READY as object), angles: { source: "birth", place: "Riga, Latvia" } } as typeof READY }));
    expect(textOf(birth)).toContain("Ascendant and Midheaven: birthplace Riga, Latvia");
    expect(html(timeline())).not.toContain("data-journal-angles");
    expect(html(timeline({ transits: { visible: false } }))).not.toContain("data-journal-angles");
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
    expect(markup.split("aria-pressed=").length - 1).toBeGreaterThanOrEqual(2);
    expect(markup).toContain('data-question="general"');
    const general = leaves(locale("en"))[`journal.general.q${generalQuestionIndex("e1")}`];
    expect(text).toContain(general);
    expect(text).toContain("Tailor the question to my note");
    expect(markup).toContain('data-journal-new-entry=""');
    expect(markup).toContain('type="date"');
    expect(markup).toContain('value="2026-03-05"');
    // The owner's event takes the events' sky blue, not the gold of a conjunction (DEC-025).
    expect(markup).toContain("#7dd3fc");
    expect(markup).not.toContain("#e8c969");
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

  it("asks for an event when the calendar is empty", () => {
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
    expect(textOf(markup)).toContain("To write a question about this event, the calendar will send the text of this note to an external AI service.");
    expect(markup).not.toMatch(AI_SETTINGS);
    const box = markup.match(/<textarea[^>]*readOnly=""[^>]*>([\s\S]*?)<\/textarea>/i) ?? markup.match(/<textarea[^>]*readonly[^>]*>([\s\S]*?)<\/textarea>/i);
    expect(box).not.toBeNull();
    expect(decode(box![1]).replace(/^\n/, "")).toBe(note);
    const text = textOf(markup);
    expect(text).toContain("Only the text of this note is sent");
    expect(text).toContain("If you change the text later, the calendar will ask you again.");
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

  for (const ns of ["journal", "calendar"] as const) {
    it(`has the same ${ns} keys in EN and RU (plural forms aside), none empty`, () => {
      const en = Object.keys(leaves(locale("en")[ns] as Tree));
      const ru = Object.keys(leaves(locale("ru")[ns] as Tree));
      expect(base(ru)).toEqual(base(en));
      for (const key of en.filter((k) => k.endsWith("_one")).map((k) => k.replace(PLURAL, ""))) {
        for (const form of ["one", "few", "many", "other"]) expect(ru, `${key}_${form}`).toContain(`${key}_${form}`);
      }
      const empty = [...Object.entries(leaves(locale("en")[ns] as Tree)), ...Object.entries(leaves(locale("ru")[ns] as Tree))].filter(([, v]) => !v.trim());
      expect(empty).toEqual([]);
    });
  }

  it("names no provider or model and no causal claim in the static texts", () => {
    for (const lang of ["en", "ru"] as const) {
      const all = [locale(lang).journal, locale(lang).calendar].map((tree) => Object.values(leaves(tree as Tree)).join(" ")).join(" ");
      expect(all).not.toMatch(AI_SETTINGS);
    }
    expect(Object.values(leaves(locale("en").calendar as Tree)).join(" ")).not.toMatch(/\b(caused|causes|predicted|predicts|because of|will happen|you will)\b/i);
  });

  for (const lang of ["en", "ru"] as const) {
    it(`leaks no raw key in ${lang.toUpperCase()}`, async () => {
      await initI18n(lang);
      m.auth = { user: null, ready: true };
      const markups = [
        html(timeline()),
        html(timeline({ zoom: "year" })),
        html(timeline({ transits: { visible: true, status: "error" } })),
        html(timeline({ zoom: "year", transits: READY_EMPTY })),
        html(timeline({ transits: READY_EMPTY })),
        html(panel({ coincidences: { date: "2026-03-05", occurrences: [X_SUN, X_MERCURY], intervals: [SATURN, SUN, MERCURY] } })),
        html(panel({ entries: [], selectedEntry: null })),
        html(panel({ quota: { used: 20, limit: 20 } })),
        html(<TailorConsentDialog open noteText="A note" dailyLimit={20} onConfirm={() => {}} onDecline={() => {}} />),
        html(<JournalView profileId="p1" ownerDeviceId="device" />),
      ];
      for (const markup of markups) {
        expect(markup).not.toMatch(RAW_KEY);
        expect(markup).not.toMatch(RAW_JOURNAL_KEY);
        expect(markup).not.toMatch(RAW_CALENDAR_KEY);
        expect(markup).not.toMatch(AI_SETTINGS);
      }
      if (lang === "ru") {
        expect(textOf(markups[9])).toContain("Войдите, чтобы вести личный календарь этого профиля");
        expect(textOf(markups[9])).not.toMatch(/дневник/i);
        expect(textOf(markups[8])).toContain("календарь отправит текст этой заметки внешнему сервису ИИ");
        expect(textOf(markups[2])).toContain("Расчёт транзитов сейчас недоступен — календарь при этом работает.");
      }
      await initI18n("en");
    });
  }
});

describe("profile page wiring (DEC-012)", () => {
  const source = readFileSync(join(SRC, "pages", "ProfileDetail.tsx"), "utf-8");
  const validTabs = JSON.parse(`[${/const validTabs = \[([^\]]*)\]/.exec(source)![1]}]`) as string[];

  it("opens the calendar as the Calendar tab (?tab=calendar), reset for every profile", () => {
    expect(validTabs).toContain("calendar");
    expect(validTabs).not.toContain("journal");
    expect(source).toContain('["calendar", t("tabs.calendar")]');
    expect(source).toContain('<TabsContent value="calendar">');
    expect(source).toContain("<JournalView key={profile.id} profileId={profile.id} ownerDeviceId={deviceId} />");
    expect(source).not.toContain('t("tabs.journal")');
  });

  it("still opens old ?tab=journal links and writes ?tab=calendar when the tab is switched to", () => {
    expect(resolveTabParam("journal", validTabs)).toBe("calendar");
    expect(resolveTabParam("calendar", validTabs)).toBe("calendar");
    expect(resolveTabParam("chart", validTabs)).toBe("chart");
    expect(resolveTabParam("nope", validTabs)).toBeNull();
    expect(resolveTabParam(null, validTabs)).toBeNull();
    // The page resolves the param through the alias and writes the tab it switches to into the URL.
    expect(source).toContain("useState(resolveTabParam(tabParam, validTabs) ?? \"chart\")");
    expect(source).toContain("<Tabs value={activeTab} onValueChange={selectTab}");
    expect(source).toMatch(/function selectTab\(tab: string\) \{\s*setActiveTab\(tab\);\s*const next = new URLSearchParams\(searchParams\);\s*next\.set\("tab", tab\);\s*setSearchParams\(next, \{ replace: true \}\);/);
    expect(source).toMatch(/if \(tab !== tabParam\) \{\s*const next = new URLSearchParams\(searchParams\);\s*next\.set\("tab", tab\);/);
  });

  it("has the tab label and its help text in both languages", () => {
    expect(HELP_TABS).toContain("calendar");
    expect(HELP_TABS).not.toContain("journal");
    expect(leaves(locale("en"))["tabs.calendar"]).toBe("Calendar");
    expect(leaves(locale("ru"))["tabs.calendar"]).toBe("Календарь");
    for (const lang of ["en", "ru"] as const) {
      const all = leaves(locale(lang));
      expect(all["help.tabs.calendar"], `${lang}:help.tabs.calendar`).toBeTruthy();
      expect(all["journal.title"]).toBe(lang === "en" ? "Calendar" : "Календарь");
    }
  });

  it("keeps the journal's data and callable names (REQ-003 AC3)", () => {
    const api = readFileSync(join(SRC, "api", "journal.ts"), "utf-8");
    for (const name of ["getJournal", "saveJournalEntry", "deleteJournalEntry", "tailorJournalQuestion", "getJournalTransits"]) expect(api).toContain(name);
    // No calendar-specific callable exists.
    expect(readdirSync(join(SRC, "api"))).not.toContain("calendar.ts");
  });
});
