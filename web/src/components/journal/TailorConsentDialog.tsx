import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface TailorConsentDialogProps {
  open: boolean;
  /** Company that would receive the note, e.g. "Anthropic" (from getJournal().tailoring). */
  providerLabel: string;
  /** Model that would write the question, e.g. "Claude Haiku 5.5". */
  modelLabel: string;
  /** The exact saved note text that would be sent (DEC-012). */
  noteText: string;
  /** Tailored questions per account and UTC day (DEC-016). */
  dailyLimit: number;
  onConfirm: () => void;
  /** "Don't send", the close button, Escape and a click outside: nothing is sent. */
  onDecline: () => void;
}

/**
 * Per-note consent before a note leaves the app (REQ-001, DEC-012, DEC-019): names the provider and the model, shows
 * the exact text that would be sent, and sends nothing unless "Send this note" is pressed. A native modal `dialog`
 * keeps the focus inside and closes on Escape; a click on the backdrop closes it too.
 */
export function TailorConsentDialog({ open, providerLabel, modelLabel, noteText, dailyLimit, onConfirm, onDecline }: TailorConsentDialogProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const declineRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const textId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      // The safe choice has the focus: Enter never sends a note by accident.
      declineRef.current?.focus();
    }
    if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-journal-consent={open ? "open" : "closed"}
      // Escape closes the dialog in the browser; a close the page did not ask for is a refusal.
      onClose={() => {
        if (open) onDecline();
      }}
      onClick={(event) => {
        // The panel fills the dialog box, so only a click on the backdrop targets the dialog itself.
        if (event.target === event.currentTarget) onDecline();
      }}
      className="m-auto max-h-[90dvh] w-[min(92vw,32rem)] overflow-hidden rounded-2xl border border-[#8fb6ff]/35 bg-[#0c1124] p-0 text-foreground shadow-[0_24px_80px_rgba(0,0,0,0.75)] backdrop:bg-[#05070f]/80 backdrop:backdrop-blur-sm"
    >
      {open && (
        <div className="max-h-[90dvh] space-y-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="font-serif text-xl leading-snug text-foreground">
              {t("journal.consent.title")}
            </h2>
            <button
              type="button"
              onClick={onDecline}
              aria-label={t("journal.consent.close")}
              className="rounded-lg border border-border/60 p-1.5 text-muted-foreground transition-colors hover:border-primary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          <div id={descriptionId} className="space-y-2 text-sm leading-relaxed text-muted-foreground">
            <p>{t("journal.consent.intro")}</p>
            <p
              data-consent-recipient=""
              className="inline-flex items-center gap-2 rounded-full border border-[#8fb6ff]/40 bg-[#8fb6ff]/10 px-3 py-1 text-sm font-medium text-[#c5d8ff]"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              {t("journal.consent.recipient", { provider: providerLabel, model: modelLabel })}
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={textId} className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
              {t("journal.consent.textLabel")}
            </label>
            <textarea
              id={textId}
              readOnly
              value={noteText}
              rows={Math.min(8, Math.max(3, noteText.split("\n").length + 1))}
              data-consent-note=""
              className="w-full resize-none rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm leading-relaxed text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>

          <div className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
            <p>{t("journal.consent.scope")}</p>
            <p>{t("journal.consent.free", { limit: dailyLimit })}</p>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button ref={declineRef} type="button" variant="outline" onClick={onDecline}>
              {t("journal.consent.dontSend")}
            </Button>
            <Button type="button" onClick={onConfirm} className="bg-primary text-primary-foreground hover:bg-primary/90">
              {t("journal.consent.send")}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
