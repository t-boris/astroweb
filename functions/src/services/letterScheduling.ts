import { logger } from "firebase-functions/v2";
import {
  getFirestore,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { cancellationTookEffect, type LifecycleDoc } from "./subscriptionLifecycle";
import { advance } from "./astrologer";

const MINUTE = 60_000;

/**
 * Delay before the next attempt of a letter cycle once attempt n has failed (index n - 1), counted from the tick that
 * queued attempt n. The scheduler runs every 15 minutes, so a retry starts on the tick that comes one delay after the
 * previous attempt's: about +15 min, +1 h and +4 h.
 */
export const LETTER_RETRY_DELAYS_MS = [15 * MINUTE, 60 * MINUTE, 240 * MINUTE];

/** Attempts per letter cycle: the first one, then one per retry delay. */
export const MAX_LETTER_ATTEMPTS = LETTER_RETRY_DELAYS_MS.length + 1;

/**
 * How long an attempt may stay queued or running before it counts as failed. Well above the worker's 300 s
 * timeout, so only an attempt whose worker died (or whose trigger never ran) gets there.
 */
export const LETTER_ATTEMPT_LEASE_MS = 15 * MINUTE;

/**
 * How early a tick may act on a job's `retryAt`. Ticks are 15 minutes apart but none starts exactly on time, so a
 * retry that falls due at a tick must not wait for the next one because that tick started a few seconds early.
 */
export const LETTER_TICK_TOLERANCE_MS = 2 * MINUTE;

/** Status of a letter cycle job. completed, exhausted and skipped are final (an exhausted one can be reset). */
export type LetterJobStatus = "queued" | "running" | "completed" | "failed" | "exhausted" | "skipped";

/**
 * `letterJobs/{profileId}__{windowStart}`: one letter cycle of a subscription. Creating it starts attempt 1. The
 * worker runs on document creation, so a retry creates a trigger document `{jobId}__retry-{time}` whose `retryOf`
 * names the job. Every attempt resumes from the steps already done: the letter is `letters/{profileId}/items/{jobId}`,
 * `starGrantedAt` commits with the wallet credit and `advancedAt` with the schedule change.
 */
export interface LetterJob {
  profileId: string;
  ownerUid: string;
  cadence: string;
  windowStart: string;
  windowEnd: string;
  status: LetterJobStatus;
  /** Attempts started since the job was created (or reset): counted when an attempt is queued. */
  attempts: number;
  /** When the current attempt was queued: its retry delay counts from then. Jobs written before retries have none. */
  queuedAt?: string;
  /**
   * While the job is unfinished, when the scheduler acts on it: the end of the lease of a queued or running attempt,
   * or the end of the delay of a failed one. Null once the job is finished. Jobs written before retries existed
   * have none.
   */
  retryAt?: string | null;
  createdAt: string;
  startedAt?: string;
  error?: string;
  skipReason?: string;
  exhaustedAt?: string;
  starGrantedAt?: string;
  advancedAt?: string;
}

/** The fields of a subscription that a letter cycle is created from. */
export interface ScheduledSubscription {
  ownerUid: string;
  cadence: string;
  nextLetterAt: string;
}

/** What one scheduler tick did. */
export interface ScheduleResult {
  due: number;
  enqueued: number;
  /** Subscriptions whose cancel has taken effect: closed instead of getting another letter (due or not). */
  closed: number;
  /** Attempts queued for cycles that already had a job: retries, and cycles re-run after a reset. */
  retried: number;
}

const plus = (now: Date, ms: number) => new Date(now.getTime() + ms).toISOString();
const jobsCol = () => getFirestore().collection("letterJobs");
const subscriptionRef = (profileId: string) => getFirestore().collection("subscriptions").doc(profileId);

/** The id of the job (and of its letter) for the cycle of a subscription that starts at `windowStart`. */
export function letterJobId(profileId: string, windowStart: string): string {
  return `${profileId}__${windowStart.replace(/[:.]/g, "-")}`;
}

/** Delay before the attempt that follows attempt `attempts`. */
function retryDelayMs(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1), LETTER_RETRY_DELAYS_MS.length) - 1;
  return LETTER_RETRY_DELAYS_MS[index];
}

