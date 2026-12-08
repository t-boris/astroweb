import type { TFunction } from "i18next";
import { pointLabel } from "@/components/chart/utils/labels";
import { dateLocale, type AppLanguage } from "@/lib/language";
import { aspectNature, passCount, themeLength, type AspectNature, type SelectionPlace } from "@/lib/calendarModel";
import {
  CALENDAR_WATCH_POINTS,
  calendarAspectHowKey,
  calendarBodyKey,
  calendarDurationKey,
  calendarNatureKey,
  calendarTargetKey,
  calendarTitleKey,
  calendarWatchKey,
  isCalendarFastBody,
} from "@/lib/helpKeys";
import { formatJournalDate, type DateRange } from "@/lib/journalTimeline";
import type { JournalAspect, JournalBodyId, JournalTargetId, TransitInterval, TransitOccurrence } from "@/types/journal";
import { intervalPeriod } from "./journalUi";

/**
 * Texts and colours of the transit calendar (DEC-025, DEC-026): a transit in words of the interface language, the
 * character of its aspect, and the "What this means" explanation composed from static parts. No AI is involved.
 */

/** What names a transit: the transiting body, the aspect and the natal point. */
export interface TransitKey {
  body: JournalBodyId;
  aspect: JournalAspect;
  target: JournalTargetId;
}

/** Upper-cases the first letter of a sentence composed from parts ("your Moon stands for…" -> "Your Moon stands for…"). */
export function sentence(text: string, language: AppLanguage): string {
  return text.charAt(0).toLocaleUpperCase(dateLocale(language)) + text.slice(1);
}

/** "Mars opposite your Ascendant" / «Марс в оппозиции к вашему Асценденту». */
export function transitTitle(t: TFunction, transit: TransitKey, language: AppLanguage): string {
  return sentence(
    t(calendarTitleKey(transit.aspect), {
      body: pointLabel(t, transit.body),
      target: t(calendarTargetKey(transit.target, "your")),
      targetDat: t(calendarTargetKey(transit.target, "dat")),
      targetIns: t(calendarTargetKey(transit.target, "ins")),
    }),
    language,
  );
}

export function natureLabel(t: TFunction, nature: AspectNature): string {
  return t(calendarNatureKey(nature, "label"));
}

/** One line of meaning for a theme card: what the body brings and what the point stands for, in a few words. */
export function themeLine(t: TFunction, transit: TransitKey): string {
  return t("calendar.theme.line", { brings: t(calendarBodyKey(transit.body, "short")), area: t(calendarTargetKey(transit.target, "short")) });
}

/** The transit an explanation is about. */
export interface ExplainedTransit extends TransitKey {
  /** Its active interval, when known. */
  interval: TransitInterval | null;
  /** The exact moments to name: every pass of the interval, or the one selected pass when no interval is known. */
  exacts: TransitOccurrence[];
}

export function explainInterval(interval: TransitInterval): ExplainedTransit {
  return { body: interval.body, aspect: interval.aspect, target: interval.target, interval, exacts: interval.exacts };
}

export function explainOccurrence(occurrence: TransitOccurrence, interval: TransitInterval | null): ExplainedTransit {
  if (interval) return explainInterval(interval);
  return { body: occurrence.body, aspect: occurrence.aspect, target: occurrence.target, interval: null, exacts: [occurrence] };
}

/** The parts of a "What this means" panel, in the order they are shown. */
export interface ExplanationText {
  title: string;
  nature: AspectNature;
  natureLabel: string;
  /** When: the active period (null without a known interval), the exact moments or that there is none, retrograde. */
  active: string | null;
  exact: string;
  retrograde: string | null;
  /** What it is: the body, the natal point, the aspect. */
  brings: string;
  stands: string;
  how: string;
  /** What to pay attention to: three points for the body and character, and where in life it shows. */
  watch: string[];
  areaLine: string;
  /** How long: a typical length (Moon to Mars), or the months or weeks and exact passes of a long theme. */
  duration: string[];
  /** A backdrop for reflection, not a cause and not a prediction. */
  backdrop: string;
}

