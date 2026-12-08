import type { TFunction } from "i18next";
import { ANGLE_LABELS, ASPECT_GLYPHS, PLANET_GLYPHS } from "@astroweb/chart-core";
import { pointLabel } from "@/components/chart/utils/labels";
import { dateLocale, type AppLanguage } from "@/lib/language";
import type { JournalTargetId, TransitOccurrence } from "@/types/journal";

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
