import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import type {
  DeleteJournalEntryResponse,
  GetJournalResponse,
  JournalEntry,
  JournalTransitsResponse,
  SaveJournalEntryInput,
  SaveJournalEntryResponse,
  TailorJournalQuestionInput,
  TailorJournalQuestionResponse,
} from "@/types/journal";

/**
 * The journal callables (API contract in tasks/todo.md). Every call needs a signed-in account that owns the
 * profile; errors arrive as callable errors with codes such as "functions/permission-denied".
 */

/** Opens the journal; the first open stores `timeZone` on it (DEC-018). */
export async function getJournal(profileId: string, timeZone: string): Promise<GetJournalResponse> {
  const fn = httpsCallable<{ profileId: string; timeZone: string }, GetJournalResponse>(functions, "getJournal");
  return (await fn({ profileId, timeZone })).data;
}

/** Creates an entry (no `entryId`) or changes only the fields present (DEC-013). */
export async function saveJournalEntry(input: SaveJournalEntryInput): Promise<JournalEntry> {
  const fn = httpsCallable<SaveJournalEntryInput, SaveJournalEntryResponse>(functions, "saveJournalEntry");
  return (await fn(input)).data.entry;
}

export async function deleteJournalEntry(profileId: string, entryId: string): Promise<boolean> {
  const fn = httpsCallable<{ profileId: string; entryId: string }, DeleteJournalEntryResponse>(functions, "deleteJournalEntry");
  return (await fn({ profileId, entryId })).data.deleted;
}

/** Sends the confirmed saved note text to the external AI service (DEC-012, DEC-019, DEC-020). */
export async function tailorJournalQuestion(input: TailorJournalQuestionInput): Promise<TailorJournalQuestionResponse> {
  const fn = httpsCallable<TailorJournalQuestionInput, TailorJournalQuestionResponse>(functions, "tailorJournalQuestion");
  return (await fn(input)).data;
}

/** Exact transits between `start` and `end` (inclusive), dated in the journal's stored zone (DEC-014). */
export async function getJournalTransits(
  profileId: string,
  start: string,
  end: string,
  timeZone: string,
): Promise<JournalTransitsResponse> {
  const fn = httpsCallable<
    { profileId: string; start: string; end: string; timeZone: string },
    JournalTransitsResponse
  >(functions, "getJournalTransits");
  return (await fn({ profileId, start, end, timeZone })).data;
}
