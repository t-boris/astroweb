// Personal turning points and transit journal (docs/features/personal-turning-points-and-transit-journal).
// Mirror of functions/src/types/journal.ts plus the callable shapes of the API contract (tasks/todo.md);
// keep both in sync.

/** DEC-015: the ten transiting bodies of the transit layer. */
export const JOURNAL_BODIES = [
  "Sun",
  "Moon",
  "Mercury",
  "Venus",
  "Mars",
  "Jupiter",
  "Saturn",
  "Uranus",
  "Neptune",
  "Pluto",
] as const;
export type JournalBodyId = (typeof JOURNAL_BODIES)[number];

/** DEC-015: natal targets; ASC and MC only when the birth time is known. */
export type JournalTargetId = JournalBodyId | "ASC" | "MC";

/** DEC-015: the five major aspects and their exact angles. */
export const JOURNAL_ASPECTS = {
  conjunction: 0,
  sextile: 60,
  square: 90,
  trine: 120,
  opposition: 180,
} as const;
export type JournalAspect = keyof typeof JOURNAL_ASPECTS;

/** The journal document: one per profile (DEC-002), created on the owner's first open (DEC-018). */
export interface JournalInfo {
  /** IANA zone stored at creation (DEC-014); every view dates transits with it. */
  timeZone: string;
  createdAt: string;
}

/**
 * A reflection question tailored by an external AI service after the owner's per-note confirmation (DEC-012, DEC-019).
 * DEC-020: users never see which provider or model wrote it; the server keeps that for the admin only.
 */
export interface JournalTailoredQuestion {
  text: string;
  /** SHA-256 (hex) of the exact note text that was confirmed and sent. */
  noteHash: string;
  createdAt: string;
}

export interface JournalEntry {
  id: string;
  /** YYYY-MM-DD exactly as entered (REQ-002). */
  date: string;
  note: string;
  /** "" when the owner has not answered yet. */
  answer: string;
  tailored: JournalTailoredQuestion | null;
  createdAt: string;
  updatedAt: string;
}

/** One exact transit-to-natal aspect (DEC-003, DEC-011), dated in the journal's stored zone (DEC-014). */
export interface TransitOccurrence {
  /** Stable key: body-aspect-target-utc minute. */
  id: string;
  /** YYYY-MM-DD in the journal's stored time zone. */
  date: string;
  /** HH:mm in the journal's stored time zone. */
  time: string;
  /** Exact moment, ISO 8601 UTC. */
  utc: string;
  body: JournalBodyId;
  aspect: JournalAspect;
  target: JournalTargetId;
  /** The transiting body moves retrograde at the exact moment. */
  retrograde: boolean;
}

// ---- Callable shapes (API contract 1-5) ----

export interface JournalTailorQuota {
  used: number;
  limit: number;
}

/** 1. getJournal (DEC-020: no AI settings) */
export interface GetJournalResponse {
  journal: JournalInfo;
  entries: JournalEntry[];
  tailorQuota: JournalTailorQuota;
}

/** 2. saveJournalEntry: create without `entryId` (date + note), update with it (only the fields present change). */
export interface SaveJournalEntryInput {
  profileId: string;
  entryId?: string;
  date?: string;
  note?: string;
  answer?: string;
  timeZone?: string;
}

export interface SaveJournalEntryResponse {
  entry: JournalEntry;
}

/** 3. deleteJournalEntry */
export interface DeleteJournalEntryResponse {
  deleted: boolean;
}

/** 4. tailorJournalQuestion */
export type JournalTailorOutcome = "tailored" | "too_little_context" | "provider_failed" | "limit_reached";

export interface TailorJournalQuestionInput {
  profileId: string;
  entryId: string;
  /** The exact saved note shown in the consent dialog. */
  noteText: string;
  confirmed: true;
  language: "en" | "ru";
}

export interface TailorJournalQuestionResponse {
  outcome: JournalTailorOutcome;
  entry: JournalEntry;
}

/** 5. getJournalTransits */
export interface JournalTransitsResponse {
  timeZone: string;
  timeKnown: boolean;
  occurrences: TransitOccurrence[];
}
