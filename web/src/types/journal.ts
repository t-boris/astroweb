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

/**
 * DEC-023: a transit is active while the transiting body is within this many degrees of the exact aspect angle;
 * the same orb for every aspect and every natal target.
 */
export const JOURNAL_ORBS: Readonly<Record<JournalBodyId, number>> = {
  Sun: 1,
  Moon: 1,
  Mercury: 1,
  Venus: 1,
  Mars: 1,
  Jupiter: 2,
  Saturn: 2,
  Uranus: 2,
  Neptune: 2,
  Pluto: 2,
};

/** DEC-024: the bodies whose intervals the year view draws as bars. */
export const JOURNAL_SLOW_BODIES = ["Jupiter", "Saturn", "Uranus", "Neptune", "Pluto"] as const satisfies readonly JournalBodyId[];
export type JournalSlowBodyId = (typeof JOURNAL_SLOW_BODIES)[number];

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

/** One exact transit-to-natal aspect (DEC-011, DEC-021), dated in the journal's stored zone (DEC-014). */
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

/** A moment of the transit layer, dated in the journal's stored time zone (DEC-014). */
export interface TransitMoment {
  /** ISO 8601 UTC. */
  utc: string;
  /** YYYY-MM-DD in the journal's stored time zone. */
  date: string;
  /** HH:mm in the journal's stored time zone. */
  time: string;
}

/**
 * One active interval of a transit-to-natal aspect (DEC-021, DEC-023): a continuous stay of the transiting body
 * within `orb` degrees of one exact aspect point. A retrograde loop that stays inside the orb is one interval with
 * several exact passes; an interval may have none.
 */
export interface TransitInterval {
  /** `${body}-${aspect}-${target}-${anchor}`: the same interval has the same id whatever range was requested. */
  id: string;
  body: JournalBodyId;
  aspect: JournalAspect;
  target: JournalTargetId;
  /** Degrees (JOURNAL_ORBS of the body). */
  orb: number;
  /** Entering the orb; null only when that lies beyond the server's search window. */
  start: TransitMoment | null;
  /** Leaving the orb; null only when that lies beyond the server's search window. */
  end: TransitMoment | null;
  /** Every exact pass inside the interval, also outside the requested range; the same ids as the occurrences. */
  exacts: TransitOccurrence[];
}

/** Which chart the ASC and MC targets come from (DEC-022). */
export interface JournalAngles {
  /** "relocation": the profile's switched-on new place of residence; "birth": the birthplace. */
  source: "birth" | "relocation";
  /** The place's name as stored on the profile. */
  place: string;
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
  /** False when the birth time is unknown; then there are no ASC or MC targets (DEC-015). */
  timeKnown: boolean;
  /** Every exact pass dated inside the requested range, sorted by `utc`. */
  occurrences: TransitOccurrence[];
  /** Every interval that overlaps the requested range by date, sorted by start (open first), then id. */
  intervals: TransitInterval[];
  /** null when the birth time is unknown (no ASC or MC aspects). */
  angles: JournalAngles | null;
}
