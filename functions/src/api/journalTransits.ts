import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { DateTime } from "luxon";
import { authorizeJournal, ensureJournal } from "../services/journalStore";
import { resolveOwnedChart } from "../services/chartResolver";
import { computeJournalTransits, natalTargetsFromChart } from "../services/journalTransits";
import { isValidDate } from "../validation/profile";
import type { JournalAngles, JournalTransitsResult } from "../types/journal";
import type { Profile } from "../types";

/** Longest requested range, counted in calendar days from start to end inclusive. */
export const MAX_TRANSIT_RANGE_DAYS = 400;
/** Same calendar bounds as journal entry dates (API contract item 2). */
const MIN_DATE = "1900-01-01";
const MAX_DATE = "2100-12-31";

export type { JournalTransitsResult };

const inRange = (value: unknown, limit: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;

/**
 * DEC-022: the switched-on new place of residence of the stored profile, or null for the birthplace. Read on the
 * server only, so every device gets the same angles. Coordinates outside the valid range count as no relocation,
 * as `resolveOwnedChart` would fall back to the birthplace for them.
 */
export function relocationOf(profile: Profile): { lat: number; lng: number; place: string } | null {
  if (profile.relocationEnabled !== true || !inRange(profile.currentLat, 90) || !inRange(profile.currentLng, 180)) return null;
  return { lat: profile.currentLat, lng: profile.currentLng, place: profile.currentPlace ?? "" };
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
 * Exact transit-to-natal aspects and their active intervals for the journal's transit layer (REQ-002, DEC-021).
 * Owner only; the dates come from the journal's stored time zone, created with the caller's zone on the first call
 * (DEC-018). ASC and MC come from the chart relocated to the profile's stored new place of residence when it is
 * switched on (DEC-022); the planets do not depend on place. Any failure after access and input checks answers
 * `unavailable` so the journal stays usable without the layer.
 */
export const getJournalTransits = onCall(async (request): Promise<JournalTransitsResult> => {
  let checked = false;
  try {
    const { uid, profileId, profile } = await authorizeJournal(request);
    const { start, end } = readRange(request.data);
    checked = true;
    const journal = await ensureJournal(profileId, request.data?.timeZone);
    const timeKnown = !profile.timeUnknown;
    // Without a birth time there are no angles, and the planets do not depend on place.
    const relocation = timeKnown ? relocationOf(profile) : null;
    const { chart } = await resolveOwnedChart(
      relocation ? { profileId, uid, relocationLat: relocation.lat, relocationLng: relocation.lng } : { profileId, uid },
    );
    const { occurrences, intervals } = computeJournalTransits({
      targets: natalTargetsFromChart(chart, timeKnown),
      timeZone: journal.timeZone,
      start,
      end,
    });
    const angles: JournalAngles | null = !timeKnown
      ? null
      : relocation
        ? { source: "relocation", place: relocation.place }
        : { source: "birth", place: profile.birthPlace ?? "" };
    return { timeZone: journal.timeZone, timeKnown, occurrences, intervals, angles };
  } catch (err) {
    if (!checked && err instanceof HttpsError) throw err;
    logger.error("getJournalTransits failed", {
      profileId: typeof request.data?.profileId === "string" ? request.data.profileId : null,
      error: err instanceof Error ? err.message : String(err),
    });
    throw new HttpsError("unavailable", "TRANSITS_UNAVAILABLE");
  }
});
