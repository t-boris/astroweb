import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createFakeFirestore, type FakeFirestore } from "./helpers/fakeFirestore";

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeFirestore,
  update: null as unknown as Mock,
  retrieve: null as unknown as Mock,
  /** The options the Stripe client was created with. */
  config: null as unknown as { timeout?: number; maxNetworkRetries?: number } | null,
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => h.fake.db,
}));

/** Stripe test double: the subscriptions API is scripted per test, the error classes are Stripe's own. */
vi.mock("stripe", async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof import("stripe") }>();
  return {
    default: class MockStripe {
      static errors = actual.default.errors;
      constructor(_key: string, config: { timeout?: number; maxNetworkRetries?: number }) {
        h.config = config;
      }
      subscriptions = {
        update: (...a: unknown[]) => h.update(...a),
        retrieve: (...a: unknown[]) => h.retrieve(...a),
      };
    },
  };
});

import Stripe from "stripe";
import { cancelSubscription, pauseSubscription, resumeSubscription } from "../api/astrologerSubscription";
import { STRIPE_MAX_NETWORK_RETRIES, STRIPE_REQUEST_TIMEOUT_MS } from "../api/astrologerSubscription";

/**
 * Cancel, pause and resume must show what Stripe confirmed: a refused change is reported and changes nothing here,
 * an unknown outcome (timeout) is checked with Stripe before it is recorded, and doing the same action again is safe.
 */

const NOW = new Date("2026-12-07T10:00:00.000Z");
const SEEDED_AT = "2026-11-01T08:00:00.000Z";
const NEXT_LETTER = "2026-12-09T07:00:00.000Z";
const PERIOD_END = "2026-12-31T00:00:00.000Z";
/** The time Stripe records for a cancel request (its `canceled_at`), a little before our clock. */
const STRIPE_CANCELED_AT = "2026-12-07T09:59:58.000Z";
const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

