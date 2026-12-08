import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import type { CheckoutAnalytics } from "@/lib/analytics";

import { priceCents, type Cadence } from "../../../functions/src/services/pricing";

export type { Cadence };

export interface Subscription {
  profileId: string;
  status: "active" | "paused" | "past_due" | "canceled";
  cadence: Cadence;
  billingPeriod: "monthly" | "annual";
  channels: { inApp: boolean; email: boolean };
  /** Custom letter recipients; empty = the account email. */
  recipientEmails?: string[];
  currentPeriodEnd: string;
  nextLetterAt: string;
  canceledAt: string | null;
  astrologerName: string;
}

export async function getAstrologerStatus(profileId: string): Promise<Subscription | null> {
  const fn = httpsCallable<{ profileId: string }, { subscription: Subscription | null }>(functions, "getAstrologerStatus");
  return (await fn({ profileId })).data.subscription;
}

export async function subscribeAstrologer(input: {
  profileId: string;
  cadence: Cadence;
  billingPeriod: "monthly" | "annual";
  channels: { email: boolean };
  /** Comma-separated custom recipients; empty = the account email. */
  recipientEmails?: string;
  astrologerName: string;
  /** Analytics consent + GA client_id at checkout time (REQ-002, DEC-007). */
  analytics?: CheckoutAnalytics;
}): Promise<string> {
  const fn = httpsCallable<typeof input, { url: string }>(functions, "subscribeAstrologer");
  return (await fn(input)).data.url;
}

export async function setSubscriptionChannels(input: {
  profileId: string;
  channels: { email: boolean };
  recipientEmails?: string;
}): Promise<void> {
  await httpsCallable(functions, "setSubscriptionChannels")(input);
}

export async function cancelSubscription(profileId: string): Promise<void> {
  await httpsCallable(functions, "cancelSubscription")({ profileId });
}
export async function pauseSubscription(profileId: string): Promise<void> {
  await httpsCallable(functions, "pauseSubscription")({ profileId });
}
export async function resumeSubscription(profileId: string): Promise<void> {
  await httpsCallable(functions, "resumeSubscription")({ profileId });
}

export function monthlyPriceUsd(cadence: Cadence): number {
  return priceCents(cadence, "monthly") / 100;
}

export function annualPriceUsd(cadence: Cadence): number {
  return priceCents(cadence, "annual") / 100;
}

/** Daily annual pricing is independent of the monthly rate and must not display free-month labels (REQ-004). */
export function showAnnualFreeMonthsLabel(cadence: Cadence): boolean {
  return cadence !== "daily";
}
