import { createHash } from "node:crypto";
import { getFirestore, type DocumentData } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { isValidDate } from "../validation/profile";
import { findModel } from "./ai/models";
import { runTask } from "./ai/run";
import { loadTaskSettings, textsFor, type EffectiveTaskSettings } from "./ai/settings";
import { taskSpec } from "./ai/tasks";
import { ensureJournal, journalEntriesRef } from "./journalStore";
import { buildJournalQuestionPrompt, type SupportedLanguage } from "./prompts";
import type {
  JournalEntry,
  JournalInfo,
  JournalProviderId,
  JournalTailoredQuestion,
  JournalTailoring,
} from "../types/journal";

/**
 * Entries and reflection questions of the personal turning points journal
 * (docs/features/personal-turning-points-and-transit-journal, REQ-001).
 *
 * Every function here assumes the caller already passed `authorizeJournal` (DEC-005). Entries live in
 * `journalEntries/{profileId}/items/{autoId}`; the id never changes, so a date edit moves the same entry
 * (DEC-013). Tailoring a question sends only the note text the owner confirmed (DEC-012, DEC-019), costs no
 * stars, is stored with the entry and is capped per account and UTC day (DEC-016).
 */

export const JOURNAL_LIMITS = {
  /** Entries per journal (one journal per profile). */
  entries: 1000,
  noteChars: 2000,
  answerChars: 4000,
  entryIdChars: 200,
  /** Tailoring requests per account and UTC day (DEC-016). */
  tailorPerDay: 20,
  /** A note with fewer words has too little context (DEC-019). */
  tailorMinWords: 3,
  minDate: "1900-01-01",
  maxDate: "2100-12-31",
} as const;

/** What the model answers when the note is too vague to tailor a question (default prompts of journalQuestion). */
export const JOURNAL_NO_CONTEXT = "NO_CONTEXT";

/** Collection of the per-account daily tailoring counters: `{ day: YYYY-MM-DD (UTC), count }`. */
export const JOURNAL_TAILOR_LIMITS = "journalTailorLimits";

export type JournalTailorOutcome = "tailored" | "too_little_context" | "provider_failed" | "limit_reached";

const PROVIDER_LABELS: Record<JournalProviderId, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Google",
};

const db = () => getFirestore();
const tailorLimitRef = (uid: string) => db().collection(JOURNAL_TAILOR_LIMITS).doc(uid);

const invalid = (message: string): never => {
  throw new HttpsError("invalid-argument", message);
};

// ---- Validation ---------------------------------------------------------------------

/** A real calendar date `YYYY-MM-DD` from 1900-01-01 to 2100-12-31. */
export function parseEntryDate(value: unknown): string {
  if (typeof value !== "string" || !isValidDate(value)) return invalid("date must be a valid YYYY-MM-DD date");
  if (value < JOURNAL_LIMITS.minDate || value > JOURNAL_LIMITS.maxDate) {
    return invalid(`date must be between ${JOURNAL_LIMITS.minDate} and ${JOURNAL_LIMITS.maxDate}`);
  }
  return value;
}

/** The note, trimmed: 1 to 2000 characters. */
export function parseNote(value: unknown): string {
  if (typeof value !== "string") return invalid("note must be a string");
  const note = value.trim();
  if (!note) return invalid("note is required");
  if (note.length > JOURNAL_LIMITS.noteChars) return invalid(`note is longer than ${JOURNAL_LIMITS.noteChars} characters`);
  return note;
}

/** The reflection answer, trimmed: 0 to 4000 characters. */
export function parseAnswer(value: unknown): string {
  if (typeof value !== "string") return invalid("answer must be a string");
  const answer = value.trim();
  if (answer.length > JOURNAL_LIMITS.answerChars) return invalid(`answer is longer than ${JOURNAL_LIMITS.answerChars} characters`);
  return answer;
}

/** An entry id: non-empty, at most 200 characters, no "/" (and none of the ids Firestore reserves). */
export function parseEntryId(value: unknown): string {
  if (typeof value !== "string") return invalid("entryId is required");
  const id = value.trim();
  if (!id || id.length > JOURNAL_LIMITS.entryIdChars || id.includes("/") || id === "." || id === ".." || /^__.*__$/.test(id)) {
    return invalid("entryId is invalid");
  }
  return id;
}

// ---- Entries ------------------------------------------------------------------------

function parseTailored(value: unknown): JournalTailoredQuestion | null {
  if (!value || typeof value !== "object") return null;
  const t = value as Record<string, unknown>;
  if (typeof t.text !== "string" || typeof t.noteHash !== "string") return null;
  if (t.provider !== "anthropic" && t.provider !== "openai" && t.provider !== "gemini") return null;
  return {
    text: t.text,
    provider: t.provider,
    model: String(t.model ?? ""),
    noteHash: t.noteHash,
    createdAt: String(t.createdAt ?? ""),
  };
}