/**
 * Creates the job of the subscription's current cycle, which starts its first attempt. Returns false when it could
 * not be created: create() fails when the job already exists, and that deterministic id is what keeps the scheduler
 * ticks and the first letter after hiring from queueing one cycle twice (any other failure is retried next tick).
 */
export async function createLetterJob(profileId: string, sub: ScheduledSubscription, now: Date): Promise<boolean> {
  const nowISO = now.toISOString();
  const job: LetterJob = {
    profileId,
    ownerUid: sub.ownerUid,
    cadence: sub.cadence,
    windowStart: sub.nextLetterAt,
    windowEnd: nowISO,
    status: "queued",
    attempts: 1,
    queuedAt: nowISO,
    retryAt: plus(now, LETTER_ATTEMPT_LEASE_MS),
    createdAt: nowISO,
  };
  try {
    await jobsCol().doc(letterJobId(profileId, sub.nextLetterAt)).create(job);
    return true;
  } catch {
    return false;
  }
}

/**
 * The first cycle after `nowISO`, counted in cadences from `windowStart`: the next one, or a later one when the
 * schedule fell behind (a subscription active again after days past due, a job stuck before retries existed), so
 * the missed cycles are skipped instead of each sending a letter on the following ticks.
 */
function nextCycleAfter(windowStart: string, cadence: string, nowISO: string): string {
  let next = advance(windowStart, cadence);
  while (next <= nowISO) next = advance(next, cadence);
  return next;
}

/**
 * Moves the subscription from the job's cycle to the first cycle after now (see nextCycleAfter), unless the job
 * already did, or the schedule no longer points at this cycle (a resume restarted it). Returns the marker to write on
 * the job in the same transaction, so a cycle moves the schedule at most once whatever happens to its attempts.
 */
function advanceInTx(tx: Transaction, job: LetterJob, subSnap: DocumentSnapshot, nowISO: string): Partial<LetterJob> {
  if (job.advancedAt) return {};
  const sub = subSnap.data() as { nextLetterAt?: string } | undefined;
  if (sub?.nextLetterAt === job.windowStart) {
    tx.update(subSnap.ref, { nextLetterAt: nextCycleAfter(job.windowStart, job.cadence, nowISO), updatedAt: nowISO });
  }
  return { advancedAt: nowISO };
}

/**
 * Records a failed attempt: the job waits for its next attempt, due one delay after the tick that queued this one
 * (not after the failure, which comes later, so the retry keeps to its tick), or after the last attempt it is
 * exhausted, which moves the schedule on to the next cycle with no letter and no star so that later letters keep coming.
 */
function failAttemptInTx(
  tx: Transaction,
  jobRef: DocumentReference,
  job: LetterJob,
  subSnap: DocumentSnapshot,
  error: string,
  now: Date,
): "failed" | "exhausted" {
  const nowISO = now.toISOString();
  if (job.attempts >= MAX_LETTER_ATTEMPTS) {
    tx.update(jobRef, { status: "exhausted", error, retryAt: null, exhaustedAt: nowISO, ...advanceInTx(tx, job, subSnap, nowISO) });
    return "exhausted";
  }
  const queuedAt = new Date(job.queuedAt ?? job.createdAt);
  tx.update(jobRef, { status: "failed", error, retryAt: plus(queuedAt, retryDelayMs(job.attempts)) });
  return "failed";
}

/** Queues the next attempt: the job's own update and the document that triggers the worker commit together. */
function startAttemptInTx(tx: Transaction, jobRef: DocumentReference, job: LetterJob, now: Date): void {
  const nowISO = now.toISOString();
  const attempt = job.attempts + 1;
  tx.update(jobRef, { status: "queued", attempts: attempt, queuedAt: nowISO, retryAt: plus(now, LETTER_ATTEMPT_LEASE_MS) });
  tx.create(jobsCol().doc(`${jobRef.id}__retry-${nowISO.replace(/[:.]/g, "-")}`), {
    retryOf: jobRef.id,
    attempt,
    createdAt: nowISO,
  });
}

