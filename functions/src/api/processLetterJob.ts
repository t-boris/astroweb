import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { runLetterJob } from "../services/letterJobs";
import { AI_SECRETS } from "../services/ai/keys";

/**
 * Letter generation worker. Triggered by each `letterJobs/{jobId}` doc created by the scheduler: a cycle's job, or
 * a retry of one. Runs one attempt of the cycle: persist letter, credit +1 ✦, advance the subscription schedule,
 * notify (see `runLetterJob`). On failure: NO star credit, NO schedule advance; the scheduler retries the cycle
 * with backoff, and moves the schedule on without a letter once the retries are exhausted.
 */
export const processLetterJob = onDocumentCreated(
  { document: "letterJobs/{jobId}", timeoutSeconds: 300, secrets: [...AI_SECRETS, "VAPID_PRIVATE_KEY", "RESEND_API_KEY"] },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    await runLetterJob(snap.id, snap.data());
  },
);
