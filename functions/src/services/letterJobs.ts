import { logger } from "firebase-functions/v2";
import { getFirestore, type DocumentReference } from "firebase-admin/firestore";
import { generateLetter, persistLetter, type LetterContent } from "./letterEngine";
import { advanceLetterSchedule, claimLetterAttempt, failLetterAttempt, type LetterJob } from "./letterScheduling";
import { grantInTx, walletKeyFromProfile } from "./wallet";
import { getProfileById } from "./profile";
import { sendLetterNotifications } from "./letterNotify";

/** What the notifications and the job record need of a cycle's letter, freshly generated or stored earlier. */
type CycleLetter = Pick<LetterContent, "html" | "teaserText" | "language" | "generatedAt"> & { costUsd: number };

/** Step 1: the cycle's letter, generated and stored once, under the job's id. */
async function ensureLetter(jobId: string, job: LetterJob): Promise<CycleLetter> {
  const stored = await getFirestore().collection("letters").doc(job.profileId).collection("items").doc(jobId).get();
  if (stored.exists) {
    const d = stored.data() as Pick<LetterContent, "html" | "teaserText" | "language" | "generatedAt" | "cost">;
    return { html: d.html, teaserText: d.teaserText, language: d.language, generatedAt: d.generatedAt, costUsd: d.cost?.usd ?? 0 };
  }
  const content = await generateLetter(job.profileId);
  await persistLetter(
    job.profileId,
    job.ownerUid,
    content,
    { cadence: job.cadence, windowStart: job.windowStart, windowEnd: job.windowEnd },
    jobId,
  );
  const { html, teaserText, language, generatedAt } = content;
  return { html, teaserText, language, generatedAt, costUsd: content.cost.usd };
}

/** Step 2: the subscription's +1 ✦ for the letter, credited once: the job's `starGrantedAt` commits with the credit. */
async function grantLetterStar(jobRef: DocumentReference, profileId: string): Promise<void> {
  const profile = await getProfileById(profileId);
  const key = profile && walletKeyFromProfile(profile);
  if (!key) {
    logger.warn("processLetterJob: the profile has no owner wallet, no star credited", { profileId });
    return;
  }
  await getFirestore().runTransaction(async (tx) => {
    const job = (await tx.get(jobRef)).data() as LetterJob | undefined;
    if (job?.starGrantedAt) return;
    await grantInTx(tx, key, 1);
    tx.update(jobRef, { starGrantedAt: new Date().toISOString() });
  });
}

/**
 * The letter generation worker: runs the attempt that the creation of `letterJobs/{docId}` starts, the cycle's job
 * itself or a retry document naming it in `retryOf`. Each step is idempotent, so an attempt resumes where an earlier
 * one stopped and a cycle gets one letter, one star and one schedule move however many attempts it takes:
 * 1. the letter, stored under the job's id (generated only when it is not there yet);
 * 2. the +1 ✦ (see grantLetterStar);
 * 3. the schedule, moved to the next cycle with the job's `advancedAt` (see advanceLetterSchedule);
 * 4. the push and email notifications, after which the job is completed.
 * Any error fails the attempt and the scheduler retries it later (see retryLetterJob): the star and the schedule
 * never move for a cycle whose letter was not written.
 */
export async function runLetterJob(docId: string, data: { retryOf?: unknown }): Promise<void> {
  const jobRef = getFirestore().collection("letterJobs").doc(typeof data.retryOf === "string" ? data.retryOf : docId);
  const job = await claimLetterAttempt(jobRef, new Date());
  if (!job) return;
  const { profileId, ownerUid } = job;

  try {
    const letter = await ensureLetter(jobRef.id, job);
    await grantLetterStar(jobRef, profileId);
    const sub = (await advanceLetterSchedule(jobRef, new Date())) as {
      channels?: { email?: boolean };
      recipientEmails?: string[];
      astrologerName?: string;
    } | null;

    // Out-of-app notifications: web push + full beautifully-formatted email.
    if (sub) {
      await sendLetterNotifications({
        profileId,
        ownerUid,
        teaserText: letter.teaserText,
        html: letter.html,
        dateLabel: new Intl.DateTimeFormat(letter.language === "ru" ? "ru-RU" : "en-US", { dateStyle: "long" }).format(new Date(letter.generatedAt)),
        astrologerName: sub.astrologerName,
        sub,
      });
    }

    await jobRef.update({
      status: "completed",
      letterId: jobRef.id,
      costUsd: letter.costUsd,
      completedAt: new Date().toISOString(),
      retryAt: null,
    });
    logger.info("processLetterJob completed", { profileId, letterId: jobRef.id, attempt: job.attempts, usd: letter.costUsd.toFixed(4) });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await failLetterAttempt(jobRef, job.attempts, error, new Date());
  }
}
