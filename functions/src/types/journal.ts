// Personal turning points and transit journal (docs/features/personal-turning-points-and-transit-journal).
// Keep in sync with web/src/types/journal.ts.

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

/** Server only (DEC-020): the provider a tailored question came from; never sent to the client. */
export type JournalProviderId = "anthropic" | "openai" | "gemini";

/** The journal document: one per profile (DEC-002), created on the owner's first open (DEC-018). */
export interface JournalInfo {
  /** IANA zone stored at creation (DEC-014); every view dates transits with it. */
  timeZone: string;
  createdAt: string;
}

/**
 * A reflection question tailored after the owner's per-note confirmation (DEC-012, DEC-019), as the client sees it:
 * it names no provider or model, because AI settings are for the admin only (DEC-020).
 */
export interface JournalTailoredQuestion {
  text: string;
  /** SHA-256 (hex) of the exact note text that was confirmed and sent. */
  noteHash: string;
  createdAt: string;
}

/**
 * Server only, not mirrored on the web: the tailored question as stored on the entry in Firestore. Provider and
 * model are kept for the admin's audit and for reuse (same note hash and same configured provider), and are never
 * returned by a journal callable (DEC-020).
 */
export interface StoredTailoredQuestion extends JournalTailoredQuestion {
  provider: JournalProviderId;
  /** The model that answered, as the provider reported it. */
  model: string;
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
