import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, NotebookPen, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { toAppLanguage } from "@/lib/language";
import { journalErrorOf } from "@/lib/journalErrors";
import {
  ANSWER_MAX_LENGTH,
  MAX_JOURNAL_DATE,
  MIN_JOURNAL_DATE,
  NOTE_MAX_LENGTH,
  formatJournalDate,
  formatJournalDateLong,
  isJournalDate,
} from "@/lib/journalTimeline";
import type { JournalEntry, JournalTailorQuota } from "@/types/journal";
import type { TransitSelection } from "@/lib/calendarModel";
import { CoincidenceBlock, type Coincidences } from "./CoincidenceBlock";
import { ReflectionQuestion, type TailorAttempt } from "./ReflectionQuestion";
import { DATE_INPUT_CLASS, TEXTAREA_CLASS } from "./journalUi";

/** Fields of an entry that an edit changes; only the ones present are sent (DEC-013). */
export interface JournalEntryPatch {
  date?: string;
  note?: string;
  answer?: string;
}

export interface JournalEntryPanelProps {
  entries: JournalEntry[];
  selectedEntry: JournalEntry | null;
  /** The new-entry form starts on this date until the owner picks another one. */
  focusDate: string;
  quota: JournalTailorQuota;
  /**
   * The shown exact transits of the selected entry's date and the shown intervals active on it (DEC-027), when the
   * layer is on and they are known; null otherwise.
   */
  coincidences: Coincidences | null;
  /** The transit whose explanation is open, and where (DEC-026); the entry's lists open theirs in place. */
  transitSelection: TransitSelection | null;
  onSelectTransit: (selection: TransitSelection | null) => void;
  onSelectEntry: (entryId: string) => void;
  /** Resolve with the saved entry; reject with the callable error (the typed text stays for a retry). */
  onCreate: (input: { date: string; note: string }) => Promise<JournalEntry>;
  onUpdate: (entryId: string, patch: JournalEntryPatch) => Promise<JournalEntry>;
  onDelete: (entryId: string) => Promise<void>;
  onTailor: (entry: JournalEntry) => Promise<TailorAttempt>;
}

/** The message of a failed save: the typed text is never cleared before the server accepted it (REQ-001 AC14). */
function saveErrorText(t: TFunction, error: unknown): string {
  const kind = journalErrorOf(error);
  if (kind === "full") return t("journal.entry.journalFull");
  if (kind === "not_found") return t("journal.entry.notFound");
  return t("journal.entry.saveFailed");
}

const excerpt = (note: string, max = 80) => (note.length > max ? `${note.slice(0, max)}…` : note);

/**
 * The entry editor (REQ-001): the selected entry with its note, reflection question and answer, and the form that adds
 * a new event. Every save keeps the typed text when it fails.
 */
export function JournalEntryPanel(props: JournalEntryPanelProps) {
  const { t } = useTranslation();
  const { selectedEntry } = props;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        {selectedEntry ? (
          <SelectedEntry key={selectedEntry.id} {...props} entry={selectedEntry} />
        ) : (
          <div className="ds-card flex items-start gap-3 p-5 text-sm text-muted-foreground" data-journal-empty="">
            <NotebookPen className="mt-0.5 size-5 shrink-0 text-[#7dd3fc]" aria-hidden="true" />
            <p>{props.entries.length > 0 ? t("journal.entry.selectHint") : t("journal.entry.empty")}</p>
          </div>
        )}
      </div>
      <NewEntryForm focusDate={props.focusDate} onCreate={props.onCreate} />
    </div>
  );
}