/** The public shape of a stored entry; tolerant of missing fields. */
export function toEntry(id: string, data: DocumentData | undefined): JournalEntry {
  const d = data ?? {};
  const createdAt = String(d.createdAt ?? "");
  return {
    id,
    date: String(d.date ?? ""),
    note: String(d.note ?? ""),
    answer: typeof d.answer === "string" ? d.answer : "",
    tailored: parseTailored(d.tailored),
    createdAt,
    updatedAt: String(d.updatedAt ?? createdAt),
  };
}

/** Oldest date first; entries of the same date in the order they were created. */
export function compareEntries(a: JournalEntry, b: JournalEntry): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export async function listEntries(profileId: string): Promise<JournalEntry[]> {
  const snap = await journalEntriesRef(profileId).get();
  return snap.docs.map((doc) => toEntry(doc.id, doc.data())).sort(compareEntries);
}

/** Create an entry (the journal is created first if needed, DEC-018). Throws resource-exhausted "JOURNAL_FULL". */
export async function createEntry(
  profileId: string,
  input: { date: string; note: string; answer: string },
  timeZone: unknown,
): Promise<JournalEntry> {
  const count = (await journalEntriesRef(profileId).count().get()).data().count;
  if (count >= JOURNAL_LIMITS.entries) throw new HttpsError("resource-exhausted", "JOURNAL_FULL");
  await ensureJournal(profileId, timeZone);
  const now = new Date().toISOString();
  const ref = journalEntriesRef(profileId).doc();
  const stored = { date: input.date, note: input.note, answer: input.answer, tailored: null, createdAt: now, updatedAt: now };
  await ref.set(stored);
  return toEntry(ref.id, stored);
}

/**
 * Change only the fields given (DEC-013): a date or note edit keeps the answer and the id, and a stored tailored
 * question stays with its note hash. Throws not-found for an unknown id.
 */
export async function updateEntry(
  profileId: string,
  entryId: string,
  patch: { date?: string; note?: string; answer?: string },
): Promise<JournalEntry> {
  const ref = journalEntriesRef(profileId).doc(entryId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Entry not found");
    // Only defined values: Firestore rejects undefined.
    const changes: Record<string, string> = { updatedAt: new Date().toISOString() };
    if (patch.date !== undefined) changes.date = patch.date;
    if (patch.note !== undefined) changes.note = patch.note;
    if (patch.answer !== undefined) changes.answer = patch.answer;
    tx.update(ref, changes);
    return toEntry(entryId, { ...snap.data(), ...changes });
  });
}

