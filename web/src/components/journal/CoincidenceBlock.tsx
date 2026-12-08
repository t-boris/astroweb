import { useTranslation } from "react-i18next";
import { toAppLanguage } from "@/lib/language";
import { cn } from "@/lib/utils";
import type { TransitInterval, TransitOccurrence } from "@/types/journal";
import { aspectGlyph, bodyTone, intervalName, intervalPeriod, journalPointGlyph, occurrenceLabel } from "./journalUi";

/** What the selected entry's date shares with the transit layer (DEC-025). */
export interface Coincidences {
  /** The entry's saved date. */
  date: string;
  /** Exact transits dated on it (REQ-002 AC12): these alone make it a shared date. */
  occurrences: TransitOccurrence[];
  /** Intervals active on it, listed separately with their start and end dates. */
  intervals: TransitInterval[];
}

/**
 * The exact transits on the selected entry's date and, in a separate list, the transit periods active on it. Both are
 * framed as prompts for reflection: the texts never say that a transit caused or predicted the event.
 */
export function CoincidenceBlock({ date, occurrences, intervals }: Coincidences) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  if (occurrences.length === 0 && intervals.length === 0) return null;
  const day = { start: date, end: date };

  return (
    <div className="space-y-3" data-coincidence="">
      {occurrences.length > 0 && (
        <section className="space-y-2.5 rounded-xl border border-[#e8c969]/35 bg-[#e8c969]/[0.06] p-4" data-coincidence-exact="">
          <h4 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.18em] text-[#f2dd9a]">
            <span aria-hidden="true">◆</span>
            {t("journal.coincidence.heading")}
          </h4>
          <p className="text-sm text-foreground/90">{t("journal.coincidence.intro", { count: occurrences.length })}</p>
          <ul className="space-y-1">
            {occurrences.map((o) => (
              <li key={o.id} className="flex items-baseline gap-2 text-sm text-foreground/90">
                <span aria-hidden="true" className="w-16 shrink-0 whitespace-nowrap text-[#c5d8ff] [font-family:serif]">
                  {journalPointGlyph(o.body)} {aspectGlyph(o.aspect)} {journalPointGlyph(o.target)}
                </span>
                <span>{occurrenceLabel(t, o, language)}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("journal.coincidence.prompt")}</p>
        </section>
      )}

      {intervals.length > 0 && (
        <section className="space-y-2.5 rounded-xl border border-[#8fb6ff]/30 bg-[#8fb6ff]/[0.05] p-4" data-coincidence-periods="">
          <h4 className="text-xs font-medium uppercase tracking-[0.18em] text-[#b9d0ff]">{t("journal.coincidence.periodsHeading")}</h4>
          <p className="text-sm text-foreground/90">{t("journal.coincidence.periodsIntro", { count: intervals.length })}</p>
          <ul className="space-y-1.5">
            {intervals.map((interval) => (
              <li key={interval.id} data-coincidence-period={interval.id} className="flex items-baseline gap-2 text-sm text-foreground/90">
                <span aria-hidden="true" className={cn("w-16 shrink-0 whitespace-nowrap [font-family:serif]", bodyTone(interval.body).text)}>
                  {journalPointGlyph(interval.body)} {aspectGlyph(interval.aspect)} {journalPointGlyph(interval.target)}
                </span>
                <span className="min-w-0">
                  {t("journal.coincidence.period", {
                    name: intervalName(t, interval, language),
                    period: intervalPeriod(t, interval, day, language, "short"),
                  })}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("journal.coincidence.periodsPrompt")}</p>
        </section>
      )}
    </div>
  );
}
