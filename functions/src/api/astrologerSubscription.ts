import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import Stripe from "stripe";
import { getFirestore } from "firebase-admin/firestore";
import * as profileService from "../services/profile";
import { ownsProfile } from "../services/owner";
import { requireUid } from "../services/astrologer";
import { parseRecipientEmails } from "../services/email";
import { changeSubscription } from "../services/subscriptionChanges";

async function authorize(request: CallableRequest): Promise<{ uid: string; profileId: string }> {
  const uid = requireUid(request);
  const profileId = request.data?.profileId;
  if (typeof profileId !== "string" || !profileId) throw new HttpsError("invalid-argument", "profileId is required");
  const profile = await profileService.getProfileById(profileId);
  if (!profile) throw new HttpsError("not-found", "Profile not found");
  if (!ownsProfile(profile, { uid, deviceId: null })) throw new HttpsError("permission-denied", "Access denied");
  return { uid, profileId };
}

function subRef(profileId: string) {
  return getFirestore().collection("subscriptions").doc(profileId);
}

/**
 * How long one Stripe request may take, and how often Stripe's client retries it (its retries reuse one idempotency
 * key, so they are safe). A change makes at most two requests (the update, then the read-back when its outcome is
 * unknown), so the worst case of about 2 × 2 × 10 s stays inside the callable's 60 s limit and the web client's
 * 70 s: Stripe's own defaults (80 s, 2 retries) would let the function be killed before the read-back ever runs.
 */
export const STRIPE_REQUEST_TIMEOUT_MS = 10_000;
export const STRIPE_MAX_NETWORK_RETRIES = 1;

function stripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || key === "mock") throw new HttpsError("failed-precondition", "Payments not available");
  return new Stripe(key, {
    apiVersion: "2024-04-10" as never,
    timeout: STRIPE_REQUEST_TIMEOUT_MS,
    maxNetworkRetries: STRIPE_MAX_NETWORK_RETRIES,
  });
}

export const getAstrologerStatus = onCall(async (request) => {
  const { profileId } = await authorize(request);
  const snap = await subRef(profileId).get();
  return { subscription: snap.exists ? snap.data() : null };
});

export const cancelSubscription = onCall({ secrets: ["STRIPE_SECRET_KEY"] }, async (request) => {
  const { profileId } = await authorize(request);
  await changeSubscription(profileId, "cancel", () => stripe().subscriptions);
  return { ok: true };
});

export const pauseSubscription = onCall({ secrets: ["STRIPE_SECRET_KEY"] }, async (request) => {
  const { profileId } = await authorize(request);
  await changeSubscription(profileId, "pause", () => stripe().subscriptions);
  return { ok: true };
});

export const resumeSubscription = onCall({ secrets: ["STRIPE_SECRET_KEY"] }, async (request) => {
  const { profileId } = await authorize(request);
  await changeSubscription(profileId, "resume", () => stripe().subscriptions);
  return { ok: true };
});

export const setSubscriptionChannels = onCall(async (request) => {
  const { profileId } = await authorize(request);
  // Push is a global per-user setting (Account page), not a per-subscription channel.
  const channels = {
    inApp: true,
    email: request.data?.channels?.email !== false,
  };
  const recipientEmails = parseRecipientEmails(request.data?.recipientEmails);
  await subRef(profileId).set(
    { channels, recipientEmails, updatedAt: new Date().toISOString() },
    { merge: true },
  );
  return { ok: true };
});