/** The error log of an exhausted cycle: the alert that a subscriber missed a letter. */
function alertExhausted(jobRef: DocumentReference, job: LetterJob, error: string): void {
  logger.error("letter cycle exhausted its retries: no letter, schedule moved to the next cycle", {
    jobId: jobRef.id,
    profileId: job.profileId,
    windowStart: job.windowStart,
    attempts: job.attempts,
    error,
  });
}

/**
 * The scheduler's part of the retries, run on an existing job in one transaction so that ticks never double an
 * attempt:
 * - a failed job whose delay is over queues its next attempt;
 * - an attempt still queued or running after its lease (the worker died, or its trigger never ran) counts as failed;
 * - an exhausted job whose `attempts` was reset to 0 runs its cycle again;
 * - a finished job that still has a `retryAt` (see below) gets it cleared.
 * A job written before retries existed has no `retryAt`: it is due a lease after its creation, so a subscription that
 * a failed job of that time left stuck recovers.
 *
 * Manual re-run of an exhausted cycle (one field): set `attempts` to 0 on its `letterJobs/{profileId}__{windowStart}`
 * document. The next tick queues it again with a full set of attempts; the re-run writes the missed letter and its
 * star, and leaves the schedule alone because the exhaustion already moved it (`advancedAt`).
 */
export async function retryLetterJob(jobRef: DocumentReference, now: Date): Promise<"started" | "failed" | "exhausted" | null> {
  const dueBy = plus(now, LETTER_TICK_TOLERANCE_MS);
  const timedOut = "the attempt did not finish within its lease";
  const { job, outcome } = await getFirestore().runTransaction(async (tx) => {
    const job = (await tx.get(jobRef)).data() as LetterJob | undefined;
    if (!job) return { job, outcome: null };
    const dueAt = job.retryAt ?? plus(new Date(job.createdAt), LETTER_ATTEMPT_LEASE_MS);
    const fail = async (error: string) =>
      failAttemptInTx(tx, jobRef, job, await tx.get(subscriptionRef(job.profileId)), error, now);
    switch (job.status) {
      case "exhausted":
        if (job.attempts !== 0) return { job, outcome: null };
        startAttemptInTx(tx, jobRef, job, now);
        return { job, outcome: "started" as const };
      case "failed":
        if (dueAt > dueBy) return { job, outcome: null };
        if (job.attempts >= MAX_LETTER_ATTEMPTS) return { job, outcome: await fail(job.error ?? timedOut) };
        startAttemptInTx(tx, jobRef, job, now);
        return { job, outcome: "started" as const };
      case "queued":
      case "running":
        if (dueAt > dueBy) return { job, outcome: null };
        return { job, outcome: await fail(timedOut) };
      default:
        // A finished job keeps no retryAt. One can still have it when the previous worker version (which never
        // clears it) completed a job this version queued, during a deploy: clear it, or every tick would fetch it.
        if (job.retryAt != null) tx.update(jobRef, { retryAt: null });
        return { job, outcome: null };
    }
  });
  if (!job || !outcome) return outcome;
  if (outcome === "exhausted") alertExhausted(jobRef, job, job.error ?? timedOut);
  else if (outcome === "failed") logger.warn("letter attempt timed out", { jobId: jobRef.id, attempts: job.attempts });
  else logger.info("letter attempt queued", { jobId: jobRef.id, attempt: job.attempts + 1 });
  return outcome;
}

/**
 * Why the subscription no longer gets the letter of this cycle, if it does not: it is gone, not active (paused or
 * past due), its cancel took effect, or its schedule moved past the cycle (a resume restarts it).
 */