function durationLines(t: TFunction, transit: ExplainedTransit): string[] {
  if (isCalendarFastBody(transit.body)) return [t(calendarDurationKey(transit.body))];
  if (!transit.interval) return [];
  const lines: string[] = [];
  const length = themeLength(transit.interval);
  if (length) {
    lines.push(
      length.unit === "months"
        ? t("calendar.duration.months", { count: length.count })
        : t("calendar.duration.weeks", { count: length.count }),
    );
  }
  const passes = passCount(transit.interval);
  if (passes > 0) lines.push(t("calendar.duration.passes", { count: passes }));
  return lines;
}

/** The texts of the explanation; `range` is what the item was seen in (it names an open boundary by known dates). */
export function explanationText(t: TFunction, transit: ExplainedTransit, range: DateRange, language: AppLanguage): ExplanationText {
  /** The body as the subject of a sentence: "The Moon brings …", "Mars is retrograde …". */
  const subject = t(calendarBodyKey(transit.body, "subject"));
  const nature = aspectNature(transit.aspect);
  const area = t(calendarTargetKey(transit.target, "area"));
  const moments = transit.exacts.map(
    (o) => `${t("calendar.explain.exactAt", { date: formatJournalDate(o.date, language), time: o.time })}${o.retrograde ? " ℞" : ""}`,
  );
  return {
    title: transitTitle(t, transit, language),
    nature,
    natureLabel: natureLabel(t, nature),
    active: transit.interval
      ? t("calendar.explain.active", { period: intervalPeriod(t, transit.interval, range, language, "long") })
      : null,
    exact: moments.length > 0 ? t("calendar.explain.exact", { when: moments.join("; ") }) : t("calendar.explain.noExact"),
    retrograde: transit.exacts.some((o) => o.retrograde) ? sentence(t("calendar.explain.retrograde", { body: subject }), language) : null,
    brings: sentence(t("calendar.explain.body", { body: subject, brings: t(calendarBodyKey(transit.body, "brings")) }), language),
    stands: sentence(t("calendar.explain.target", { target: t(calendarTargetKey(transit.target, "your")), area }), language),
    how: t(calendarAspectHowKey(transit.aspect)),
    watch: CALENDAR_WATCH_POINTS.map((point) => t(calendarWatchKey(transit.body, nature, point))),
    areaLine: t("calendar.explain.areaLine", { area }),
    duration: durationLines(t, transit),
    backdrop: t("calendar.explain.backdrop"),
  };
}

/** The id of the explanation panel opened from a place; the opener points at it with aria-controls. */
export function explanationId(place: SelectionPlace, id: string): string {
  return `transit-explain-${place.replace(":", "-")}-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/** Tailwind classes of one colour of the calendar. */
export interface CalendarTone {
  /** Solid fill: a stripe, a dot, a bar. */
  solid: string;
  border: string;
  /** A faint background tint. */
  soft: string;
  text: string;
}

/** DEC-025: green supportive, red challenging, gold intensifying. */
export const NATURE_TONES: Readonly<Record<AspectNature, CalendarTone>> = {
  harmonious: { solid: "bg-[#34d399]", border: "border-[#34d399]/40", soft: "bg-[#34d399]/[0.07]", text: "text-[#6ee7b7]" },
  tense: { solid: "bg-[#fb7185]", border: "border-[#fb7185]/40", soft: "bg-[#fb7185]/[0.07]", text: "text-[#fda4af]" },
  conjunction: { solid: "bg-[#e8c969]", border: "border-[#e8c969]/40", soft: "bg-[#e8c969]/[0.07]", text: "text-[#f2dd9a]" },
};

/** The owner's events: sky blue, none of the three characters. */
export const EVENT_TONE: CalendarTone = { solid: "bg-[#7dd3fc]", border: "border-[#7dd3fc]/45", soft: "bg-[#7dd3fc]/[0.08]", text: "text-[#bae6fd]" };
