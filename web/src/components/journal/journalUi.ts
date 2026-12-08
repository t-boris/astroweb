import type { TFunction } from "i18next";
import { ANGLE_LABELS, ASPECT_GLYPHS, PLANET_GLYPHS } from "@astroweb/chart-core";
import { pointLabel } from "@/components/chart/utils/labels";
import { dateLocale, type AppLanguage } from "@/lib/language";
import {
  formatDateList,
  formatDateSpan,
  formatJournalDate,
  formatShortDate,
  intervalBounds,
  isSlowBody,
  type DateRange,
} from "@/lib/journalTimeline";
import type { JournalBodyId, JournalSlowBodyId, JournalTargetId, TransitInterval, TransitOccurrence } from "@/types/journal";

/** Shared look of the journal's text fields (the app has no textarea primitive). */
export const TEXTAREA_CLASS =
  "w-full min-h-24 resize-y rounded-md border border-input bg-background/40 px-3 py-2 text-base leading-relaxed text-foreground shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60 md:text-sm";

/** Native date fields follow the dark theme (calendar popup included). */
export const DATE_INPUT_CLASS = "w-full [color-scheme:dark] sm:w-48";

/** Glyph of a transiting body or a natal target; ASC and MC are written as letters. */
export function journalPointGlyph(id: JournalTargetId): string {
  return PLANET_GLYPHS[id] ?? ANGLE_LABELS[id] ?? id;
}

export function aspectGlyph(aspect: string): string {
  return ASPECT_GLYPHS[aspect] ?? aspect;
}

/** "Moon square natal Sun, 14:32" in the interface language; a retrograde body is marked with ℞. */
export function occurrenceLabel(t: TFunction, occurrence: TransitOccurrence, language: AppLanguage): string {
  const aspect = t(`chart.aspects.${occurrence.aspect}`).toLocaleLowerCase(dateLocale(language));
  return t(occurrence.retrograde ? "journal.occurrence.labelRetrograde" : "journal.occurrence.label", {
    body: pointLabel(t, occurrence.body),
    aspect,
    target: pointLabel(t, occurrence.target),
    time: occurrence.time,
  });
}

/** "Saturn square natal Sun" in the interface language. */
export function intervalName(t: TFunction, interval: Pick<TransitInterval, "body" | "aspect" | "target">, language: AppLanguage): string {
  return t("journal.interval.name", {
    body: pointLabel(t, interval.body),
    aspect: t(`chart.aspects.${interval.aspect}`).toLocaleLowerCase(dateLocale(language)),
    target: pointLabel(t, interval.target),
  });
}

/**
 * When an interval is active, seen from `range`: "Mar 3 – May 20, 2026", or with a boundary beyond the server's
 * search "before Jan 1, 2026 – May 20, 2026". `month` "long" writes the full month names.
 */
export function intervalPeriod(
  t: TFunction,
  interval: TransitInterval,
  range: DateRange,
  language: AppLanguage,
  month: "short" | "long",
): string {
  const bounds = intervalBounds(interval, range);
  if (!bounds.openStart && !bounds.openEnd) return formatDateSpan(bounds.from, bounds.to, language, month);
  const date = (iso: string) => (month === "long" ? formatJournalDate(iso, language) : formatShortDate(iso, language));
  return t("journal.interval.span", {
    from: bounds.openStart ? t("journal.interval.before", { date: date(bounds.from) }) : date(bounds.from),
    to: bounds.openEnd ? t("journal.interval.after", { date: date(bounds.to) }) : date(bounds.to),
  });
}

/** The dates on which an interval is exact, once each, in order. */
export function exactDates(interval: TransitInterval): string[] {
  return [...new Set(interval.exacts.map((o) => o.date))];
}

/** Full label of a bar: "Saturn square natal Sun, active Mar 3 – May 20, 2026, exact Apr 10, 2026". */
export function intervalLabel(t: TFunction, interval: TransitInterval, range: DateRange, language: AppLanguage): string {
  const dates = exactDates(interval);
  return t("journal.interval.label", {
    name: intervalName(t, interval, language),
    period: intervalPeriod(t, interval, range, language, "short"),
    exacts: dates.length > 0 ? t("journal.interval.exacts", { dates: formatDateList(dates, language) }) : t("journal.interval.noExact"),
  });
}

/** Colours of a body's bars: one per slow body (DEC-024), the transit blue for the faster ones. */
export interface BodyTone {
  /** Solid fill of a thin year bar. */
  bar: string;
  /** A glyph in the legend. */
  text: string;
  /** Border, tint and text of a week bar. */
  soft: string;
}

const SLOW_BODY_TONES: Record<JournalSlowBodyId, BodyTone> = {
  Jupiter: { bar: "bg-[#f4a261]", text: "text-[#f4a261]", soft: "border-[#f4a261]/55 bg-[#f4a261]/15 text-[#ffd9b8]" },
  Saturn: { bar: "bg-[#aeb9c9]", text: "text-[#aeb9c9]", soft: "border-[#aeb9c9]/55 bg-[#aeb9c9]/15 text-[#e3e9f2]" },
  Uranus: { bar: "bg-[#5fd4d8]", text: "text-[#5fd4d8]", soft: "border-[#5fd4d8]/55 bg-[#5fd4d8]/15 text-[#c4f3f5]" },
  Neptune: { bar: "bg-[#9a9cff]", text: "text-[#9a9cff]", soft: "border-[#9a9cff]/55 bg-[#9a9cff]/15 text-[#dcdcff]" },
  Pluto: { bar: "bg-[#d38be8]", text: "text-[#d38be8]", soft: "border-[#d38be8]/55 bg-[#d38be8]/15 text-[#f1d6f8]" },
};
const FAST_BODY_TONE: BodyTone = {
  bar: "bg-[#8fb6ff]",
  text: "text-[#8fb6ff]",
  soft: "border-[#8fb6ff]/40 bg-[#8fb6ff]/10 text-[#c5d8ff]",
};

export function bodyTone(body: JournalBodyId): BodyTone {
  return isSlowBody(body) ? SLOW_BODY_TONES[body] : FAST_BODY_TONE;
}

/** Where an exact moment falls inside its day, 0..1, from its "HH:mm" in the journal's zone (never converted). */
export function dayFraction(time: string): number {
  const [h, m] = time.split(":").map(Number);
  const minutes = (Number.isFinite(h) ? h : 12) * 60 + (Number.isFinite(m) ? m : 0);
  return Math.min(0.92, Math.max(0.08, minutes / 1440));
}
