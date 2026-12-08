import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { DateTime } from "luxon";
import { authorizeJournal, ensureJournal } from "../services/journalStore";
import { resolveOwnedChart } from "../services/chartResolver";
import { computeJournalTransits, natalTargetsFromChart } from "../services/journalTransits";
import { isValidDate } from "../validation/profile";
import type { TransitOccurrence } from "../types/journal";

/** Longest requested range, counted in calendar days from start to end inclusive. */
export const MAX_TRANSIT_RANGE_DAYS = 400;
/** Same calendar bounds as journal entry dates (API contract item 2). */
const MIN_DATE = "1900-01-01";
const MAX_DATE = "2100-12-31";

export interface JournalTransitsResult {
  /** The journal's stored zone that dated every occurrence (DEC-014). */
  timeZone: string;
  /** False when the birth time is unknown; then there are no ASC or MC targets (DEC-015). */
  timeKnown: boolean;
  occurrences: TransitOccurrence[];
}

function readDate(value: unknown, field: string): string {
  if (typeof value !== "string" || !isValidDate(value) || value < MIN_DATE || value > MAX_DATE) {
    throw new HttpsError("invalid-argument", `${field} must be a date YYYY-MM-DD between ${MIN_DATE} and ${MAX_DATE}`);
  }
  return value;
}

function readRange(data: Record<string, unknown> | undefined): { start: string; end: string } {
  const start = readDate(data?.start, "start");
  const end = readDate(data?.end, "end");
  if (start > end) throw new HttpsError("invalid-argument", "start must not be after end");
  const days = DateTime.fromISO(end, { zone: "utc" }).diff(DateTime.fromISO(start, { zone: "utc" }), "days").days + 1;
  if (days > MAX_TRANSIT_RANGE_DAYS) {
    throw new HttpsError("invalid-argument", `The range must not exceed ${MAX_TRANSIT_RANGE_DAYS} days`);
  }
  return { start, end };
}

/**
 * Exact transit-to-natal aspects for the journal's transit layer (API contract item 5, REQ-002). Owner only; the
 * dates come from the journal's stored time zone, created with the caller's zone on the first call (DEC-018).
 * Any failure after access and input checks answers `unavailable` so the journal stays usable without the layer.
 */
export const getJournalTransits = onCall(async (request): Promise<JournalTransitsResult> => {
  let checked = false;
  try {
    const { uid, profileId, profile } = await authorizeJournal(request);
    const { start, end } = readRange(request.data);
    checked = true;
    const journal = await ensureJournal(profileId, request.data?.timeZone);
    const timeKnown = !profile.timeUnknown;
    const { chart } = await resolveOwnedChart({ profileId, uid });
    const occurrences = computeJournalTransits({
      targets: natalTargetsFromChart(chart, timeKnown),
      timeZone: journal.timeZone,
      start,
      end,
    });
    return { timeZone: journal.timeZone, timeKnown, occurrences };
  } catch (err) {
    if (!checked && err instanceof HttpsError) throw err;
    logger.error("getJournalTransits failed", {
      profileId: typeof request.data?.profileId === "string" ? request.data.profileId : null,
      error: err instanceof Error ? err.message : String(err),
    });
    throw new HttpsError("unavailable", "TRANSITS_UNAVAILABLE");
  }
});
