import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import {
  computeDestinationMapForBirth,
  DestinationMapValidationError,
} from "../astro/destinationMap";
import { ownsProfile } from "../services/owner";
import * as profileService from "../services/profile";
import type { Profile } from "../types";
import type { DestinationMapRequest, DestinationMapResponse } from "../vendor/chart-core";

function extractDeviceId(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

async function resolveOwnedProfile(
  request: CallableRequest,
  profileIdRaw: unknown,
  ownerDeviceIdRaw: unknown,
): Promise<Profile> {
  if (typeof profileIdRaw !== "string" || profileIdRaw.trim().length === 0) {
    throw new HttpsError("invalid-argument", "profileId is required");
  }
  const profileId = profileIdRaw.trim();
  const profile = await profileService.getProfileById(profileId);
  if (!profile) {
    throw new HttpsError("not-found", "Profile not found");
  }

  const uid = (request.auth?.uid as string | undefined) ?? null;
  const deviceId = extractDeviceId(ownerDeviceIdRaw);
  if (!ownsProfile(profile, { uid, deviceId })) {
    throw new HttpsError("permission-denied", "Access denied");
  }
  return profile;
}

/**
 * getDestinationMap Cloud Function — computes authoritative Swiss Ephemeris
 * sky snapshots and birth-time uncertainty bounds for Relocation or Birthday
 * (Solar Return) Destination Map mode.
 */
export const getDestinationMap = onCall(
  { cors: true },
  async (request): Promise<DestinationMapResponse> => {
    const data = (request.data ?? {}) as Partial<DestinationMapRequest>;
    const isDemo = data.demo === true;

    if (data.mode !== "relocation" && data.mode !== "birthday") {
      throw new HttpsError("invalid-argument", "mode must be 'relocation' or 'birthday'");
    }

    try {
      let profile: Profile | null = null;
      if (!isDemo) {
        profile = await resolveOwnedProfile(request, data.profileId, data.ownerDeviceId);
      }

      return computeDestinationMapForBirth({
        demo: isDemo,
        profile,
        mode: data.mode,
        year: data.year,
        birthTimeInterval: data.birthTimeInterval,
      });
    } catch (error) {
      if (error instanceof HttpsError) {
        throw error;
      }
      if (error instanceof DestinationMapValidationError) {
        throw new HttpsError("invalid-argument", error.message);
      }
      logger.error("getDestinationMap failed", {
        profileId: data.profileId ?? null,
        demo: isDemo,
        mode: data.mode,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new HttpsError("internal", "Failed to compute destination map");
    }
  },
);

