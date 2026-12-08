import { readFileSync } from "node:fs";
import { join } from "node:path";
import i18next, { type TFunction } from "i18next";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { RAW_KEY, initI18n, textOf } from "@/components/chart/__tests__/tablesTestSupport";
import { TransitExplanation } from "@/components/journal/TransitExplanation";
import { CoincidenceBlock } from "@/components/journal/CoincidenceBlock";
import { explainInterval, explainOccurrence, explanationId, explanationText } from "@/components/journal/calendarText";
import { DEFAULT_CALENDAR_FILTERS, shownOnly, type CalendarFilters, type TransitSelection } from "@/lib/calendarModel";
import { weekRange, yearRange } from "@/lib/journalTimeline";
import { CALENDAR_ASPECTS, CALENDAR_TARGETS } from "@/lib/helpKeys";
import { JOURNAL_BODIES } from "@/types/journal";
import {
  AI_SETTINGS,
  CAUSAL,
  ENTRIES,
  JUPITER,
  MARS,
  MERCURY,
  MOON,
  MOON_OUT,
  NEPTUNE,
  PLUTO,
  RAW_CALENDAR_KEY,
  RAW_JOURNAL_KEY,
  SATURN,
  SRC,
  SUN,
  SUN_OUT,
  URANUS,
  VENUS,
  X_MARS,
  X_MERCURY,
  X_MOON,
  X_SUN,
  X_URANUS,
  X_VENUS,
  attr,
  count,
  elementOf,
  html,
  interval,
  occ,
  panel,
  plain,
  tags,
  timeline,
} from "./calendarFixtures";

/**
 * The transit calendar's week, year, explanations and event lists (REQ-003..REQ-005; DEC-013, DEC-025..DEC-027),
 * rendered with the real texts in both languages.
 */

const ALL_ON: CalendarFilters = { themes: true, planets: true, moon: true };
const GREEN = "#34d399";
const RED = "#fb7185";
const GOLD = "#e8c969";
const SKY = "#7dd3fc";
const TONE = { harmonious: GREEN, tense: RED, conjunction: GOLD } as const;

const text = (markup: string) => plain(textOf(markup));
const week = (extra: Parameters<typeof timeline>[0] = {}) => html(timeline(extra));
const year = (extra: Parameters<typeof timeline>[0] = {}) => html(timeline({ zoom: "year", ...extra }));
const dayOf = (markup: string, date: string) => elementOf(markup, "li", "data-calendar-day", date);
const itemOf = (markup: string, id: string) => elementOf(markup, "li", "data-agenda-item", id);
const themeCardOf = (markup: string, id: string) => elementOf(markup, "li", "data-theme-card", id);
const yearRowOf = (markup: string, id: string) => elementOf(markup, "li", "data-year-theme", id);
const sectionOf = (markup: string, attribute: string) => elementOf(markup, "section", attribute, "");

beforeAll(async () => {
  await initI18n("en");
});

afterEach(async () => {
  await initI18n("en");
});

