import { HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { getFirestore } from "firebase-admin/firestore";

/** A change the owner makes to a Personal Astrologer subscription. */
export type SubscriptionAction = "cancel" | "pause" | "resume";

/** The fields of a Stripe subscription that show whether a change took effect. */
export interface ProviderSubscription {
  cancel_at_period_end: boolean;
  /** Unix seconds. For a cancel at period end, the time of the latest cancel request. */
  canceled_at: number | null;
  pause_collection: object | null;
}

/** What a change asks Stripe to update on the subscription; `""` clears the pause. */
type ProviderRequest = { cancel_at_period_end: true } | { pause_collection: { behavior: "void" } | "" };

/** The part of the Stripe subscriptions API a change uses. */
export interface SubscriptionProvider {
  update(id: string, params: ProviderRequest): Promise<ProviderSubscription>;
  retrieve(id: string): Promise<ProviderSubscription>;
}

/** The fields of a `subscriptions/{profileId}` document a change reads. */
interface SubscriptionRecord {
  providerRef?: string | null;
  status?: string;
  canceledAt?: string | null;
}

/** What each action asks Stripe for. A cancel is at period end: access (and dossier/✦) stays until then. */
const REQUESTS: Record<SubscriptionAction, ProviderRequest> = {
  cancel: { cancel_at_period_end: true },
  pause: { pause_collection: { behavior: "void" } },
  resume: { pause_collection: "" },
};

/** Whether the Stripe subscription shows the change. */
function providerShows(action: SubscriptionAction, sub: ProviderSubscription): boolean {
  if (action === "cancel") return sub.cancel_at_period_end === true;
  return action === "pause" ? sub.pause_collection != null : sub.pause_collection == null;
}

/** Whether the record already shows the change, so that doing it again changes nothing. */
function recordShows(action: SubscriptionAction, doc: SubscriptionRecord): boolean {
  if (action === "cancel") return Boolean(doc.canceledAt);
  return doc.status === (action === "pause" ? "paused" : "active");
}

/**
 * The fields that record a confirmed change; `confirmed` is null for a subscription that exists only here.
 * A cancel keeps Stripe's cancel time, a pause makes the scheduler skip the subscription (it only writes letters
 * for active ones), and a resume asks for the next letter right away.
 */
function recordedChange(action: SubscriptionAction, confirmed: ProviderSubscription | null, now: Date): Record<string, string> {
  const nowISO = now.toISOString();
  switch (action) {
    case "cancel": {
      const canceledAt = confirmed?.canceled_at ? new Date(confirmed.canceled_at * 1000).toISOString() : nowISO;
      return { canceledAt, updatedAt: nowISO };
    }
    case "pause":
      return { status: "paused", updatedAt: nowISO };
    case "resume":
      return { status: "active", nextLetterAt: nowISO, updatedAt: nowISO };
  }
}

const VERBS: Record<SubscriptionAction, { present: string; past: string }> = {
  cancel: { present: "cancel", past: "cancelled" },
  pause: { present: "pause", past: "paused" },
  resume: { present: "resume", past: "resumed" },
};

/**
 * Whether Stripe answered with a client error (invalid request, permission, rate limit...): the request was refused
 * and changed nothing. Any other failure (timeout, dropped connection, 5xx) leaves the outcome unknown.
 */
function isRefusal(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * Asks Stripe for the change and returns the subscription that confirms it. A refusal fails at once. When the outcome
 * is unknown the request may or may not have reached Stripe, so the subscription is read back: the change counts only
 * if Stripe shows it. Either way a failure leaves the record as it was, and the owner can simply try again.
 */
async function confirmWithProvider(
  provider: SubscriptionProvider,
  providerRef: string,
  action: SubscriptionAction,
  profileId: string,
): Promise<ProviderSubscription> {
  const unconfirmed = () =>
    new HttpsError(
      "unavailable",
      `The payment provider could not confirm that the subscription was ${VERBS[action].past}. Please try again in a moment.`,
    );
  let sub: ProviderSubscription;
  try {
    sub = await provider.update(providerRef, REQUESTS[action]);
  } catch (error) {
    if (isRefusal(error)) {
      logger.error("subscription change refused by stripe", { profileId, action, error: (error as Error).message });
      throw new HttpsError(
        "failed-precondition",
        `The payment provider declined to ${VERBS[action].present} the subscription, so nothing has changed.`,
      );
    }
    logger.warn("subscription change outcome unknown, checking with stripe", { profileId, action, error: (error as Error).message });
    try {
      sub = await provider.retrieve(providerRef);
    } catch (retrieveError) {
      logger.error("subscription change could not be checked with stripe", {
        profileId,
        action,
        error: (retrieveError as Error).message,
      });
      throw unconfirmed();
    }
  }
  if (!providerShows(action, sub)) {
    logger.error("stripe does not show the subscription change", { profileId, action });
    throw unconfirmed();
  }
  return sub;
}

/**
 * Cancels, pauses or resumes a profile's subscription. A Stripe-backed subscription changes here only once Stripe
 * has confirmed the change, and with what Stripe confirmed; one without a Stripe subscription (no providerRef, or
 * the emulator's "mock") changes here only. Doing the same action twice is safe: a subscription that already shows
 * the change is left as it is, so a repeated cancel keeps its first cancel date and a repeated resume does not ask
 * for another immediate letter. `provider` is only called for a Stripe-backed subscription.
 */
export async function changeSubscription(
  profileId: string,
  action: SubscriptionAction,
  provider: () => SubscriptionProvider,
): Promise<void> {
  const db = getFirestore();
  const ref = db.collection("subscriptions").doc(profileId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "No subscription");
  const doc = snap.data() as SubscriptionRecord;
  if (recordShows(action, doc)) return;

  const confirmed =
    doc.providerRef && doc.providerRef !== "mock"
      ? await confirmWithProvider(provider(), doc.providerRef, action, profileId)
      : null;

  // Recorded against the current record: a concurrent call for the same change may have recorded it meanwhile.
  await db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (!current.exists) throw new HttpsError("not-found", "No subscription");
    if (recordShows(action, current.data() as SubscriptionRecord)) return;
    tx.set(ref, recordedChange(action, confirmed, new Date()), { merge: true });
  });
}
