import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HelpBubble } from "@/components/HelpBubble";
import { MIN_TAILOR_WORDS, generalQuestionIndex, sha256Hex, wordCount } from "@/lib/journalTimeline";
import type { JournalEntry, JournalTailorOutcome, JournalTailorQuota, JournalTailoring } from "@/types/journal";
import { TailorConsentDialog } from "./TailorConsentDialog";

/** How a confirmed tailoring request ended, as the container reports it. */
export type TailorAttempt =
  | { kind: "outcome"; outcome: JournalTailorOutcome }
  /** NOTE_CHANGED / PROVIDER_CHANGED / CONFIRMATION_REQUIRED: the journal was reloaded, ask again. */
  | { kind: "ask_again" };

type Notice = "declined" | "tooLittleContext" | "providerFailed" | "limitReached" | "changed";

const NOTICE_OF_OUTCOME: Record<Exclude<JournalTailorOutcome, "tailored">, Notice> = {
  too_little_context: "tooLittleContext",
  provider_failed: "providerFailed",
  limit_reached: "limitReached",
};

/** Notices after which the general question is shown even if an older tailored question exists. */
const GENERAL_NOTICES: readonly Notice[] = ["declined", "tooLittleContext", "providerFailed", "limitReached"];

export interface ReflectionQuestionProps {
  entry: JournalEntry;
  tailoring: JournalTailoring;
  quota: JournalTailorQuota;
  /** The note has edits that are not saved yet: tailoring works only on the saved text. */
  noteDirty: boolean;
  /** Sends the confirmed saved note (DEC-012); resolves with how it ended and never rejects. */
  onTailor: (entry: JournalEntry) => Promise<TailorAttempt>;
}

/**
 * The reflection question of an entry (DEC-004, DEC-012, DEC-016, DEC-019): the stored tailored question when there is
 * one, otherwise the entry's general question. Tailoring is offered for a saved note of at least three words that has
 * no tailored question for its current text, and only after the owner confirms the exact text in the consent dialog.
 */
export function ReflectionQuestion({ entry, tailoring, quota, noteDirty, onTailor }: ReflectionQuestionProps) {
  const { t } = useTranslation();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hashed, setHashed] = useState<{ note: string; hash: string } | null>(null);

  const tailoredHash = entry.tailored?.noteHash ?? null;
  useEffect(() => {
    if (!tailoredHash) return;
    let cancelled = false;
    const note = entry.note;
    sha256Hex(note)
      .then((hash) => {
        if (!cancelled) setHashed({ note, hash });
      })
      .catch(() => {
        // No Web Crypto (an insecure origin): keep showing the stored question as current.
        if (!cancelled) setHashed({ note, hash: tailoredHash });
      });
    return () => {
      cancelled = true;
    };
  }, [entry.note, tailoredHash]);

  const currentHash = hashed && hashed.note === entry.note ? hashed.hash : null;
  /** null while the hash of the current note is being computed. */
  const tailoredIsCurrent = entry.tailored ? (currentHash === null ? null : currentHash === entry.tailored.noteHash) : false;
  const enoughWords = wordCount(entry.note) >= MIN_TAILOR_WORDS;
  const quotaLeft = quota.used < quota.limit;
  const wantsTailoring = enoughWords && (!entry.tailored || tailoredIsCurrent === false);
  const canOffer = wantsTailoring && quotaLeft;

  const showGeneral = !entry.tailored || (notice !== null && GENERAL_NOTICES.includes(notice));
  const generalText = t(`journal.general.q${generalQuestionIndex(entry.id)}`);

  async function confirm() {
    setDialogOpen(false);
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const attempt = await onTailor(entry);
    setBusy(false);
    if (attempt.kind === "ask_again") {
      // The journal was reloaded with the current note and provider; the dialog shows them for a new confirmation.
      setNotice("changed");
      setDialogOpen(true);
      return;
    }
    setNotice(attempt.outcome === "tailored" ? null : NOTICE_OF_OUTCOME[attempt.outcome]);
  }

  function decline() {
    setDialogOpen(false);
    setNotice("declined");
  }

  return (
    <section
      className="space-y-3 rounded-xl border border-[#8fb6ff]/25 bg-gradient-to-br from-[#8fb6ff]/[0.08] to-transparent p-4"
      aria-labelledby={`question-${entry.id}`}
      data-question={showGeneral ? "general" : "tailored"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`question-${entry.id}`} className="text-xs font-medium uppercase tracking-[0.18em] text-[#8fb6ff]">
          {t("journal.question.heading")}
        </h4>
        <span className="rounded-full border border-border/60 px-2 py-0.5 text-[11px] text-muted-foreground">
          {showGeneral ? t("journal.question.general") : t("journal.question.tailored")}
        </span>
      </div>

      <p className="font-serif text-lg leading-snug text-foreground">{showGeneral ? generalText : entry.tailored!.text}</p>

      <div aria-live="polite" className="space-y-1 text-xs leading-relaxed text-muted-foreground">
        {!showGeneral && tailoredIsCurrent === false && <p data-note-changed="">{t("journal.question.noteChanged")}</p>}
        {notice === "limitReached" || (wantsTailoring && !quotaLeft && notice === null) ? (
          <p>{t("journal.question.limitReached", { limit: quota.limit })}</p>
        ) : notice ? (
          <p data-question-notice={notice}>{t(`journal.question.${notice}`)}</p>
        ) : null}
        {!entry.tailored && !enoughWords && <p>{t("journal.question.tooShort")}</p>}
        {canOffer && noteDirty && <p>{t("journal.question.saveNoteFirst")}</p>}
      </div>

      {canOffer && (
        <HelpBubble helpKey="journal.tailor" actionable label={t("journal.question.tailor")}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={noteDirty || busy}
            onClick={() => setDialogOpen(true)}
            className="rounded-full border-[#8fb6ff]/45 bg-[#8fb6ff]/10 text-xs text-[#c5d8ff] hover:border-[#8fb6ff] hover:bg-[#8fb6ff]/20"
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
            {busy ? t("journal.question.tailoring") : entry.tailored ? t("journal.question.tailorAgain") : t("journal.question.tailor")}
          </Button>
        </HelpBubble>
      )}

      <TailorConsentDialog
        open={dialogOpen && canOffer && !noteDirty}
        providerLabel={tailoring.providerLabel}
        modelLabel={tailoring.modelLabel}
        noteText={entry.note}
        dailyLimit={quota.limit}
        onConfirm={() => void confirm()}
        onDecline={decline}
      />
    </section>
  );
}