describe("the week in words and colour (REQ-004)", () => {
  it("lists the themes of the week as cards in words, with their dates, exact dates and one line of meaning", () => {
    const markup = week();
    const section = sectionOf(markup, "data-calendar-themes");
    expect(text(section)).toContain("Themes of the week");
    expect(tags(section, "li", "data-theme-card").map((tag) => attr(tag, "data-theme-card"))).toEqual([URANUS.id, SATURN.id]);
    const uranus = text(themeCardOf(markup, URANUS.id));
    expect(uranus).toContain("Uranus trine your Venus");
    expect(uranus).toContain("Exact this week");
    expect(uranus).toContain("Supportive");
    expect(uranus).toContain("Active Feb 10 – Apr 2, 2026");
    expect(uranus).toContain("exact Mar 4, 2026");
    expect(uranus).toContain("change, surprises · love, money, values");
    const saturn = themeCardOf(markup, SATURN.id);
    expect(text(saturn)).toContain("Saturn square your Sun");
    expect(text(saturn)).toContain("Challenging");
    expect(text(saturn)).toContain("exact Apr 10, 2026");
    expect(text(saturn)).not.toContain("Exact this week");
    expect(saturn).toContain('data-nature="tense"');
    expect(saturn).toContain(RED);
    expect(themeCardOf(markup, URANUS.id)).toContain('data-exact-this-week="true"');
  });

  it("runs the days Monday to Sunday: events first, then the shown exact transits in time order with their time", () => {
    const markup = week();
    const days = tags(markup, "li", "data-calendar-day").map((tag) => attr(tag, "data-calendar-day"));
    expect(days).toEqual(["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08"]);
    const thursday = dayOf(markup, "2026-03-05");
    expect(text(thursday)).toMatch(/^Thu Mar 5 Shared date Your event First day at the new job 03:10 Sun trine your Moon .* 21:05 Mercury conjunct your Midheaven/);
    expect(thursday.indexOf('data-marker="entry"')).toBeLessThan(thursday.indexOf("data-agenda-item"));
    expect(tags(thursday, "li", "data-agenda-item").map((tag) => attr(tag, "data-agenda-item"))).toEqual([X_SUN.id, X_MERCURY.id]);
    // A fast transit also gives its active dates; a retrograde pass carries ℞ beside its words.
    expect(text(itemOf(markup, X_SUN.id))).toContain("active Mar 4 – 6, 2026");
    expect(text(itemOf(markup, X_MERCURY.id))).toContain("℞");
    expect(text(itemOf(markup, X_MARS.id))).toBe("11:00 Mars conjunct your Midheaven ♂ ☌ MC active Feb 27 – Mar 4, 2026");
    expect(text(itemOf(markup, X_VENUS.id))).toContain("08:00 Venus sextile your Mars");
  });

  it("marks a long theme exact that day as its peak and says a day with nothing is quiet", () => {
    const markup = week();
    const peak = itemOf(markup, X_URANUS.id);
    expect(peak).toContain('data-peak="true"');
    expect(text(peak)).toContain("Uranus trine your Venus");
    expect(text(peak)).toContain("Peak of a long theme");
    expect(count(markup, 'data-peak="true"')).toBe(1);
    const quiet = tags(markup, "li", "data-calendar-day").filter((_, i) => dayOf(markup, ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08"][i]).includes("data-quiet-day"));
    expect(quiet.map((tag) => attr(tag, "data-calendar-day"))).toEqual(["2026-03-03", "2026-03-07", "2026-03-08"]);
    expect(text(dayOf(markup, "2026-03-03"))).toBe("Tue Mar 3 Quiet day");
  });

  it("lists fast periods exact outside the week once under Also in effect, with their exact date, and draws no bars", () => {
    const markup = week();
    const section = sectionOf(markup, "data-calendar-also");
    expect(text(section)).toBe("Also in effect this week Sun sextile your Jupiter ☉ ⚹ ♃ active Mar 7 – 10, 2026 · exact Mar 9, 2026");
    expect(tags(section, "li", "data-also-active").map((tag) => attr(tag, "data-also-active"))).toEqual([SUN_OUT.id]);
    // With the Moon shown, its period exact next week joins, ordered by the exact moment.
    const withMoon = sectionOf(week({ filters: ALL_ON }), "data-calendar-also");
    expect(tags(withMoon, "li", "data-also-active").map((tag) => attr(tag, "data-also-active"))).toEqual([MOON_OUT.id, SUN_OUT.id]);
    expect(markup).not.toContain("data-bar");
    expect(markup).not.toContain("data-exact-date");
  });

  it("names every transit in words: glyphs are hidden from screen readers and never stand alone", () => {
    const markup = week({ filters: ALL_ON });
    const items = [...tags(markup, "li", "data-agenda-item"), ...tags(markup, "li", "data-theme-card"), ...tags(markup, "li", "data-also-active")];
    expect(items.length).toBe(2 + 6 + 2);
    for (const button of tags(markup, "button", "aria-controls")) {
      expect(attr(button, "aria-label")).toMatch(/^What does “.+ (conjunct|sextile|square|trine|opposite) your .+” mean\?$/);
    }
    for (const glyphs of markup.match(/<span[^>]*>[♂☌☉△☽☿♀⚹♅♄□♃♆♇☍][^<]*<\/span>/g) ?? []) expect(glyphs).toContain('aria-hidden="true"');
  });

  it("colours every transit by the character of its aspect and the owner's events in sky blue (DEC-025)", () => {
    const markup = week({ filters: ALL_ON });
    for (const tag of tags(markup, "li", "data-nature")) {
      const nature = attr(tag, "data-nature") as keyof typeof TONE;
      const id = attr(tag, "data-agenda-item") ?? attr(tag, "data-theme-card") ?? attr(tag, "data-also-active");
      const name = tag.includes("data-agenda-item") ? "data-agenda-item" : tag.includes("data-theme-card") ? "data-theme-card" : "data-also-active";
      const element = elementOf(markup, "li", name, id!);
      expect(element, id).toContain(TONE[nature]);
      for (const other of Object.values(TONE).filter((c) => c !== TONE[nature])) expect(element.split("data-transit-explanation")[0], id).not.toContain(other);
    }
    expect(attr(tags(markup, "li", "data-agenda-item").find((tag) => tag.includes(X_MOON.id))!, "data-nature")).toBe("tense");
    expect(attr(tags(markup, "li", "data-agenda-item").find((tag) => tag.includes(X_MARS.id))!, "data-nature")).toBe("conjunction");
    const event = elementOf(dayOf(markup, "2026-03-05"), "button", "data-marker", "entry");
    expect(event).toContain(SKY);
    expect(text(event)).toContain("Your event");
  });

  it("shows a legend of the three colours and the events with a help bubble", () => {
    const markup = week();
    const legend = elementOf(markup, "div", "data-calendar-legend", "");
    expect(tags(legend, "li", "data-legend-nature").map((tag) => attr(tag, "data-legend-nature"))).toEqual(["harmonious", "tense", "conjunction"]);
    expect(text(legend)).toContain("Supportive · Trine and sextile");
    expect(text(legend)).toContain("Challenging · Square and opposition");
    expect(text(legend)).toContain("Intensifying · Conjunction");
    expect(text(legend)).toContain("Your events");
    for (const colour of [GREEN, RED, GOLD, SKY]) expect(legend).toContain(colour);
    // The colours and the shared date each carry their help bubble.
    expect(legend).toMatch(/<ul class="[^"]*cursor-help/);
    expect(elementOf(legend, "span", "data-shared-legend", "")).toMatch(/^<span class="[^"]*cursor-help/);
  });
});

