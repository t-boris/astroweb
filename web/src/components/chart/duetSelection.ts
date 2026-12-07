/**
 * Pure profile-selection helpers for the two-chart duet studio (REQ-002, DEC-003)
 * and the Compatibility saved-profile picker (DEC-006).
 */
import type { Profile } from "@/types";

export interface DuetProfilePair {
  profileAId: string | null;
  profileBId: string | null;
}

export interface PartnerFormFields {
  name: string;
  birthDate: string;
  birthTime: string;
  timeUnknown: boolean;
  birthPlace: string;
  lat: number;
  lng: number;
}

/** Accessible non-archived saved profiles, deduplicated by id while preserving order. */
export function eligibleSavedProfiles(profiles: readonly Profile[]): Profile[] {
  const seen = new Set<string>();
  const eligible: Profile[] = [];
  for (const profile of profiles) {
    if (profile.archived || seen.has(profile.id)) continue;
    seen.add(profile.id);
    eligible.push(profile);
  }
  return eligible;
}

/** A duet requires at least two distinct accessible non-archived saved profiles (DEC-003). */
export function canStartDuet(profiles: readonly Profile[]): boolean {
  return eligibleSavedProfiles(profiles).length >= 2;
}

/**
 * Default duet pairing: selects `currentProfileId` (if eligible, else the first eligible profile) as A,
 * and the first distinct eligible profile as B. Returns `profileBId: null` when fewer than two exist.
 */
export function defaultDuetPair(
  profiles: readonly Profile[],
  currentProfileId: string,
): DuetProfilePair {
  const eligible = eligibleSavedProfiles(profiles);
  if (eligible.length === 0) {
    return { profileAId: null, profileBId: null };
  }
  const profileA = eligible.find((p) => p.id === currentProfileId) ?? eligible[0];
  const profileB = eligible.find((p) => p.id !== profileA.id) ?? null;
  return {
    profileAId: profileA.id,
    profileBId: profileB ? profileB.id : null,
  };
}

/**
 * True iff both IDs refer to accessible non-archived saved profiles and are strictly distinct
 * (REQ-002 AC #1 & #2).
 */
export function isValidDuetPair(
  profiles: readonly Profile[],
  profileAId: string | null,
  profileBId: string | null,
): boolean {
  if (!profileAId || !profileBId || profileAId === profileBId) return false;
  const ids = new Set(eligibleSavedProfiles(profiles).map((p) => p.id));
  return ids.has(profileAId) && ids.has(profileBId);
}

/**
 * Update slot A or B to `nextId` while guaranteeing two identical profiles can never be selected
 * simultaneously. Picking the profile currently in the opposite slot cleanly swaps the two slots;
 * unknown or archived IDs are ignored.
 */
export function resolveDistinctPartnerSelection(
  profiles: readonly Profile[],
  slot: "A" | "B",
  nextId: string,
  currentA: string | null,
  currentB: string | null,
): DuetProfilePair {
  const eligible = eligibleSavedProfiles(profiles);
  const ids = new Set(eligible.map((p) => p.id));

  if (!ids.has(nextId)) {
    return { profileAId: currentA, profileBId: currentB };
  }

  if (eligible.length < 2) {
    return {
      profileAId: slot === "A" ? nextId : currentA && ids.has(currentA) ? currentA : eligible[0].id,
      profileBId: null,
    };
  }

  if (slot === "A") {
    if (nextId === currentB) {
      const swappedB =
        currentA && ids.has(currentA) && currentA !== nextId
          ? currentA
          : (eligible.find((p) => p.id !== nextId)?.id ?? null);
      return { profileAId: nextId, profileBId: swappedB };
    }
    const keptB =
      currentB && ids.has(currentB)
        ? currentB
        : (eligible.find((p) => p.id !== nextId)?.id ?? null);
    return { profileAId: nextId, profileBId: keptB };
  }

  if (nextId === currentA) {
    const swappedA =
      currentB && ids.has(currentB) && currentB !== nextId
        ? currentB
        : (eligible.find((p) => p.id !== nextId)?.id ?? null);
    return { profileAId: swappedA, profileBId: nextId };
  }
  const keptA =
    currentA && ids.has(currentA)
      ? currentA
      : (eligible.find((p) => p.id !== nextId)?.id ?? null);
  return { profileAId: keptA, profileBId: nextId };
}

/** Non-archived saved profiles other than the currently open profile (Compatibility DEC-006). */
export function compatiblePartnerProfiles(
  profiles: readonly Profile[],
  currentProfileId: string,
): Profile[] {
  return eligibleSavedProfiles(profiles).filter((p) => p.id !== currentProfileId);
}

/** Map a saved profile into the Compatibility partner form fields (DEC-006). */
export function profileToPartnerFields(profile: Profile): PartnerFormFields {
  const timeUnknown = profile.timeUnknown || !profile.birthTime;
  return {
    name: profile.name,
    birthDate: profile.birthDate,
    birthTime: timeUnknown ? "" : (profile.birthTime ?? ""),
    timeUnknown,
    birthPlace: profile.birthPlace,
    lat: profile.lat,
    lng: profile.lng,
  };
}
