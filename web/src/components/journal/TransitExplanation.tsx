import { useId, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import { toAppLanguage } from "@/lib/language";
import type { DateRange } from "@/lib/journalTimeline";
import { NATURE_TONES, explanationText, type ExplainedTransit } from "./calendarText";
import { TransitGlyphs } from "./CalendarParts";
import { FOCUS_RING } from "./journalUi";

export interface TransitExplanationProps {
  /** The panel's id; the item that opened it points here with aria-controls and gets the focus back on close. */
  id: string;
  transit: ExplainedTransit;
  /** The range the item was seen in: an open boundary is named by the dates known around it. */
  range: DateRange;
  onClose: () => void;
}

/**
 * "What this means" (DEC-026): the transit in words and its character; when it is active, exact and retrograde; what
 * the body brings, what the natal point stands for and how the aspect works; three points to pay attention to and where
 * it shows; how long it lasts; and the reminder that it is a backdrop for reflection. Static texts only, no AI call.
 * It opens inline right under the item that was selected.
 */
export function TransitExplanation({ id, transit, range, onClose }: TransitExplanationProps) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const headingId = useId();
  const text = explanationText(t, transit, range, language);
  const tone = NATURE_TONES[text.nature];

  function close() {
    // Give the focus back to the item that opened the panel before the panel goes away.
    document.querySelector<HTMLElement>(`[aria-controls="${id}"]`)?.focus({ preventScroll: true });
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  }

  return (
    <section
      id={id}
      aria-labelledby={headingId}
      onKeyDown={onKeyDown}
      data-transit-explanation=""
      data-nature={text.nature}
      className={cn("mt-1.5 space-y-3 rounded-xl border bg-[#0b1020]/70 p-4 text-left", tone.border)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <HelpBubble helpKey="journal.explanation">
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-[#8fb6ff]">{t("calendar.explain.heading")}</p>
          </HelpBubble>
          <h5 id={headingId} className="font-serif text-lg leading-snug text-foreground">
            {text.title} <TransitGlyphs transit={transit} />
          </h5>
          <span
            className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium", tone.border, tone.soft, tone.text)}
            data-nature-badge={text.nature}
          >
            <span className={cn("size-2 rounded-full", tone.solid)} aria-hidden="true" />
            {text.natureLabel}
          </span>
        </div>
        <button
          type="button"
          onClick={close}
          aria-label={t("calendar.explain.close")}
          title={t("calendar.explain.close")}
          className={cn(
            "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground",
            FOCUS_RING,
          )}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <Part title={t("calendar.explain.when")} name="when">
        {text.active && <p data-explain-active="">{text.active}</p>}
        <p data-explain-exact="">{text.exact}</p>
        {text.retrograde && <p data-explain-retrograde="">{text.retrograde}</p>}
      </Part>

      <Part title={t("calendar.explain.what")} name="what">
        <p>{text.brings}</p>
        <p>{text.stands}</p>
        <p>{text.how}</p>
      </Part>

      <Part title={t("calendar.explain.watch")} name="watch">
        <ul className="list-disc space-y-1 pl-5 marker:text-muted-foreground">
          {text.watch.map((point, index) => (
            <li key={index}>{point}</li>
          ))}
        </ul>
        <p>{text.areaLine}</p>
      </Part>

      {text.duration.length > 0 && (
        <Part title={t("calendar.explain.duration")} name="duration">
          {text.duration.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </Part>
      )}

      <p className="border-t border-border/40 pt-2.5 text-xs leading-relaxed text-muted-foreground" data-explain-backdrop="">
        {text.backdrop}
      </p>
    </section>
  );
}

function Part({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return (
    <div className="space-y-1" data-explain-part={name}>
      <h6 className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{title}</h6>
      <div className="space-y-1 text-sm leading-relaxed text-foreground/90">{children}</div>
    </div>
  );
}