describe("filters (REQ-003)", () => {
  it("offers Long themes, Planets and Moon with this week's counts; the Moon is off on first use", () => {
    const markup = week();
    const chips = tags(markup, "button", "data-calendar-filter");
    expect(chips.map((tag) => [attr(tag, "data-calendar-filter"), attr(tag, "aria-pressed"), attr(tag, "data-count")])).toEqual([
      ["themes", "true", "2"],
      ["planets", "true", "5"],
      ["moon", "false", "2"],
    ]);
    const filters = text(elementOf(markup, "div", "data-calendar-filters", ""));
    expect(filters).toBe("Show Long themes 2 Jupiter to Pluto · weeks to months Planets 5 Sun to Mars · days Moon 2 hours");
    expect(elementOf(markup, "div", "data-calendar-filters", "")).toContain("cursor-help");
    // The counts do not depend on the filters.
    const off = tags(week({ filters: { themes: false, planets: false, moon: false } }), "button", "data-calendar-filter");
    expect(off.map((tag) => [attr(tag, "aria-pressed"), attr(tag, "data-count")])).toEqual([["false", "2"], ["false", "5"], ["false", "2"]]);
  });

  it("keeps the Moon out of the whole week by default and shows it when switched on", () => {
    const hidden = week();
    expect(text(hidden)).not.toMatch(/\bMoon (square|trine|sextile|opposite|conjunct)\b/);
    expect(hidden).not.toContain(X_MOON.id);
    const shown = week({ filters: ALL_ON });
    expect(text(itemOf(shown, X_MOON.id))).toContain("14:32 Moon square your Sun");
  });

  it("leaves a filtered body out of the themes, the days, Also in effect and the shared date", () => {
    const noPlanets = week({ filters: { themes: true, planets: false, moon: false } });
    const words = text(noPlanets);
    for (const body of ["Mars", "Sun", "Mercury", "Venus"]) expect(words).not.toMatch(new RegExp(`\\b${body} (square|trine|sextile|opposite|conjunct)\\b`));
    expect(noPlanets).not.toContain("data-calendar-also");
    expect(dayOf(noPlanets, "2026-03-05")).not.toContain("data-shared=");
    expect(text(dayOf(noPlanets, "2026-03-05"))).not.toContain("Shared date");
    // The Moon alone makes the date shared again once it is shown.
    expect(dayOf(week({ filters: { themes: true, planets: false, moon: true } }), "2026-03-05")).toContain("data-shared=");
    // Long themes off: no theme cards, and no peak in the days.
    const noThemes = week({ filters: { themes: false, planets: true, moon: false } });
    expect(noThemes).not.toContain("data-calendar-themes");
    expect(noThemes).not.toContain(X_URANUS.id);
    expect(dayOf(noThemes, "2026-03-04")).toContain("data-quiet-day");
  });

  it("keeps a filtered body out of an event's lists of exact transits and active periods", () => {
    const source = readFileSync(join(SRC, "components", "journal", "JournalView.tsx"), "utf-8");
    expect(source).toContain("occurrences: shownOnly(lookup.occurrences, filters)");
    expect(source).toContain("intervals: shownOnly(lookup.intervals, filters)");
    const lists = (filters: CalendarFilters) =>
      text(
        html(
          panel({
            coincidences: {
              date: "2026-03-05",
              occurrences: shownOnly([X_SUN, X_MOON, X_MERCURY], filters),
              intervals: shownOnly([URANUS, SATURN, SUN, MERCURY, MOON, VENUS], filters),
            },
          }),
        ),
      );
    expect(lists(DEFAULT_CALENDAR_FILTERS)).not.toContain("Moon square your Sun");
    expect(lists(DEFAULT_CALENDAR_FILTERS)).toContain("Sun trine your Moon");
    expect(lists(ALL_ON)).toContain("Moon square your Sun");
    const themesOnly = lists({ themes: true, planets: false, moon: false });
    expect(themesOnly).not.toContain("On the same day");
    expect(themesOnly).toContain("Saturn square your Sun");
    expect(themesOnly).not.toContain("Venus sextile your Mars");
  });
});

