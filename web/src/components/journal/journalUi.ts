import type { TFunction } from "i18next";
import { ANGLE_LABELS, ASPECT_GLYPHS, PLANET_GLYPHS } from "@astroweb/chart-core";
import type { AppLanguage } from "@/lib/language";
import { formatDateSpan, formatJournalDate, formatShortDate, intervalBounds, type DateRange } from "@/lib/journalTimeline";
import type { JournalTargetId, TransitInterval } from "@/types/journal";

/** Shared look of the journal's text fields (the app has no textarea primitive). */
export const TEXTAREA_CLASS =
  "w-full min-h-24 resize-y rounded-md border border-input bg-background/40 px-3 py-2 text-base leading-relaxed text-foreground shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60 md:text-sm";

/** Native date fields follow the dark theme (calendar popup included). */
export const DATE_INPUT_CLASS = "w-full [color-scheme:dark] sm:w-48";

/** Keyboard focus of the calendar's own buttons. */
export const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

/** Glyph of a transiting body or a natal target; ASC and MC are written as letters. */
export function journalPointGlyph(id: JournalTargetId): string {
  return PLANET_GLYPHS[id] ?? ANGLE_LABELS[id] ?? id;
}

export function aspectGlyph(aspect: string): string {
  return ASPECT_GLYPHS[aspect] ?? aspect;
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