type Callable = { run: (req: unknown) => Promise<unknown> };
const call = (fn: unknown) => (fn as Callable).run({ data: { profileId: "p1" }, auth: { uid: "u1" } });
/** The error a call fails with (fails the test when the call succeeds). */
const failure = async (fn: unknown) => {
  try {
    await call(fn);
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("expected the call to fail");
};

/** Seeds the owner's subscription; a field given as undefined is left out, as Firestore stores no undefined. */
function seedSubscription(extra: Record<string, unknown> = {}) {
  const doc: Record<string, unknown> = {
    profileId: "p1",
    ownerUid: "u1",
    status: "active",
    cadence: "daily",
    provider: "stripe",
    providerRef: "sub_123",
    currentPeriodEnd: PERIOD_END,
    nextLetterAt: NEXT_LETTER,
    pausedUntil: null,
    canceledAt: null,
    createdAt: SEEDED_AT,
    updatedAt: SEEDED_AT,
    ...extra,
  };
  h.fake.seed("subscriptions", "p1", Object.fromEntries(Object.entries(doc).filter(([, v]) => v !== undefined)));
  return { ...record() };
}
const record = () => h.fake.all("subscriptions").get("p1") as Record<string, unknown>;

/** A Stripe subscription as the pinned API version (2024-04-10) returns it. */
function stripeSub(fields: Record<string, unknown> = {}) {
  return {
    id: "sub_123",
    object: "subscription",
    status: "active",
    cancel_at_period_end: false,
    canceled_at: null,
    pause_collection: null,
    current_period_end: unix(PERIOD_END),
    ...fields,
  };
}
const CANCELLING = { cancel_at_period_end: true, canceled_at: unix(STRIPE_CANCELED_AT) };
const PAUSED = { pause_collection: { behavior: "void", resumes_at: null } };

/** Stripe answered with an error: the request was refused and changed nothing. */
const refused = () =>
  new Stripe.errors.StripeInvalidRequestError({
    type: "invalid_request_error",
    statusCode: 400,
    message: "This customer has no attached payment source or default payment method.",
  });
/** No answer from Stripe: the request may or may not have been applied. */
const timedOut = () =>
  new Stripe.errors.StripeConnectionError({ message: "Request aborted due to timeout being reached (80000ms)" });
/** Stripe failed while handling the request: its outcome is unknown too. */
const serverError = () =>
  new Stripe.errors.StripeAPIError({ type: "api_error", statusCode: 500, message: "An unknown error occurred" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  h.fake = createFakeFirestore();
  h.fake.seed("profiles", "p1", { ownerUid: "u1", ownerDeviceId: "d1", name: "A" });
  h.update = vi.fn().mockRejectedValue(new Error("unexpected update"));
  h.retrieve = vi.fn().mockRejectedValue(new Error("unexpected retrieve"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Stripe client", () => {
  it("gives up on Stripe early enough for the read-back after a timeout to run within the call's time limit", async () => {
    seedSubscription();
    h.update.mockResolvedValue(stripeSub(CANCELLING));

    await call(cancelSubscription);

    expect(h.config).toMatchObject({ timeout: STRIPE_REQUEST_TIMEOUT_MS, maxNetworkRetries: STRIPE_MAX_NETWORK_RETRIES });
    // The update and the read-back, each tried 1 + maxNetworkRetries times, must fit the callable's 60 s limit.
    const worstCaseMs = 2 * (1 + STRIPE_MAX_NETWORK_RETRIES) * STRIPE_REQUEST_TIMEOUT_MS;
    expect(worstCaseMs).toBeLessThan(60_000);
  });
});

describe("cancelSubscription", () => {
  it("reports Stripe's refusal and keeps the subscription as it was", async () => {
    const before = seedSubscription();
    h.update.mockRejectedValue(refused());

    const error = await failure(cancelSubscription);

    expect(error.code).toBe("failed-precondition");
    expect(error.message).toMatch(/payment provider/i);
    expect(h.update).toHaveBeenCalledWith("sub_123", { cancel_at_period_end: true });
    expect(h.retrieve).not.toHaveBeenCalled();
    expect(record()).toEqual(before);
  });

  it("records the cancel Stripe confirmed, with Stripe's cancel time", async () => {
    seedSubscription();
    h.update.mockResolvedValue(stripeSub(CANCELLING));

    await expect(call(cancelSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toMatchObject({ status: "active", canceledAt: STRIPE_CANCELED_AT, updatedAt: NOW.toISOString() });
  });

  it("after a timeout, records the cancel when Stripe shows it was applied", async () => {
    seedSubscription();
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockResolvedValue(stripeSub(CANCELLING));

    await expect(call(cancelSubscription)).resolves.toEqual({ ok: true });

    expect(h.retrieve).toHaveBeenCalledWith("sub_123");
    expect(record()).toMatchObject({ canceledAt: STRIPE_CANCELED_AT });
  });

  it("treats a Stripe server error as an unknown outcome and checks with Stripe", async () => {
    seedSubscription();
    h.update.mockRejectedValue(serverError());
    h.retrieve.mockResolvedValue(stripeSub(CANCELLING));

    await expect(call(cancelSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toMatchObject({ canceledAt: STRIPE_CANCELED_AT });
  });

  it("after a timeout, fails and keeps the subscription when Stripe shows no cancel", async () => {
    const before = seedSubscription();
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockResolvedValue(stripeSub());

    const error = await failure(cancelSubscription);

    expect(error.code).toBe("unavailable");
    expect(error.message).toMatch(/payment provider/i);
    expect(record()).toEqual(before);
  });

  it("after a timeout, fails and keeps the subscription when Stripe cannot be reached to check", async () => {
    const before = seedSubscription();
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockRejectedValue(timedOut());

    const error = await failure(cancelSubscription);

    expect(error.code).toBe("unavailable");
    expect(record()).toEqual(before);
  });

  it("can be retried after a failure, and a repeated cancel keeps the first cancel date", async () => {
    seedSubscription();
    h.update.mockRejectedValueOnce(refused()).mockResolvedValueOnce(stripeSub(CANCELLING));
    await failure(cancelSubscription);
    await expect(call(cancelSubscription)).resolves.toEqual({ ok: true });
    const cancelled = { ...record() };
    expect(cancelled.canceledAt).toBe(STRIPE_CANCELED_AT);

    // Stripe moves its canceled_at to the latest request; the record keeps the owner's first cancel.
    vi.setSystemTime(new Date(NOW.getTime() + 3_600_000));
    h.update.mockResolvedValue(stripeSub({ ...CANCELLING, canceled_at: unix("2026-12-07T11:00:00.000Z") }));
    await expect(call(cancelSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toEqual(cancelled);
    expect(h.update).toHaveBeenCalledTimes(2);
  });

  it("fails without touching the subscription when payments are not configured", async () => {
    const before = seedSubscription();
    delete process.env.STRIPE_SECRET_KEY;

    const error = await failure(cancelSubscription);

    expect(error.code).toBe("failed-precondition");
    expect(record()).toEqual(before);
  });
});

describe("pauseSubscription", () => {
  it("reports Stripe's refusal and keeps the subscription active", async () => {
    const before = seedSubscription();
    h.update.mockRejectedValue(refused());

    const error = await failure(pauseSubscription);

    expect(error.code).toBe("failed-precondition");
    expect(error.message).toMatch(/payment provider/i);
    expect(record()).toEqual(before);
  });

  it("records the pause Stripe confirmed", async () => {
    seedSubscription();
    h.update.mockResolvedValue(stripeSub(PAUSED));

    await expect(call(pauseSubscription)).resolves.toEqual({ ok: true });

    expect(h.update).toHaveBeenCalledWith("sub_123", { pause_collection: { behavior: "void" } });
    expect(record()).toMatchObject({ status: "paused", nextLetterAt: NEXT_LETTER, updatedAt: NOW.toISOString() });
  });

  it("after a timeout, records the pause when Stripe shows it was applied", async () => {
    seedSubscription();
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockResolvedValue(stripeSub(PAUSED));

    await expect(call(pauseSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toMatchObject({ status: "paused" });
  });

  it("after a timeout, fails and keeps the subscription active when Stripe shows no pause", async () => {
    const before = seedSubscription();
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockResolvedValue(stripeSub());

    const error = await failure(pauseSubscription);

    expect(error.code).toBe("unavailable");
    expect(record()).toEqual(before);
  });

  it("after a timeout, fails and keeps the subscription active when Stripe cannot be reached to check", async () => {
    const before = seedSubscription();
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockRejectedValue(serverError());

    const error = await failure(pauseSubscription);

    expect(error.code).toBe("unavailable");
    expect(record()).toEqual(before);
  });

  it("does nothing for a subscription that is already paused", async () => {
    const before = seedSubscription({ status: "paused" });
    h.update.mockResolvedValue(stripeSub(PAUSED));

    await expect(call(pauseSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toEqual(before);
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("resumeSubscription", () => {
  it("reports Stripe's refusal and keeps the subscription paused, with no letter scheduled", async () => {
    const before = seedSubscription({ status: "paused" });
    h.update.mockRejectedValue(refused());

    const error = await failure(resumeSubscription);

    expect(error.code).toBe("failed-precondition");
    expect(error.message).toMatch(/payment provider/i);
    expect(record()).toEqual(before);
  });

  it("records the resume Stripe confirmed and schedules the next letter now", async () => {
    seedSubscription({ status: "paused" });
    h.update.mockResolvedValue(stripeSub());

    await expect(call(resumeSubscription)).resolves.toEqual({ ok: true });

    expect(h.update).toHaveBeenCalledWith("sub_123", { pause_collection: "" });
    expect(record()).toMatchObject({ status: "active", nextLetterAt: NOW.toISOString(), updatedAt: NOW.toISOString() });
  });

  it("after a timeout, records the resume when Stripe shows collection is no longer paused", async () => {
    seedSubscription({ status: "paused" });
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockResolvedValue(stripeSub());

    await expect(call(resumeSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toMatchObject({ status: "active", nextLetterAt: NOW.toISOString() });
  });

  it("after a timeout, fails and keeps the subscription paused when Stripe still shows the pause", async () => {
    const before = seedSubscription({ status: "paused" });
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockResolvedValue(stripeSub(PAUSED));

    const error = await failure(resumeSubscription);

    expect(error.code).toBe("unavailable");
    expect(record()).toEqual(before);
  });

  it("after a timeout, fails and keeps the subscription paused when Stripe cannot be reached to check", async () => {
    const before = seedSubscription({ status: "paused" });
    h.update.mockRejectedValue(timedOut());
    h.retrieve.mockRejectedValue(timedOut());

    const error = await failure(resumeSubscription);

    expect(error.code).toBe("unavailable");
    expect(record()).toEqual(before);
  });

  it("a repeated resume does not schedule another immediate letter", async () => {
    seedSubscription({ status: "paused" });
    h.update.mockResolvedValue(stripeSub());
    await expect(call(resumeSubscription)).resolves.toEqual({ ok: true });
    const resumed = { ...record() };
    expect(resumed.nextLetterAt).toBe(NOW.toISOString());

    vi.setSystemTime(new Date(NOW.getTime() + 3_600_000));
    await expect(call(resumeSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toEqual(resumed);
    expect(h.update).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a subscription that is already active", async () => {
    const before = seedSubscription();
    h.update.mockResolvedValue(stripeSub());

    await expect(call(resumeSubscription)).resolves.toEqual({ ok: true });

    expect(record()).toEqual(before);
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("subscriptions without a Stripe subscription", () => {
  it.each([["mock"], [null], [undefined]])("are changed locally, without Stripe (providerRef %s)", async (providerRef) => {
    seedSubscription({ providerRef });
    delete process.env.STRIPE_SECRET_KEY;

    await expect(call(pauseSubscription)).resolves.toEqual({ ok: true });
    expect(record()).toMatchObject({ status: "paused" });

    await expect(call(resumeSubscription)).resolves.toEqual({ ok: true });
    expect(record()).toMatchObject({ status: "active", nextLetterAt: NOW.toISOString() });

    await expect(call(cancelSubscription)).resolves.toEqual({ ok: true });
    expect(record()).toMatchObject({ canceledAt: NOW.toISOString() });

    expect(h.update).not.toHaveBeenCalled();
    expect(h.retrieve).not.toHaveBeenCalled();
  });
});