describe("the year (REQ-004)", () => {
  it("shows no per-day transit counters, only the owner's events on their dates", () => {
    const markup = year();
    expect(markup).not.toContain('data-marker="transit"');
    expect(markup).not.toMatch(/aria-label="[^"]*exact transits? on/);
    const events = tags(markup, "button", "data-marker");
    expect(events.map((tag) => [attr(tag, "data-marker"), attr(tag, "data-date")])).toEqual([
      ["event", "2026-03-05"],
      ["event", "2026-03-20"],
    ]);
    expect(attr(events[0], "aria-label")).toBe("1 event on March 5, 2026");
    expect(elementOf(markup, "button", "data-date", "2026-03-05")).toContain(SKY);
    expect(text(markup)).toContain("Day-to-day transits are in the week view.");
  });

  it("has one row per long theme in words and colour, over its active dates, with its exact days and edge signs", () => {
    const markup = year();
    const rows = tags(markup, "li", "data-year-theme");
    expect(rows.map((tag) => attr(tag, "data-year-theme"))).toEqual([JUPITER.id, URANUS.id, SATURN.id, NEPTUNE.id, PLUTO.id]);
    expect(rows.map((tag) => attr(tag, "data-nature"))).toEqual(["harmonious", "harmonious", "tense", "harmonious", "tense"]);
    const jupiter = yearRowOf(markup, JUPITER.id);
    expect(text(jupiter)).toContain("Jupiter trine your Moon");
    expect(text(jupiter)).toContain("began before this year");
    expect(jupiter).toContain("data-before-sign");
    expect(jupiter).not.toContain("data-after-sign");
    expect(jupiter).toContain(GREEN);
    // Only the exact pass inside the year is marked (Dec 10, 2025 is not).
    expect(tags(jupiter, "span", "data-exact-date").map((tag) => attr(tag, "data-exact-date"))).toEqual(["2026-01-15"]);
    const pluto = yearRowOf(markup, PLUTO.id);
    expect(text(pluto)).toContain("Pluto opposite your Ascendant");
    expect(text(pluto)).toContain("continues after this year");
    expect(pluto).toContain("data-after-sign");
    expect(pluto).not.toContain("data-before-sign");
    expect(pluto).toContain(RED);
    const saturn = yearRowOf(markup, SATURN.id);
    expect([attr(saturn, "data-from"), attr(saturn, "data-to")]).toEqual(["2026-03-03", "2026-05-20"]);
    expect(saturn).toMatch(/data-bar=""[^>]*style="left:16\.71\d*%;width:21\.64\d*%"|style="left:16\.71\d*%;width:21\.64\d*%"[^>]*data-bar=""/);
    expect(tags(saturn, "span", "data-exact-date").map((tag) => attr(tag, "data-exact-date"))).toEqual(["2026-04-10"]);
    expect(saturn).not.toContain("data-before-sign");
    expect(saturn).not.toContain("data-after-sign");
  });

  it("shows the long themes whatever the week filters, and the shared dates by the filters", () => {
    const off = year({ filters: { themes: false, planets: false, moon: false } });
    expect(tags(off, "li", "data-year-theme")).toHaveLength(5);
    const shared = (markup: string) => tags(markup, "button", "data-marker").filter((tag) => tag.includes("data-shared")).map((tag) => attr(tag, "data-date"));
    expect(shared(year())).toEqual(["2026-03-05"]);
    expect(shared(off)).toEqual([]);
  });

  it("opens the first week of a month from its heading", () => {
    const markup = year();
    const months = tags(markup, "button", "data-open-month");
    expect(months.map((tag) => attr(tag, "data-open-month"))).toEqual(
      ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m) => `2026-${m}-01`),
    );
    expect(attr(months[2], "aria-label")).toBe("Open the first week of March");
    const view = readFileSync(join(SRC, "components", "journal", "JournalView.tsx"), "utf-8");
    expect(view).toContain('onOpenWeek={(date) => showView("week", date)}');
  });

  it("says when the year has no long themes", () => {
    expect(text(year({ transits: { visible: true, status: "ready", occurrences: [], intervals: [MARS, SUN], timeKnown: true, angles: null } }))).toContain("No long themes this year.");
  });
});