function NewEntryForm({ focusDate, onCreate }: Pick<JournalEntryPanelProps, "focusDate" | "onCreate">) {
  const { t } = useTranslation();
  const dateId = useId();
  const noteId = useId();
  /** null: follow the focused date of the timeline. */
  const [dateDraft, setDateDraft] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const date = dateDraft ?? focusDate;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!isJournalDate(date)) return setError(t("journal.entry.dateInvalid"));
    if (!note.trim()) return setError(t("journal.entry.noteRequired"));
    setSaving(true);
    setError(null);
    try {
      await onCreate({ date, note: note.trim() });
      setNote("");
      setDateDraft(null);
    } catch (e) {
      setError(saveErrorText(t, e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="ds-card space-y-3 p-5" aria-labelledby={`${noteId}-title`} data-journal-new-entry="">
      <h3 id={`${noteId}-title`} className="flex items-center gap-2 font-serif text-lg text-foreground">
        <Plus className="size-4 text-[#7dd3fc]" aria-hidden="true" />
        {t("journal.entry.newTitle")}
      </h3>
      <div className="space-y-1.5">
        <Label htmlFor={dateId} className="text-xs text-muted-foreground">
          {t("journal.entry.date")}
        </Label>
        <Input
          id={dateId}
          type="date"
          min={MIN_JOURNAL_DATE}
          max={MAX_JOURNAL_DATE}
          value={date}
          required
          onChange={(e) => setDateDraft(e.target.value)}
          className={DATE_INPUT_CLASS}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={noteId} className="text-xs text-muted-foreground">
          {t("journal.entry.note")}
        </Label>
        <textarea
          id={noteId}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={3}
          placeholder={t("journal.entry.notePlaceholder")}
          onChange={(e) => setNote(e.target.value)}
          className={TEXTAREA_CLASS}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving} className="w-full sm:w-auto">
        {saving ? t("journal.entry.saving") : t("journal.entry.save")}
      </Button>
    </form>
  );
}

