import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { BirthEstimate, Profile, CreateProfilePayload } from "../types/index";

/**
 * Profile Firestore service — thin wrapper around Firestore admin SDK
 * operations for the profiles collection.
 *
 * Do NOT call initializeApp() here — it's called once in index.ts.
 */

const COLLECTION_NAME = "profiles";

function getCollection() {
  return getFirestore().collection(COLLECTION_NAME);
}

/** The fields an update may change; the birth estimate is only ever dropped, by the service (see updateProfile). */
export type ProfileUpdates = Partial<Omit<Profile, "id" | "ownerDeviceId" | "createdAt" | "birthEstimate">>;

/** A birth estimate with the given uncertainties and no other field, or undefined when there is none. */
function birthEstimateWith(
  timeAccuracyMinutes: number | null | undefined,
  placeAccuracyKm: number | null | undefined
): BirthEstimate | undefined {
  const hasTime = typeof timeAccuracyMinutes === "number";
  const hasPlace = typeof placeAccuracyKm === "number";
  if (!hasTime && !hasPlace) return undefined;
  return {
    source: "chart_image",
    ...(hasTime ? { timeAccuracyMinutes } : {}),
    ...(hasPlace ? { placeAccuracyKm } : {}),
  };
}

/**
 * What is left of a profile's birth estimate after an update: the time's uncertainty while the date, the time and
 * "time unknown" stay as stored, the place's while the coordinates do. Undefined when nothing inferred is left.
 */
export function birthEstimateAfterUpdate(
  stored: Omit<Profile, "id">,
  updates: ProfileUpdates
): BirthEstimate | undefined {
  const estimate = stored.birthEstimate;
  if (!estimate) return undefined;
  const changed = (field: "birthDate" | "birthTime" | "timeUnknown" | "lat" | "lng") =>
    updates[field] !== undefined && updates[field] !== stored[field];
  const timeKept = !changed("birthDate") && !changed("birthTime") && !changed("timeUnknown");
  const placeKept = !changed("lat") && !changed("lng");
  return birthEstimateWith(
    timeKept ? estimate.timeAccuracyMinutes : undefined,
    placeKept ? estimate.placeAccuracyKm : undefined
  );
}

/**
 * Create a new profile document with auto-generated ID.
 * Sets createdAt and updatedAt to current ISO timestamp.
 */
export async function createProfile(
  payload: CreateProfilePayload
): Promise<Profile> {
  const now = new Date().toISOString();
  const profileData: Omit<Profile, "id"> = {
    ownerDeviceId: payload.ownerDeviceId,
    name: payload.name,
    birthDate: payload.birthDate,
    birthTime: payload.birthTime,
    timeUnknown: payload.timeUnknown,
    birthPlace: payload.birthPlace,
    lat: payload.lat,
    lng: payload.lng,
    timezone: payload.timezone as string, // Guaranteed by createProfile API (auto-resolved from coords if not provided)
    createdAt: now,
    updatedAt: now,
  };

  if (payload.ownerUid) {
    profileData.ownerUid = payload.ownerUid;
  }
  if (payload.relocationEnabled !== undefined) {
    profileData.relocationEnabled = payload.relocationEnabled;
  }
  if (payload.currentPlace !== undefined) {
    profileData.currentPlace = payload.currentPlace;
  }
  if (payload.currentLat !== undefined) {
    profileData.currentLat = payload.currentLat;
  }
  if (payload.currentLng !== undefined) {
    profileData.currentLng = payload.currentLng;
  }
  const birthEstimate = payload.birthEstimate
    ? birthEstimateWith(payload.birthEstimate.timeAccuracyMinutes, payload.birthEstimate.placeAccuracyKm)
    : undefined;
  if (birthEstimate) {
    profileData.birthEstimate = birthEstimate;
  }

  const docRef = await getCollection().add(profileData);

  return {
    id: docRef.id,
    ...profileData,
  };
}

/**
 * Fetch a profile by document ID.
 * Returns Profile or null if not found.
 */
export async function getProfileById(id: string): Promise<Profile | null> {
  const doc = await getCollection().doc(id).get();

  if (!doc.exists) {
    return null;
  }

  const data = doc.data() as Omit<Profile, "id">;
  return {
    id: doc.id,
    ...data,
  };
}

/**
 * Query profiles owned by a specific device.
 * Returns array ordered by createdAt descending (newest first).
 */
export async function listProfilesByOwner(
  ownerDeviceId: string
): Promise<Profile[]> {
  const snapshot = await getCollection()
    .where("ownerDeviceId", "==", ownerDeviceId)
    .orderBy("createdAt", "desc")
    .get();

  return snapshot.docs
    .map((doc) => {
      const data = doc.data() as Omit<Profile, "id">;
      return { id: doc.id, ...data };
    })
    // A profile claimed by an account is no longer visible via the device id.
    .filter((p) => !p.ownerUid);
}

/**
 * Query profiles owned by an account (uid), newest first.
 */
export async function listProfilesByUid(uid: string): Promise<Profile[]> {
  const snapshot = await getCollection().where("ownerUid", "==", uid).get();
  return snapshot.docs
    .map((doc) => {
      const data = doc.data() as Omit<Profile, "id">;
      return { id: doc.id, ...data };
    })
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/**
 * Link all unclaimed profiles of a device to an account (first sign-in).
 * Returns the number of profiles claimed.
 */
export async function claimProfilesForUid(deviceId: string, uid: string): Promise<number> {
  const snapshot = await getCollection().where("ownerDeviceId", "==", deviceId).get();
  const batch = getFirestore().batch();
  let count = 0;
  snapshot.docs.forEach((doc) => {
    if (!doc.data().ownerUid) {
      batch.update(doc.ref, { ownerUid: uid });
      count += 1;
    }
  });
  if (count > 0) await batch.commit();
  return count;
}

/**
 * Update only provided fields on a profile document.
 * Always sets updatedAt to current timestamp.
 * Drops the part of a birth estimate the update makes no longer inferred (see birthEstimateAfterUpdate).
 * Throws if document doesn't exist.
 */
export async function updateProfile(
  id: string,
  updates: ProfileUpdates
): Promise<Profile> {
  const docRef = getCollection().doc(id);
  const doc = await docRef.get();

  if (!doc.exists) {
    throw new Error(`Profile with id "${id}" not found`);
  }

  const updateData: Record<string, unknown> = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  // Written only when the update drops part of it: an update of other fields leaves the estimate alone.
  const stored = doc.data() as Omit<Profile, "id">;
  if (stored.birthEstimate) {
    const kept = birthEstimateAfterUpdate(stored, updates);
    if (
      kept?.timeAccuracyMinutes !== stored.birthEstimate.timeAccuracyMinutes ||
      kept?.placeAccuracyKm !== stored.birthEstimate.placeAccuracyKm
    ) {
      updateData.birthEstimate = kept ?? FieldValue.delete();
    }
  }

  await docRef.update(updateData);

  // Re-fetch to return the full updated Profile
  const updated = await docRef.get();
  const data = updated.data() as Omit<Profile, "id">;
  return {
    id: updated.id,
    ...data,
  };
}

/**
 * Delete a profile document by ID.
 * Idempotent — no error if already deleted.
 */
export async function deleteProfile(id: string): Promise<void> {
  await getCollection().doc(id).delete();
}