describe("what a transit means (REQ-005)", () => {
  const explain = (transit: Parameters<typeof explanationText>[1], range = weekRange("2026-03-05")) =>
    html(<TransitExplanation id="panel" transit={transit} range={range} onClose={() => {}} />);

  it("explains a long theme: words, character, dates, exact moments, what it is, what to watch, length, backdrop", () => {
    const markup = explain(explainInterval(SATURN));
    expect(markup).toContain('data-nature="tense"');
    expect(markup).toMatch(/<button[^>]*aria-label="Close"/);
    const parts = tags(markup, "div", "data-explain-part").map((tag) => attr(tag, "data-explain-part"));
    expect(parts).toEqual(["when", "what", "watch", "duration"]);
    expect(text(markup)).toBe(
      [
        "What this means Saturn square your Sun ♄ □ ☉ Challenging",
        "When Active March 3 – May 20, 2026 Exact: April 10, 2026, 14:00",
        "What it is Saturn brings structure, responsibility, limits and slow, steady maturing.",
        "Your Sun stands for identity, vitality, confidence and sense of purpose.",
        "A square (90°) is friction between two needs: uncomfortable, but it pushes you to act and adjust.",
        "What to pay attention to Notice where you feel blocked: which limits are real, and which are fear?",
        "Take one step at a time: a heavy load is easier in smaller parts.",
        "Rest is part of the work: watch for tiredness and harsh self-criticism.",
        "Notice where it shows up: identity, vitality, confidence and sense of purpose.",
        "How long About 3 months: a background theme. 1 exact pass",
        "A transit is a backdrop for reflection, not a cause and not a prediction: it names a theme, and what you do with it is up to you.",
      ].join(" "),
    );
  });

  it("explains a fast transit with its typical length and a retrograde note", () => {
    const markup = explain(explainInterval(MERCURY));
    expect(text(markup)).toContain("Mercury conjunct your Midheaven");
    expect(text(markup)).toContain("Intensifying");
    expect(text(markup)).toContain("Exact: March 5, 2026, 21:05 ℞");
    expect(text(elementOf(markup, "p", "data-explain-retrograde", ""))).toBe(
      "Mercury is retrograde (℞): it seems to move backwards, so the theme comes back for a second look.",
    );
    expect(text(elementOf(markup, "div", "data-explain-part", "duration"))).toBe("How long One to three days; longer when Mercury slows down.");
    const moon = explain(explainOccurrence(X_MOON, null));
    expect(text(moon)).toContain("A few hours: a passing mood.");
    expect(moon).not.toContain("data-explain-active");
    expect(moon).not.toContain("data-explain-retrograde");
  });

  it("names an open boundary and the months of a long theme by the passes it has", () => {
    const loop = interval("Pluto", "square", "Moon", null, ["2027-08-01", "00:00"], [
      occ("p1", "2026-02-01", "01:00", "Pluto", "square", "Moon"),
      occ("p2", "2026-06-01", "02:00", "Pluto", "square", "Moon", true),
      occ("p3", "2026-11-01", "03:00", "Pluto", "square", "Moon"),
    ]);
    const words = text(explain(explainInterval(loop), yearRange(2026)));
    expect(words).toContain("Exact: February 1, 2026, 01:00; June 1, 2026, 02:00 ℞; November 1, 2026, 03:00");
    expect(words).toContain("How long 3 exact passes");
    expect(words).not.toContain("About");
    const noExact = text(explain(explainInterval(interval("Jupiter", "sextile", "Sun", ["2026-03-01", "00:00"], ["2026-04-10", "00:00"]))));
    expect(noExact).toContain("This time the planet comes close but does not reach the exact angle.");
    expect(noExact).toContain("How long About 6 weeks: a background theme.");
  });

  for (const lang of ["en", "ru"] as const) {
    it(`has every text for the 10 bodies, 12 natal points and 5 aspects in ${lang.toUpperCase()}`, async () => {
      await initI18n(lang);
      const t = i18next.t.bind(i18next) as TFunction;
      const range = weekRange("2026-03-05");
      const seen = new Set<string>();
      for (const body of JOURNAL_BODIES) {
        for (const target of CALENDAR_TARGETS) {
          for (const aspect of CALENDAR_ASPECTS) {
            const exact = occ(`${body}-${aspect}-${target}`, "2026-03-05", "12:00", body, aspect, target, true);
            const transit = explainInterval(interval(body, aspect, target, ["2026-01-01", "00:00"], ["2026-04-01", "00:00"], [exact]));
            const parts = explanationText(t, transit, range, lang);
            const all = [parts.title, parts.natureLabel, parts.active ?? "", parts.exact, parts.retrograde ?? "", parts.brings, parts.stands, parts.how, ...parts.watch, parts.areaLine, ...parts.duration, parts.backdrop];
            expect(parts.watch).toHaveLength(3);
            expect(parts.duration.length).toBeGreaterThan(0);
            for (const line of all) {
              expect(line.trim(), `${body} ${aspect} ${target}`).not.toBe("");
              expect(line).not.toMatch(RAW_CALENDAR_KEY);
              expect(line).not.toMatch(/\{\{|\}\}/);
            }
            if (lang === "en") expect(all.join(" ")).not.toMatch(CAUSAL);
            seen.add(parts.title);
          }
        }
      }
      expect([JOURNAL_BODIES.length, CALENDAR_TARGETS.length, CALENDAR_ASPECTS.length]).toEqual([10, 12, 5]);
      expect(seen.size).toBe(10 * 12 * 5);
    });
  }

  it("writes grammatical Russian titles for every natal point", async () => {
    await initI18n("ru");
    expect(text(explain(explainInterval(interval("Moon", "conjunction", "Moon", ["2026-03-05", "10:00"], ["2026-03-05", "14:00"]))))).toContain(
      "Луна в соединении с вашей Луной",
    );
    const saturn = text(explain(explainInterval(SATURN)));
    expect(saturn).toContain("Сатурн в квадрате к вашему Солнцу");
    expect(saturn).toContain("Напряжённый");
    expect(saturn).toContain("Ваше Солнце отвечает за самоощущение");
    expect(saturn).toContain("Примерно 3 месяца: фоновая тема. 1 точное прохождение");
    expect(saturn).toContain("Транзит — это фон для размышления, а не причина и не предсказание");
    expect(text(explain(explainInterval(interval("Mars", "opposition", "ASC", ["2026-03-01", "00:00"], ["2026-03-06", "00:00"]))))).toContain(
      "Марс в оппозиции к вашему Асценденту",
    );
    expect(text(explain(explainInterval(URANUS)))).toContain("Уран в тригоне к вашей Венере");
    expect(text(explain(explainInterval(interval("Venus", "conjunction", "MC", ["2026-03-01", "00:00"], ["2026-03-06", "00:00"]))))).toContain(
      "Венера в соединении с вашей Серединой неба",
    );
    const russianWeek = text(week({ filters: ALL_ON }));
    expect(russianWeek).toContain("Темы недели");
    expect(russianWeek).toContain("Луна в квадрате к вашему Солнцу");
    expect(russianWeek).toContain("Тихий день");
    expect(russianWeek).toContain("Также действуют на этой неделе");
  });

  it("leaks no raw key, names no AI service and makes no causal claim in either language", async () => {
    for (const lang of ["en", "ru"] as const) {
      await initI18n(lang);
      const selections: TransitSelection[] = [
        { place: "week:theme", id: SATURN.id },
        { place: "week:day", id: X_MERCURY.id },
        { place: "week:also", id: SUN_OUT.id },
      ];
      const markups = [
        ...selections.map((selection) => week({ filters: ALL_ON, selection })),
        year({ selection: { place: "year:theme", id: PLUTO.id } }),
        html(panel({ transitSelection: { place: "entry:active", id: SATURN.id }, coincidences: { date: "2026-03-05", occurrences: [X_SUN, X_MERCURY], intervals: [SATURN, SUN, MERCURY] } })),
      ];
      for (const markup of markups) {
        expect(markup).toContain("data-transit-explanation");
        expect(markup).not.toMatch(RAW_CALENDAR_KEY);
        expect(markup).not.toMatch(RAW_JOURNAL_KEY);
        expect(markup).not.toMatch(RAW_KEY);
        expect(markup).not.toMatch(AI_SETTINGS);
        if (lang === "en") expect(text(markup)).not.toMatch(CAUSAL);
      }
    }
  });

  it("calls no AI service to explain a transit", () => {
    for (const file of ["TransitExplanation.tsx", "calendarText.ts", "CalendarWeek.tsx", "CalendarYear.tsx", "CoincidenceBlock.tsx"]) {
      const source = readFileSync(join(SRC, "components", "journal", file), "utf-8");
      expect(source, file).not.toMatch(/@\/api\/|httpsCallable|fetch\(/);
    }
  });
});

describe("opening and closing an explanation (REQ-005 AC1)", () => {
  function opener(markup: string, place: Parameters<typeof explanationId>[0], id: string) {
    const panelId = explanationId(place, id);
    const button = markup.match(new RegExp(`<button[^>]*aria-controls="${panelId}"[^>]*>`))?.[0] ?? "";
    return { panelId, button };
  }

  it("opens a theme card's explanation right under it and keeps every other item closed", () => {
    const markup = week({ selection: { place: "week:theme", id: SATURN.id } });
    expect(count(markup, "data-transit-explanation")).toBe(1);
    const { panelId, button } = opener(markup, "week:theme", SATURN.id);
    expect(attr(button, "aria-expanded")).toBe("true");
    expect(attr(button, "aria-label")).toBe("What does “Saturn square your Sun” mean?");
    expect(themeCardOf(markup, SATURN.id)).toContain(`id="${panelId}"`);
    // The open card spans both columns on wider screens.
    expect(themeCardOf(markup, SATURN.id)).toMatch(/^<li[^>]*md:col-span-2/);
    for (const other of tags(markup, "button", "aria-expanded").filter((tag) => tag !== button)) expect(attr(other, "aria-expanded")).toBe("false");
  });

  it("opens a day item, an Also in effect item, a year row and an event's list item in place", () => {
    const day = week({ selection: { place: "week:day", id: X_SUN.id } });
    expect(itemOf(day, X_SUN.id)).toContain(`id="${explanationId("week:day", X_SUN.id)}"`);
    expect(count(day, "data-transit-explanation")).toBe(1);
    const also = week({ selection: { place: "week:also", id: SUN_OUT.id } });
    expect(elementOf(also, "li", "data-also-active", SUN_OUT.id)).toContain("data-transit-explanation");
    const row = year({ selection: { place: "year:theme", id: JUPITER.id } });
    expect(yearRowOf(row, JUPITER.id)).toContain("data-transit-explanation");
    expect(text(elementOf(yearRowOf(row, JUPITER.id), "section", "data-transit-explanation", ""))).toContain(
      "Exact: December 10, 2025, 03:00; January 15, 2026, 20:00 ℞",
    );
    const entry = html(
      panel({
        transitSelection: { place: "entry:exact", id: X_SUN.id },
        coincidences: { date: "2026-03-05", occurrences: [X_SUN, X_MERCURY], intervals: [SATURN, SUN, MERCURY] },
      }),
    );
    expect(count(entry, "data-transit-explanation")).toBe(1);
    expect(elementOf(entry, "li", "data-coincidence-item", X_SUN.id)).toContain("data-transit-explanation");
  });

  it("opens only in the place it was selected from", () => {
    // The Uranus pass is both a day item and a theme card; selecting the card does not open the day item.
    const markup = week({ selection: { place: "week:theme", id: URANUS.id } });
    expect(count(markup, "data-transit-explanation")).toBe(1);
    expect(itemOf(markup, X_URANUS.id)).not.toContain("data-transit-explanation");
    expect(week({ selection: { place: "year:theme", id: SATURN.id } })).not.toContain("data-transit-explanation");
  });

  it("toggles one shared selection in the view and closes on Escape or the close button", () => {
    const view = readFileSync(join(SRC, "components", "journal", "JournalView.tsx"), "utf-8");
    expect(view).toContain("setTransitSelection((current) => (next ? toggleSelection(current, next) : null))");
    const panelSource = readFileSync(join(SRC, "components", "journal", "TransitExplanation.tsx"), "utf-8");
    expect(panelSource).toContain('if (event.key !== "Escape") return;');
    expect(panelSource).toContain("document.querySelector<HTMLElement>(`[aria-controls=\"${id}\"]`)?.focus({ preventScroll: true });");
  });
});

describe("a help bubble on every part of the calendar (REQ-005 AC7)", () => {
  it("wraps the filters, legend, themes, days, Also in effect, year themes, shared date, scale, switch and explanation", () => {
    const sources = ["CalendarWeek.tsx", "CalendarYear.tsx", "CalendarParts.tsx", "JournalTimeline.tsx", "TransitExplanation.tsx"]
      .map((file) => readFileSync(join(SRC, "components", "journal", file), "utf-8"))
      .join("\n");
    for (const key of ["filters", "colors", "themes", "days", "alsoActive", "yearThemes", "sharedDate", "zoom", "layer", "explanation"]) {
      expect(sources, key).toMatch(new RegExp(`helpKey="journal\\.${key}"`));
    }
    // Each rendered section carries its help (a bubble renders only when its text exists).
    const markup = week({ selection: { place: "week:theme", id: SATURN.id } });
    for (const section of ["data-calendar-themes", "data-calendar-days", "data-calendar-also"]) expect(sectionOf(markup, section), section).toContain("cursor-help");
    expect(elementOf(markup, "section", "data-transit-explanation", "")).toContain("cursor-help");
    expect(elementOf(year(), "section", "data-year-themes", "")).toContain("cursor-help");
  });
});

describe("the entry's lists of the same day (REQ-004 AC8, REQ-005 AC1)", () => {
  it("lists the shown exact transits and active periods in words and colour, each opening its explanation", () => {
    const markup = html(
      <CoincidenceBlock
        date="2026-03-05"
        occurrences={[X_SUN, X_MERCURY]}
        intervals={[URANUS, SATURN, SUN, MERCURY]}
        selection={null}
        onSelectTransit={() => {}}
      />,
    );
    const exact = elementOf(markup, "section", "data-coincidence-exact", "");
    expect(text(exact)).toContain("On the same day 2 exact transits fell on this date:");
    expect(tags(exact, "li", "data-coincidence-item").map((tag) => attr(tag, "data-coincidence-item"))).toEqual([X_SUN.id, X_MERCURY.id]);
    expect(text(exact)).toContain("Sun trine your Moon");
    expect(exact).toContain(SKY);
    const periods = elementOf(markup, "section", "data-coincidence-periods", "");
    expect(tags(periods, "li", "data-coincidence-period").map((tag) => attr(tag, "data-coincidence-period"))).toEqual([URANUS.id, SATURN.id, SUN.id, MERCURY.id]);
    expect(text(periods)).toContain("Saturn square your Sun");
    expect(text(periods)).toContain("Mar 3 – May 20, 2026");
    expect(elementOf(periods, "li", "data-coincidence-item", SATURN.id)).toContain(RED);
    for (const button of tags(markup, "button", "aria-controls")) expect(attr(button, "aria-expanded")).toBe("false");
    expect(text(markup)).toContain("A shared date is not a cause and not a prediction.");
  });

  it("renders nothing when the filters leave nothing on the date", () => {
    expect(html(<CoincidenceBlock date="2026-03-05" occurrences={[]} intervals={[]} selection={null} onSelectTransit={() => {}} />)).toBe("");
  });

  it("still opens the entry with its reflection question from an event", () => {
    const markup = week();
    const event = elementOf(dayOf(markup, "2026-03-05"), "button", "data-marker", "entry");
    expect(event).toBeTruthy();
    const source = readFileSync(join(SRC, "components", "journal", "CalendarWeek.tsx"), "utf-8");
    expect(source).toMatch(/onClick=\{\(\) => onSelectEntry\(entry\.id\)\}/);
    expect(text(html(panel()))).toContain("First day at the new job");
    expect(ENTRIES[0].date).toBe("2026-03-05");
  });
});
