import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { UPDATABLE_PROFILE_FIELDS, validateUpdateProfilePayload } from "../validation/profile";
import * as profileService from "../services/profile";
import { getTimezoneFromCoords } from "../utils/timezone";
import { ownerCtx, ownsProfile } from "../services/owner";

export const updateProfile = onCall(async (request) => {
  const { data } = request;

  // Validate profileId
  if (
    typeof data?.profileId !== "string" ||
    data.profileId.trim().length === 0
  ) {
    throw new HttpsError("invalid-argument", "profileId is required");
  }

  // Validate update payload
  const errors = validateUpdateProfilePayload(data);
  if (errors.length > 0) {
    throw new HttpsError("invalid-argument", errors[0].message);
  }

  logger.info("updateProfile called", { profileId: data.profileId });

  try {
    // Ownership check: fetch profile first
    const existing = await profileService.getProfileById(data.profileId);

    if (!existing) {
      throw new HttpsError("not-found", "Profile not found");
    }

    if (!ownsProfile(existing, ownerCtx(request))) {
      throw new HttpsError("permission-denied", "Access denied");
    }

    // Only the validated updatable fields are written: never the owner, the id, or the birth estimate (set on
    // creation only; the service drops what this update makes no longer inferred).
    const profileId: string = data.profileId;
    // The values were validated above (validateUpdateProfilePayload), so they have the fields' types.
    const updateFields: profileService.ProfileUpdates = {};
    for (const field of UPDATABLE_PROFILE_FIELDS) {
      if (data[field] !== undefined) (updateFields as Record<string, unknown>)[field] = data[field];
    }

    // Re-resolve timezone when coordinates change and timezone not explicitly provided
    if (
      (updateFields.lat !== undefined || updateFields.lng !== undefined) &&
      updateFields.timezone === undefined
    ) {
      const lat = updateFields.lat ?? existing.lat;
      const lng = updateFields.lng ?? existing.lng;
      updateFields.timezone = getTimezoneFromCoords(lat, lng);
    }

    const updated = await profileService.updateProfile(
      profileId,
      updateFields
    );
    return updated;
  } catch (error) {
    if (error instanceof HttpsError) {
      throw error;
    }
    logger.error("updateProfile failed", { profileId: data.profileId, error: (error as Error).message });
    throw new HttpsError("internal", "An unexpected error occurred");
  }
});