function skipReason(job: LetterJob, subSnap: DocumentSnapshot, now: Date): string | null {
  const sub = subSnap.data() as (LifecycleDoc & { status?: string; nextLetterAt?: string }) | undefined;
  if (!sub) return "subscription not found";
  if (sub.status !== "active") return `subscription is ${sub.status ?? "inactive"}`;
  if (cancellationTookEffect(sub, now)) return "subscription cancel took effect";
  if (!job.advancedAt && sub.nextLetterAt !== job.windowStart) return "the schedule moved past this cycle";
  return null;
}

/**
 * Takes the queued attempt for the worker. Returns the job, or null when there is nothing to run: the attempt is
 * already taken (a repeated event, or the scheduler counted it as failed), or the subscription no longer gets this
 * letter, in which case the cycle is skipped (and the schedule moved off it) with no letter and no star.
 */
export async function claimLetterAttempt(jobRef: DocumentReference, now: Date): Promise<LetterJob | null> {
  const nowISO = now.toISOString();
  const { claimed, skipped } = await getFirestore().runTransaction(async (tx) => {
    const job = (await tx.get(jobRef)).data() as LetterJob | undefined;
    if (!job || job.status !== "queued") return { claimed: null, skipped: null };
    const subSnap = await tx.get(subscriptionRef(job.profileId));
    const reason = skipReason(job, subSnap, now);
    if (reason) {
      tx.update(jobRef, { status: "skipped", skipReason: reason, retryAt: null, ...advanceInTx(tx, job, subSnap, nowISO) });
      return { claimed: null, skipped: { profileId: job.profileId, reason } };
    }
    const running = { status: "running" as const, startedAt: nowISO, retryAt: plus(now, LETTER_ATTEMPT_LEASE_MS) };
    tx.update(jobRef, running);
    return { claimed: { ...job, ...running }, skipped: null };
  });
  if (skipped) logger.info("letter cycle skipped", { jobId: jobRef.id, ...skipped });
  return claimed;
}

/**
 * The schedule step of a successful attempt (see advanceInTx). Returns the subscription, which the notifications
 * read, or null when it is gone.
 */
export async function advanceLetterSchedule(jobRef: DocumentReference, now: Date): Promise<Record<string, unknown> | null> {
  return getFirestore().runTransaction(async (tx) => {
    const job = (await tx.get(jobRef)).data() as LetterJob;
    const subSnap = await tx.get(subscriptionRef(job.profileId));
    const marker = advanceInTx(tx, job, subSnap, now.toISOString());
    if (marker.advancedAt) tx.update(jobRef, marker);
    return subSnap.exists ? (subSnap.data() as Record<string, unknown>) : null;
  });
}

/**
 * Records that the worker's attempt `attempt` failed (see failAttemptInTx). Ignored when that attempt is no longer
 * the job's current one, for example after the scheduler counted it as failed.
 */
export async function failLetterAttempt(jobRef: DocumentReference, attempt: number, error: string, now: Date): Promise<void> {
  const { job, outcome } = await getFirestore().runTransaction(async (tx) => {
    const job = (await tx.get(jobRef)).data() as LetterJob | undefined;
    if (!job || job.status !== "running" || job.attempts !== attempt) return { job, outcome: null };
    return { job, outcome: failAttemptInTx(tx, jobRef, job, await tx.get(subscriptionRef(job.profileId)), error, now) };
  });
  if (!job || !outcome) return;
  if (outcome === "exhausted") alertExhausted(jobRef, job, error);
  else logger.warn("letter attempt failed, will retry", { jobId: jobRef.id, profileId: job.profileId, attempt, error });
}

/**
 * Closes the subscriptions whose cancel has taken effect (cancelled, and the paid period is over) but that are
 * still marked active, whether or not a letter is due: the profile card, the account page and the profile list all
 * read the status, so one that stays "active" for days after the cancel shows a subscription that is over.
 * Status "canceled" is what the payment provider's own event would set.
 *
 * Returns the number closed. Needs the (status, canceledAt) index; the due-letter pass below checks the same rule,
 * so letters stay correct even while that index is still building.
 */
