import { ASPECT_GLYPHS, PLANET_GLYPHS, SIGN_ELEMENTS, ZODIAC_SIGNS } from "@astroweb/chart-core";
import { ASPECT_NATURES, BODY_TIERS, type AspectNature, type BodyTier } from "@/lib/calendarModel";
import { JOURNAL_ASPECTS, JOURNAL_BODIES, type JournalAspect, type JournalBodyId, type JournalTargetId } from "@/types/journal";

/**
 * Keys of the generic astrology help texts (`help.*` in the translation files).
 * Components never build these keys by hand: they call the builders below, so the
 * content test can enumerate every key a screen can ask for and prove it has an
 * EN and a RU text.
 */

/** Bodies that carry a text of their own (Sun ... Pluto). */
export const HELP_PLANETS: readonly string[] = Object.keys(PLANET_GLYPHS);
export const HELP_SIGNS: readonly string[] = ZODIAC_SIGNS;
export const HELP_ASPECTS: readonly string[] = Object.keys(ASPECT_GLYPHS);
export const HELP_HOUSES: readonly number[] = Array.from({ length: 12 }, (_, i) => i + 1);
export const HELP_HOUSE_SYSTEMS: readonly string[] = ["placidus", "koch", "whole-sign"];
export const HELP_ELEMENTS: readonly string[] = Array.from(new Set(Object.values(SIGN_ELEMENTS)));
/** Profile tabs; "premium" has no tab label (DEC-010), its text sits on the store heading. */
export const HELP_TABS: readonly string[] = [
  "chart", "planets", "aspects", "houses", "interpretation", "oracle", "transits", "places", "calendar", "compatibility", "astrologer", "premium",
];

/** "ASC" and "MC" appear as aspect endpoints next to the planets; they share the Rising and Midheaven texts. */
export function planetHelpKey(body: string): string {
  if (body === "ASC") return "terms.ascendant";
  if (body === "MC") return "terms.midheaven";
  return `planets.${body}`;
}

export function signHelpKey(sign: string): string {
  return `signs.${sign}`;
}

export function aspectHelpKey(type: string): string {
  return `aspects.${type}`;
}

export function houseHelpKey(house: number): string {
  return `houses.${house}`;
}

export function houseSystemHelpKey(system: string): string {
  return `houseSystems.${system === "whole-sign" ? "wholeSign" : system}`;
}

export function elementHelpKey(element: string): string {
  return `elements.${element}`;
}

export function tabHelpKey(tab: string): string {
  return `tabs.${tab}`;
}

/** Every key the builders can produce for the domains above. */
export function builderHelpKeys(): string[] {
  return [
    ...HELP_PLANETS.map(planetHelpKey),
    planetHelpKey("ASC"),
    planetHelpKey("MC"),
    ...HELP_SIGNS.map(signHelpKey),
    ...HELP_ASPECTS.map(aspectHelpKey),
    ...HELP_HOUSES.map(houseHelpKey),
    ...HELP_HOUSE_SYSTEMS.map(houseSystemHelpKey),
    ...HELP_ELEMENTS.map(elementHelpKey),
    ...HELP_TABS.map(tabHelpKey),
  ];
}

// ---- Calendar texts (`calendar.*`, DEC-026) ----
// The explanation of a transit is composed from parts per body, natal point, aspect and character. Components build
// these keys only through the builders below, so `calendarTextKeys()` lists every one of them for the content test.

/** Natal points a transit can touch: the ten bodies, the Ascendant and the Midheaven. */
export const CALENDAR_TARGETS: readonly JournalTargetId[] = [...JOURNAL_BODIES, "ASC", "MC"];
export const CALENDAR_ASPECTS = Object.keys(JOURNAL_ASPECTS) as JournalAspect[];
/** Grammatical forms of a natal point: with "your" (nominative, RU dative and instrumental), its area and a short line. */
export const CALENDAR_TARGET_FORMS = ["your", "dat", "ins", "area", "short"] as const;
export type CalendarTargetForm = (typeof CALENDAR_TARGET_FORMS)[number];
/** Forms of a transiting body: as the subject of a sentence ("The Moon"), what it brings, and a short line. */
export const CALENDAR_BODY_FORMS = ["subject", "brings", "short"] as const;
export type CalendarBodyForm = (typeof CALENDAR_BODY_FORMS)[number];
/** Three points to pay attention to, per body and character. */
export const CALENDAR_WATCH_POINTS = ["p1", "p2", "p3"] as const;
/** Bodies whose transits have a typical length of their own; Jupiter to Pluto are measured in months or weeks. */
export const CALENDAR_FAST_BODIES = ["Moon", "Sun", "Mercury", "Venus", "Mars"] as const satisfies readonly JournalBodyId[];
export type CalendarFastBody = (typeof CALENDAR_FAST_BODIES)[number];

export function calendarTitleKey(aspect: JournalAspect): string {
  return `calendar.title.${aspect}`;
}

export function calendarTargetKey(target: JournalTargetId, form: CalendarTargetForm): string {
  return `calendar.targets.${target}.${form}`;
}

export function calendarBodyKey(body: JournalBodyId, form: CalendarBodyForm): string {
  return `calendar.bodies.${body}.${form}`;
}

export function calendarAspectHowKey(aspect: JournalAspect): string {
  return `calendar.aspects.${aspect}.how`;
}

export function calendarWatchKey(body: JournalBodyId, nature: AspectNature, point: (typeof CALENDAR_WATCH_POINTS)[number]): string {
  return `calendar.watch.${body}.${nature}.${point}`;
}

export function calendarNatureKey(nature: AspectNature, form: "label" | "legend"): string {
  return `calendar.nature.${nature}.${form}`;
}

export function calendarFilterKey(tier: BodyTier, form: "label" | "hint"): string {
  return form === "label" ? `calendar.filters.${tier}` : `calendar.filters.${tier}Hint`;
}

export function calendarDurationKey(body: CalendarFastBody): string {
  return `calendar.duration.${body}`;
}

export function isCalendarFastBody(body: JournalBodyId): body is CalendarFastBody {
  return (CALENDAR_FAST_BODIES as readonly JournalBodyId[]).includes(body);
}

/** Every key the calendar builders can produce. */
export function calendarTextKeys(): string[] {
  return [
    ...CALENDAR_ASPECTS.map(calendarTitleKey),
    ...CALENDAR_TARGETS.flatMap((target) => CALENDAR_TARGET_FORMS.map((form) => calendarTargetKey(target, form))),
    ...JOURNAL_BODIES.flatMap((body) => CALENDAR_BODY_FORMS.map((form) => calendarBodyKey(body, form))),
    ...CALENDAR_ASPECTS.map(calendarAspectHowKey),
    ...JOURNAL_BODIES.flatMap((body) =>
      ASPECT_NATURES.flatMap((nature) => CALENDAR_WATCH_POINTS.map((point) => calendarWatchKey(body, nature, point))),
    ),
    ...ASPECT_NATURES.flatMap((nature) => [calendarNatureKey(nature, "label"), calendarNatureKey(nature, "legend")]),
    ...BODY_TIERS.flatMap((tier) => [calendarFilterKey(tier, "label"), calendarFilterKey(tier, "hint")]),
    ...CALENDAR_FAST_BODIES.map(calendarDurationKey),
  ];
}
