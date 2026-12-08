import { useTranslation } from "react-i18next";
import { toAppLanguage } from "@/lib/language";
import type { TransitOccurrence } from "@/types/journal";
import { aspectGlyph, journalPointGlyph, occurrenceLabel } from "./journalUi";

/**
 * The exact transits that share the selected entry's date (REQ-002 AC12). They are framed as a prompt for reflection:
 * the text never says that a transit caused or predicted the event.
 */
export function CoincidenceBlock({ occurrences }: { occurrences: TransitOccurrence[] }) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  if (occurrences.length === 0) return null;

  return (
    <section className="space-y-2.5 rounded-xl border border-[#e8c969]/35 bg-[#e8c969]/[0.06] p-4" data-coincidence="">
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
  );
}