function SelectedEntry({
  entry,
  entries,
  quota,
  coincidences,
  transitSelection,
  onSelectTransit,
  onSelectEntry,
  onUpdate,
  onDelete,
  onTailor,
}: JournalEntryPanelProps & { entry: JournalEntry }) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const titleId = useId();
  const editDateId = useId();
  const editNoteId = useId();
  const answerId = useId();

  const [editing, setEditing] = useState(false);
  const [dateDraft, setDateDraft] = useState(entry.date);
  const [noteDraft, setNoteDraft] = useState(entry.note);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [answerDraft, setAnswerDraft] = useState(entry.answer);
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [answerSaved, setAnswerSaved] = useState(false);

  const sameDate = entries.filter((e) => e.date === entry.date);
  const noteDirty = editing && noteDraft.trim() !== entry.note;
  const answerDirty = answerDraft !== entry.answer;

  function startEditing() {
    setDateDraft(entry.date);
    setNoteDraft(entry.note);
    setEditError(null);
    setConfirmingDelete(false);
    setEditing(true);
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (savingEdit) return;
    if (!isJournalDate(dateDraft)) return setEditError(t("journal.entry.dateInvalid"));
    if (!noteDraft.trim()) return setEditError(t("journal.entry.noteRequired"));
    const patch: JournalEntryPatch = {};
    if (dateDraft !== entry.date) patch.date = dateDraft;
    if (noteDraft.trim() !== entry.note) patch.note = noteDraft.trim();
    if (!("date" in patch) && !("note" in patch)) {
      setEditing(false);
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      await onUpdate(entry.id, patch);
      setEditing(false);
    } catch (e) {
      setEditError(saveErrorText(t, e));
    } finally {
      setSavingEdit(false);
    }
  }

  async function saveAnswer() {
    if (savingAnswer) return;
    setSavingAnswer(true);
    setAnswerError(null);
    setAnswerSaved(false);
    try {
      const saved = await onUpdate(entry.id, { answer: answerDraft });
      setAnswerDraft(saved.answer);
      setAnswerSaved(true);
    } catch (e) {
      setAnswerError(saveErrorText(t, e));
    } finally {
      setSavingAnswer(false);
    }
  }

  async function confirmDelete() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(entry.id);
    } catch {
      setDeleteError(t("journal.entry.deleteFailed"));
      setDeleting(false);
    }
  }

  return (
    <article className="ds-card space-y-4 p-5" aria-labelledby={titleId} data-journal-entry={entry.id}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-[0.22em] text-[#7dd3fc]">{t("calendar.week.yourEvent")}</p>
          <h3 id={titleId} className="font-serif text-xl leading-snug text-foreground">
            {formatJournalDateLong(entry.date, language)}
          </h3>
        </div>
        {!editing && (
          <div className="flex gap-1.5">
            <Button type="button" variant="ghost" size="sm" onClick={startEditing} className="text-muted-foreground hover:text-foreground">
              <Pencil aria-hidden="true" />
              {t("journal.entry.edit")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDeleteError(null);
                setConfirmingDelete(true);
              }}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 aria-hidden="true" />
              {t("journal.entry.delete")}
            </Button>
          </div>
        )}
      </header>

      {confirmingDelete && (
        <div className="space-y-3 rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-sm" data-journal-delete-confirm="">
          <p className="text-foreground">{t("journal.entry.deleteConfirm")}</p>
          {deleteError && (
            <p role="alert" className="text-destructive">
              {deleteError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" size="sm" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? t("journal.entry.deleting") : t("journal.entry.deleteYes")}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={deleting} onClick={() => setConfirmingDelete(false)}>
              {t("journal.entry.deleteNo")}
            </Button>
          </div>
        </div>
      )}

      {sameDate.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{t("journal.entry.sameDate")}</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${t("journal.entry.sameDate")}: ${formatJournalDate(entry.date, language)}`}>
            {sameDate.map((e) => (
              <button
                key={e.id}
                type="button"
                aria-pressed={e.id === entry.id}
                onClick={() => onSelectEntry(e.id)}
                className={cn(
                  "max-w-full truncate rounded-full border px-3 py-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]",
                  e.id === entry.id
                    ? "border-[#7dd3fc] bg-[#7dd3fc]/20 text-foreground"
                    : "border-border/60 text-muted-foreground hover:border-[#7dd3fc]/70 hover:text-foreground",
                )}
              >
                {excerpt(e.note, 48)}
              </button>
            ))}
          </div>
        </div>
      )}

      {editing ? (
        <form onSubmit={(e) => void saveEdit(e)} className="space-y-3 rounded-xl border border-border/50 bg-background/30 p-3">
          <div className="space-y-1.5">
            <Label htmlFor={editDateId} className="text-xs text-muted-foreground">
              {t("journal.entry.date")}
            </Label>
            <Input
              id={editDateId}
              type="date"
              min={MIN_JOURNAL_DATE}
              max={MAX_JOURNAL_DATE}
              value={dateDraft}
              required
              onChange={(e) => setDateDraft(e.target.value)}
              className={DATE_INPUT_CLASS}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={editNoteId} className="text-xs text-muted-foreground">
              {t("journal.entry.note")}
            </Label>
            <textarea
              id={editNoteId}
              value={noteDraft}
              maxLength={NOTE_MAX_LENGTH}
              rows={4}
              onChange={(e) => setNoteDraft(e.target.value)}
              className={TEXTAREA_CLASS}
            />
          </div>
          {editError && (
            <p role="alert" className="text-sm text-destructive">
              {editError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={savingEdit}>
              {savingEdit ? t("journal.entry.saving") : t("journal.entry.saveChanges")}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={savingEdit} onClick={() => setEditing(false)}>
              {t("journal.entry.cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground/95" data-journal-note="">
          {entry.note}
        </p>
      )}

      <ReflectionQuestion entry={entry} quota={quota} noteDirty={noteDirty} onTailor={onTailor} />

      <div className="space-y-2">
        <Label htmlFor={answerId} className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
          {t("journal.entry.answerLabel")}
        </Label>
        <textarea
          id={answerId}
          value={answerDraft}
          maxLength={ANSWER_MAX_LENGTH}
          rows={4}
          placeholder={t("journal.entry.answerPlaceholder")}
          onChange={(e) => {
            setAnswerDraft(e.target.value);
            setAnswerSaved(false);
          }}
          className={TEXTAREA_CLASS}
        />
        {answerError && (
          <p role="alert" className="text-sm text-destructive">
            {answerError}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={savingAnswer || !answerDirty} onClick={() => void saveAnswer()}>
            {savingAnswer ? t("journal.entry.saving") : t("journal.entry.saveAnswer")}
          </Button>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {answerDirty ? (
              t("journal.entry.unsaved")
            ) : answerSaved ? (
              <span className="inline-flex items-center gap-1 text-[#8fd6a6]">
                <Check className="size-3.5" aria-hidden="true" />
                {t("journal.entry.answerSaved")}
              </span>
            ) : null}
          </span>
        </div>
      </div>

      {coincidences && <CoincidenceBlock {...coincidences} selection={transitSelection} onSelectTransit={onSelectTransit} />}
    </article>
  );
}