/** Remove one entry; the other entries, the journal and the profile stay. False when there was no such entry. */
export async function deleteEntry(profileId: string, entryId: string): Promise<boolean> {
  const ref = journalEntriesRef(profileId).doc(entryId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.delete();
  return true;
}

// ---- Tailoring ----------------------------------------------------------------------

/** SHA-256 (hex) of the exact note text (DEC-019). */
export function noteHash(note: string): string {
  return createHash("sha256").update(note, "utf8").digest("hex");
}

/** Words of a note: whitespace-separated pieces that hold at least one letter or digit. */
export function countWords(note: string): number {
  return note.split(/\s+/).filter((piece) => /[\p{L}\p{N}]/u.test(piece)).length;
}

/** The current UTC day, YYYY-MM-DD. */
export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function usedToday(data: DocumentData | undefined, today: string): number {
  if (!data || data.day !== today || typeof data.count !== "number" || !Number.isFinite(data.count)) return 0;
  return Math.max(0, Math.floor(data.count));
}

/** Tailoring requests the account made today (UTC). */
export async function readTailorQuota(uid: string): Promise<{ used: number; limit: number }> {
  const snap = await tailorLimitRef(uid).get();
  const used = usedToday(snap.data(), utcDay());
  return { used: Math.min(used, JOURNAL_LIMITS.tailorPerDay), limit: JOURNAL_LIMITS.tailorPerDay };
}

/** Who would receive a note right now: the provider and model configured for the journalQuestion task. */
export function tailoringOf(settings: EffectiveTaskSettings): JournalTailoring {
  const model = findModel(settings.model) ?? findModel(taskSpec("journalQuestion").defaults.model);
  if (!model) throw new Error(`Unknown AI model: ${settings.model}`);
  return { provider: model.provider, providerLabel: PROVIDER_LABELS[model.provider], modelLabel: model.label };
}

export async function currentTailoring(): Promise<JournalTailoring> {
  return tailoringOf(await loadTaskSettings("journalQuestion"));
}

/** Everything the Journal tab needs on open (contract item 1). Creates the journal on the first open (DEC-018). */
export async function readJournal(
  uid: string,
  profileId: string,
  timeZone: unknown,
): Promise<{ journal: JournalInfo; entries: JournalEntry[]; tailoring: JournalTailoring; tailorQuota: { used: number; limit: number } }> {
  const journal = await ensureJournal(profileId, timeZone);
  const [entries, tailoring, tailorQuota] = await Promise.all([
    listEntries(profileId),
    currentTailoring(),
    readTailorQuota(uid),
  ]);
  return { journal, entries, tailoring, tailorQuota };
}

export interface TailorRequest {
  uid: string;
  profileId: string;
  entryId: string;
  /** The note text the owner saw in the confirmation dialog. */
  noteText: unknown;
  /** The provider named in the confirmation dialog. */
  provider: unknown;
  confirmed: unknown;
  language: SupportedLanguage;
}

type Decision = { outcome: JournalTailorOutcome; entry: JournalEntry } | { call: true; entry: JournalEntry };

/**
 * Tailor the reflection question of one entry (contract item 4). The refusals and every outcome that needs no
 * provider are decided before the provider is contacted, in this order: confirmation, unchanged note, unchanged
 * provider, enough words, a stored question for the same text and provider, the daily quota. The quota slot is
 * claimed in the same transaction that reads the entry and the counter.
 */
export async function tailorEntryQuestion(req: TailorRequest): Promise<{ outcome: JournalTailorOutcome; entry: JournalEntry }> {
  if (req.confirmed !== true) throw new HttpsError("failed-precondition", "CONFIRMATION_REQUIRED");
  const settings = await loadTaskSettings("journalQuestion");
  const tailoring = tailoringOf(settings);
  const entryRef = journalEntriesRef(req.profileId).doc(req.entryId);
  const limitRef = tailorLimitRef(req.uid);

  const decision = await db().runTransaction(async (tx): Promise<Decision> => {
    const [entrySnap, limitSnap] = await Promise.all([tx.get(entryRef), tx.get(limitRef)]);
    if (!entrySnap.exists) throw new HttpsError("not-found", "Entry not found");
    const entry = toEntry(req.entryId, entrySnap.data());
    // The owner confirmed exactly this text and this provider; anything else is refused unsent (DEC-019).
    if (req.noteText !== entry.note) throw new HttpsError("failed-precondition", "NOTE_CHANGED");
    if (req.provider !== tailoring.provider) throw new HttpsError("failed-precondition", "PROVIDER_CHANGED");
    if (countWords(entry.note) < JOURNAL_LIMITS.tailorMinWords) return { outcome: "too_little_context", entry };
    const stored = entry.tailored;
    if (stored && stored.noteHash === noteHash(entry.note) && stored.provider === tailoring.provider) {
      return { outcome: "tailored", entry };
    }
    const today = utcDay();
    const used = usedToday(limitSnap.data(), today);
    if (used >= JOURNAL_LIMITS.tailorPerDay) return { outcome: "limit_reached", entry };
    tx.set(limitRef, { day: today, count: used + 1 });
    return { call: true, entry };
  });
  if (!("call" in decision)) return decision;

  const note = decision.entry.note;
  let text: string;
  let model: string;
  try {
    // Only the note goes to the provider: no date, name, birth data or anything else of the profile.
    const result = await runTask(settings, buildJournalQuestionPrompt({ note, language: req.language, texts: textsFor(settings, req.language) }));
    text = result.text.trim();
    model = result.model;
    logger.info("Journal question tailored", { profileId: req.profileId, model: result.model, costUsd: result.costUsd });
  } catch (error) {
    logger.warn("Journal question tailoring failed", {
      profileId: req.profileId,
      entryId: req.entryId,
      provider: tailoring.provider,
      model: settings.model,
      error: (error as Error).message,
    });
    return { outcome: "provider_failed", entry: decision.entry };
  }
  if (!text || text.includes(JOURNAL_NO_CONTEXT)) return { outcome: "too_little_context", entry: decision.entry };

  const tailored: JournalTailoredQuestion = {
    text,
    provider: tailoring.provider,
    model,
    noteHash: noteHash(note),
    createdAt: new Date().toISOString(),
  };
  const entry = await db().runTransaction(async (tx) => {
    const snap = await tx.get(entryRef);
    if (!snap.exists) throw new HttpsError("not-found", "Entry not found");
    tx.update(entryRef, { tailored });
    return toEntry(req.entryId, { ...snap.data(), tailored });
  });
  return { outcome: "tailored", entry };
}
