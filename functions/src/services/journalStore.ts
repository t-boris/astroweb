import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import * as profileService from "./profile";
import { ownsProfile, requireAccount } from "./owner";
import type { Profile } from "../types";
import type { JournalInfo } from "../types/journal";

/**
 * Storage shared by the journal callables (docs/features/personal-turning-points-and-transit-journal).
 *
 * Layout follows DEC-005 of server-side storage: top-level collections keyed by profile id, because Firestore
 * does not delete subcollections with their parent document.
 *   journals/{profileId}                     JournalInfo (DEC-002: one journal per profile)
 *   journalEntries/{profileId}/items/{id}    entries; the id stays when the date changes (DEC-013)
 */
const db = () => getFirestore();
export const journalRef = (profileId: string) => db().collection("journals").doc(profileId);
export const journalEntriesRef = (profileId: string) =>
  db().collection("journalEntries").doc(profileId).collection("items");

/**
 * The canonical IANA name of a time zone the device reported, or "UTC" when it reported none or an unknown one
 * (DEC-018).
 */
export function normalizeTimeZone(value: unknown): string {
  if (typeof value !== "string") return "UTC";
  const raw = value.trim();
  if (!raw || raw.length > 64) return "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

/**
 * DEC-005: the journal is open only to a signed-in account that owns the profile. A device id never grants access,
 * so an unclaimed profile is refused even to the device that created it.
 */
export async function authorizeJournal(
  request: CallableRequest,
): Promise<{ uid: string; profileId: string; profile: Profile }> {
  const uid = requireAccount(request);
  const raw = request.data?.profileId;
  if (typeof raw !== "string" || !raw.trim() || raw.length > 200 || raw.includes("/")) {
    throw new HttpsError("invalid-argument", "profileId is required");
  }
  const profileId = raw.trim();
  const profile = await profileService.getProfileById(profileId);
  if (!profile) throw new HttpsError("not-found", "Profile not found");
  if (!ownsProfile(profile, { uid, deviceId: null })) {
    throw new HttpsError("permission-denied", "Access denied");
  }
  return { uid, profileId, profile };
}

/**
 * DEC-014 / DEC-018: the first call creates the journal with the calling device's time zone; afterwards the stored
 * zone wins and the argument is ignored, so every device dates transits the same way.
 */
export async function ensureJournal(profileId: string, timeZone: unknown): Promise<JournalInfo> {
  const ref = journalRef(profileId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const data = snap.data() as Partial<JournalInfo>;
      return { timeZone: normalizeTimeZone(data.timeZone), createdAt: String(data.createdAt ?? "") };
    }
    const created: JournalInfo = { timeZone: normalizeTimeZone(timeZone), createdAt: new Date().toISOString() };
    tx.set(ref, { profileId, ...created });
    return created;
  });
}

/** Permanent profile deletion (REQ-001): every entry and the journal document. Returns the number of entries. */
export async function deleteJournal(profileId: string): Promise<number> {
  const snap = await journalEntriesRef(profileId).get();
  let removed = 0;
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db().batch();
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
    removed += Math.min(400, snap.docs.length - i);
  }
  await journalRef(profileId).delete();
  return removed;
}