async function closeEndedCancellations(db: Firestore, now: Date): Promise<number> {
  const nowISO = now.toISOString();
  // `canceledAt > ""` matches every cancelled record (an ISO string) and none of the never-cancelled ones (null).
  const cancelled = await db
    .collection("subscriptions")
    .where("status", "==", "active")
    .where("canceledAt", ">", "")
    .limit(200)
    .get();

  let closed = 0;
  for (const doc of cancelled.docs) {
    if (!cancellationTookEffect(doc.data() as LifecycleDoc, now)) continue;
    try {
      await doc.ref.update({ status: "canceled", updatedAt: nowISO });
      closed += 1;
    } catch (e) {
      logger.warn("scheduleLetters could not close a cancelled subscription", { profileId: doc.id, error: (e as Error).message });
    }
  }
  return closed;
}

/**
 * The jobs a tick may have to retry: those whose `retryAt` comes by `dueBy` (single-field range, no composite index),
 * and the exhausted ones reset to 0 attempts (equality filters only, served by the single-field indexes). Either
 * lookup failing leaves the other one working.
 */
async function jobsToRetry(db: Firestore, dueBy: string): Promise<string[]> {
  const jobs = db.collection("letterJobs");
  const lookups = [
    jobs.where("retryAt", "<=", dueBy).limit(200),
    jobs.where("status", "==", "exhausted").where("attempts", "==", 0).limit(200),
  ];
  const ids: string[] = [];
  for (const lookup of lookups) {
    try {
      ids.push(...(await lookup.get()).docs.map((d) => d.id));
    } catch (e) {
      logger.warn("scheduleLetters could not look for letter jobs to retry", { error: (e as Error).message });
    }
  }
  return ids;
}

/**
 * One scheduler tick: close the cancelled subscriptions whose paid period is over, then find the active
 * subscriptions whose next letter is due and enqueue an idempotent `letterJobs/{profileId__windowStartISO}` doc.
 * The deterministic id prevents duplicate jobs across ticks while a cycle is in progress; `nextLetterAt` only moves
 * on once the cycle is done (or skipped, or exhausted its retries). Last, the tick retries the unfinished cycles
 * whose time has come (see retryLetterJob).
 *
 * A subscription whose cancel has taken effect never gets a letter, even if the closing pass could not run.
 */
export async function enqueueDueLetters(now: Date = new Date()): Promise<ScheduleResult> {
  const db = getFirestore();
  const nowISO = now.toISOString();

  let swept = 0;
  try {
    swept = await closeEndedCancellations(db, now);
  } catch (e) {
    // Letters must not wait for the sweep (for example while its index is still being built).
    logger.warn("scheduleLetters could not look for ended cancellations", { error: (e as Error).message });
  }
  const due = await db
    .collection("subscriptions")
    .where("status", "==", "active")
    .where("nextLetterAt", "<=", nowISO)
    .limit(200)
    .get();

  const result: ScheduleResult = { due: due.docs.length, enqueued: 0, closed: swept, retried: 0 };
  // Jobs of due cycles that already exist: in progress, waiting for a retry, or failed before retries existed.
  const existing = new Set<string>();

  for (const doc of due.docs) {
    const sub = doc.data() as ScheduledSubscription & LifecycleDoc;

    if (cancellationTookEffect(sub, now)) {
      try {
        await doc.ref.update({ status: "canceled", updatedAt: nowISO });
        result.closed += 1;
      } catch (e) {
        logger.warn("scheduleLetters could not close a cancelled subscription", { profileId: doc.id, error: (e as Error).message });
      }
      continue;
    }

    if (await createLetterJob(doc.id, sub, now)) result.enqueued += 1;
    else existing.add(letterJobId(doc.id, sub.nextLetterAt));
  }

  for (const id of new Set([...existing, ...(await jobsToRetry(db, plus(now, LETTER_TICK_TOLERANCE_MS)))])) {
    try {
      if ((await retryLetterJob(db.collection("letterJobs").doc(id), now)) === "started") result.retried += 1;
    } catch (e) {
      logger.warn("scheduleLetters could not retry a letter job", { jobId: id, error: (e as Error).message });
    }
  }
  return result;
}
