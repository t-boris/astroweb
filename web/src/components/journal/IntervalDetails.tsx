import { useId } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toAppLanguage } from "@/lib/language";
import { formatJournalDate, type DateRange } from "@/lib/journalTimeline";
import type { TransitInterval } from "@/types/journal";
import { aspectGlyph, bodyTone, intervalName, intervalPeriod, journalPointGlyph } from "./journalUi";

/**
 * The selected bar of the transit layer (DEC-024): its aspect, its full start and end dates, its orb and every date
 * on which it is exact, also outside the displayed range. Framed as a prompt for reflection, never as a cause.
 */
export function IntervalDetails({ interval, range, onClose }: { interval: TransitInterval; range: DateRange; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      data-interval-details={interval.id}
      className="space-y-3 rounded-xl border border-[#8fb6ff]/35 bg-[#8fb6ff]/[0.06] p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-[#8fb6ff]">{t("journal.interval.heading")}</p>
          <h4 id={headingId} className="flex flex-wrap items-baseline gap-x-2 font-serif text-lg leading-tight text-foreground">
            <span aria-hidden="true" className={cn("whitespace-nowrap [font-family:serif]", bodyTone(interval.body).text)}>
              {journalPointGlyph(interval.body)} {aspectGlyph(interval.aspect)} {journalPointGlyph(interval.target)}
            </span>
            <span className="break-words">{intervalName(t, interval, language)}</span>
          </h4>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("journal.interval.close")}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">{t("journal.interval.active")}</dt>
        <dd className="text-foreground/90" data-interval-period="">
          {intervalPeriod(t, interval, range, language, "long")}
        </dd>
        <dt className="text-muted-foreground">{t("journal.interval.orb")}</dt>
        <dd className="text-foreground/90">{t("journal.interval.orbValue", { orb: interval.orb })}</dd>
        <dt className="text-muted-foreground">{t("journal.interval.exactHeading")}</dt>
        <dd className="text-foreground/90">
          {interval.exacts.length === 0 ? (
            t("journal.interval.noExactLong")
          ) : (
            <ul className="space-y-0.5">
              {interval.exacts.map((o) => (
                <li key={o.id} data-interval-exact={o.date}>
                  {t(o.retrograde ? "journal.interval.exactAtRetrograde" : "journal.interval.exactAt", {
                    date: formatJournalDate(o.date, language),
                    time: o.time,
                  })}
                </li>
              ))}
            </ul>
          )}
        </dd>
      </dl>

      <p className="text-xs leading-relaxed text-muted-foreground">{t("journal.interval.prompt")}</p>
    </section>
  );
}
