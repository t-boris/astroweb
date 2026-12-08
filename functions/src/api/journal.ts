import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { AI_SECRETS } from "../services/ai/keys";
import { authorizeJournal } from "../services/journalStore";
import {
  createEntry,
  deleteEntry,
  parseAnswer,
  parseEntryDate,
  parseEntryId,
  parseNote,
  readJournal,
  tailorEntryQuestion,
  updateEntry,
} from "../services/journal";
import { normalizeLanguage } from "../services/prompts";

/**
 * Callables of the personal turning points journal (contract items 1-4 in tasks/todo.md). Each starts with
 * `authorizeJournal`: a signed-in account that owns the profile, never a device id (DEC-005). Every input is
 * checked before anything is written, so a refused request leaves no trace. No response names the AI provider or
 * model: AI settings are for the admin only (DEC-020).
 */

/** Unexpected failures become `internal` with a log line; HttpsErrors pass through unchanged. */
async function guarded<T>(name: string, request: CallableRequest, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logger.error(`${name} failed`, { profileId: request.data?.profileId, error: (error as Error).message });
    throw new HttpsError("internal", "An unexpected error occurred");
  }
}

/** `{ profileId, timeZone }` -> `{ journal, entries, tailorQuota }`; creates the journal on the first open. */
export const getJournal = onCall((request) =>
  guarded("getJournal", request, async () => {
    const { uid, profileId } = await authorizeJournal(request);
    return readJournal(uid, profileId, request.data?.timeZone);
  }),
);

/**
 * `{ profileId, entryId?, date?, note?, answer?, timeZone? }` -> `{ entry }`. Without `entryId` it creates an
 * entry (date and note required); with it, only the fields present change (DEC-013).
 */
export const saveJournalEntry = onCall((request) =>
  guarded("saveJournalEntry", request, async () => {
    const { profileId } = await authorizeJournal(request);
    const data = (request.data ?? {}) as Record<string, unknown>;
    const present = (key: string) => data[key] !== undefined;

    if (data.entryId === undefined || data.entryId === null) {
      const date = parseEntryDate(data.date);
      const note = parseNote(data.note);
      const answer = present("answer") ? parseAnswer(data.answer) : "";
      return { entry: await createEntry(profileId, { date, note, answer }, data.timeZone) };
    }

    const entryId = parseEntryId(data.entryId);
    const patch: { date?: string; note?: string; answer?: string } = {};
    if (present("date")) patch.date = parseEntryDate(data.date);
    if (present("note")) patch.note = parseNote(data.note);
    if (present("answer")) patch.answer = parseAnswer(data.answer);
    if (Object.keys(patch).length === 0) throw new HttpsError("invalid-argument", "Nothing to change");
    return { entry: await updateEntry(profileId, entryId, patch) };
  }),
);

/** `{ profileId, entryId }` -> `{ deleted }`; the other entries and the profile stay. */
export const deleteJournalEntry = onCall((request) =>
  guarded("deleteJournalEntry", request, async () => {
    const { profileId } = await authorizeJournal(request);
    const entryId = parseEntryId(request.data?.entryId);
    return { deleted: await deleteEntry(profileId, entryId) };
  }),
);

/**
 * `{ profileId, entryId, noteText, confirmed, language }` -> `{ outcome, entry }`. Sends the saved note of that
 * entry, and nothing else, to the AI service the admin configured, once the owner confirmed that exact text
 * (DEC-012, DEC-019, DEC-020). A `provider` a client may still send is ignored. Free, stored with the entry and
 * limited to 20 requests per account and UTC day (DEC-016).
 */
export const tailorJournalQuestion = onCall({ timeoutSeconds: 120, secrets: AI_SECRETS }, (request) =>
  guarded("tailorJournalQuestion", request, async () => {
    const { uid, profileId } = await authorizeJournal(request);
    const entryId = parseEntryId(request.data?.entryId);
    return tailorEntryQuestion({
      uid,
      profileId,
      entryId,
      noteText: request.data?.noteText,
      confirmed: request.data?.confirmed,
      language: normalizeLanguage(request.data?.language),
    });
  }),
);
