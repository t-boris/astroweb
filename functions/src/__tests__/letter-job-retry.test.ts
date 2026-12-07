import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, type Doc, type FakeFirestore } from './helpers/fakeFirestore';
import type { LetterContent } from '../services/letterEngine';

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeFirestore,
  generateLetter: vi.fn(),
  notify: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => h.fake.db,
  FieldValue: { serverTimestamp: () => 'TS' },
}));
vi.mock('firebase-functions/v2', () => ({ logger: h.logger }));
// The deployed trigger stays onDocumentCreated; here it hands back its handler so the test can deliver the events.
vi.mock('firebase-functions/v2/firestore', () => ({
  onDocumentCreated: (_opts: unknown, handler: unknown) => handler,
}));
vi.mock('../services/letterEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/letterEngine')>()),
  generateLetter: h.generateLetter,
}));
vi.mock('../services/letterNotify', () => ({ sendLetterNotifications: h.notify }));

import { processLetterJob } from '../api/processLetterJob';
import { enqueueDueLetters, LETTER_RETRY_DELAYS_MS, MAX_LETTER_ATTEMPTS } from '../services/letterScheduling';
import { enqueueImmediateLetter, persistLetter } from '../services/letterEngine';

/**
 * BUG-002: a failed letter job must not block the subscription. The cycle is retried with backoff, every step of
 * an attempt resumes from where the last one stopped, and a cycle whose retries ran out moves the schedule on.
 */

const DUE = '2026-11-21T20:00:00.000Z';
const NOW = '2026-11-21T21:00:00.000Z';
const NEXT_CYCLE = '2026-11-22T20:00:00.000Z';
const MIN = 60_000;

const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

function content(): LetterContent {
  return {
    html: '<p>Dear Ann</p>',
    teaserText: 'Dear Ann',
    questions: [],
    brief: {},
    language: 'en',
    addressForm: null,
    cost: { usd: 0.12, passes: [] },
    generatedAt: new Date().toISOString(),
  };
}

function seedSubscription(extra: Doc = {}) {
  h.fake.seed('subscriptions', 'p1', {
    profileId: 'p1',
    ownerUid: 'u1',
    status: 'active',
    cadence: 'daily',
    nextLetterAt: DUE,
    canceledAt: null,
    currentPeriodEnd: '2026-12-20T00:00:00.000Z',
    channels: { inApp: true, email: true },
    astrologerName: 'Vega',
    ...extra,
  });
}

type Handler = (event: unknown) => Promise<void>;
const delivered = new Set<string>();

/** Delivers the creation event of every letterJobs document not delivered yet, as the trigger does. */
async function deliverCreatedJobs() {
  const db = h.fake.db as { collection: (c: string) => { doc: (id: string) => unknown } };
  for (const [id, doc] of [...h.fake.all('letterJobs').entries()]) {
    if (delivered.has(id)) continue;
    delivered.add(id);
    const snap = { id, exists: true, ref: db.collection('letterJobs').doc(id), data: () => ({ ...doc }) };
    await (processLetterJob as unknown as Handler)({ data: snap, params: { jobId: id } });
  }
}

/** One scheduler tick at `iso` followed by the worker runs its new documents trigger. */
async function tick(iso: string) {
  vi.setSystemTime(new Date(iso));
  const result = await enqueueDueLetters(new Date(iso));
  await deliverCreatedJobs();
  return result;
}

/** Starts delivering the creation event of a job without waiting for its worker, which then never finishes. */
async function deliverToWorkerThatDies(id: string) {
  const db = h.fake.db as { collection: (c: string) => { doc: (id: string) => unknown } };
  delivered.add(id);
  const doc = h.fake.all('letterJobs').get(id) as Doc;
  const snap = { id, exists: true, ref: db.collection('letterJobs').doc(id), data: () => ({ ...doc }) };
  void (processLetterJob as unknown as Handler)({ data: snap, params: { jobId: id } });
  await new Promise((resolve) => setImmediate(resolve));
}

const sub = () => h.fake.all('subscriptions').get('p1') as Doc;
const letters = () => [...h.fake.all('letters/p1/items').values()];
const stars = () => (h.fake.all('wallets').get('u1')?.tokens as number | undefined) ?? 0;
const CYCLE_JOB = `p1__${DUE.replace(/[:.]/g, '-')}`;
const cycleJob = () => h.fake.all('letterJobs').get(CYCLE_JOB) as Doc;
const alerts = () => h.logger.error.mock.calls.filter(([message]) => String(message).includes('exhausted'));

beforeEach(() => {
  h.fake = createFakeFirestore();
  delivered.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  h.generateLetter.mockReset();
  h.notify.mockReset().mockResolvedValue(undefined);
  Object.values(h.logger).forEach((fn) => fn.mockReset());
  h.fake.seed('profiles', 'p1', { ownerUid: 'u1', ownerDeviceId: 'd1', name: 'Ann' });
  h.fake.seed('wallets', 'u1', { tokens: 0 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a letter cycle whose generation failed', () => {
  it('is retried on a later scheduler tick and then delivers one letter, one star and moves the schedule once', async () => {
    seedSubscription();
    h.generateLetter.mockRejectedValueOnce(new Error('AI provider unavailable')).mockImplementation(async () => content());

    await tick(NOW);
    expect(letters()).toHaveLength(0);
    expect(sub().nextLetterAt).toBe(DUE);

    await tick(plus(NOW, 15 * MIN));
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
    expect(cycleJob().status).toBe('completed');

    // The following day the next cycle is queued as usual.
    const nextDay = await tick(plus(NEXT_CYCLE, MIN));
    expect(nextDay.enqueued).toBe(1);
    expect(letters()).toHaveLength(2);
    expect(stars()).toBe(2);
  });
});

describe('the retry schedule', () => {
  it('keeps these named limits: 4 attempts, retried after about 15 min, 1 h and 4 h', () => {
    expect(MAX_LETTER_ATTEMPTS).toBe(4);
    expect(LETTER_RETRY_DELAYS_MS).toEqual([15 * MIN, 60 * MIN, 240 * MIN]);
  });

  it('counts each delay from the tick that queued the attempt, so a slow attempt or a late tick does not push the retry a tick later', async () => {
    seedSubscription();
    // Each attempt fails 3 min after it started (within the worker's 300 s), and the first tick starts 3 s late.
    h.generateLetter.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 3 * MIN);
      throw new Error('AI provider unavailable');
    });

    await tick(plus(NOW, 3_000));
    expect(cycleJob()).toMatchObject({ status: 'failed', queuedAt: plus(NOW, 3_000), retryAt: plus(NOW, 15 * MIN + 3_000) });
    expect((await tick(plus(NOW, 15 * MIN))).retried).toBe(1);
    expect((await tick(plus(NOW, 75 * MIN))).retried).toBe(1);
    expect((await tick(plus(NOW, 315 * MIN))).retried).toBe(1);
    expect(cycleJob()).toMatchObject({ status: 'exhausted', attempts: MAX_LETTER_ATTEMPTS });
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
  });

  it('waits for each delay, then exhausts the cycle: no letter, no star, one schedule move and an alert', async () => {
    seedSubscription();
    h.generateLetter.mockRejectedValue(new Error('AI provider unavailable'));

    await tick(NOW);
    expect(cycleJob()).toMatchObject({ status: 'failed', attempts: 1, retryAt: plus(NOW, 15 * MIN) });

    expect((await tick(plus(NOW, 10 * MIN))).retried).toBe(0);
    expect((await tick(plus(NOW, 15 * MIN))).retried).toBe(1);
    expect(cycleJob()).toMatchObject({ status: 'failed', attempts: 2, retryAt: plus(NOW, 75 * MIN) });

    expect((await tick(plus(NOW, 60 * MIN))).retried).toBe(0);
    expect((await tick(plus(NOW, 75 * MIN))).retried).toBe(1);
    expect(cycleJob()).toMatchObject({ status: 'failed', attempts: 3, retryAt: plus(NOW, 315 * MIN) });
    expect(alerts()).toHaveLength(0);

    expect((await tick(plus(NOW, 300 * MIN))).retried).toBe(0);
    expect((await tick(plus(NOW, 315 * MIN))).retried).toBe(1);
    expect(cycleJob()).toMatchObject({ status: 'exhausted', attempts: 4, retryAt: null, error: 'AI provider unavailable' });
    expect(h.generateLetter).toHaveBeenCalledTimes(4);
    expect(letters()).toHaveLength(0);
    expect(stars()).toBe(0);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0][1]).toMatchObject({ jobId: CYCLE_JOB, profileId: 'p1', windowStart: DUE, attempts: 4 });

    // Nothing more happens to the exhausted cycle, and the next one is queued on its day.
    expect(await tick(plus(NOW, 330 * MIN))).toEqual({ due: 0, enqueued: 0, closed: 0, retried: 0 });
    h.generateLetter.mockImplementation(async () => content());
    expect((await tick(plus(NEXT_CYCLE, MIN))).enqueued).toBe(1);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe('2026-11-23T20:00:00.000Z');
  });
});

describe('an attempt that fails after the letter is written', () => {
  it('resumes without writing the letter again when the star credit failed', async () => {
    seedSubscription();
    h.generateLetter.mockImplementation(async () => content());
    h.fake.failWrites('wallets');

    await tick(NOW);
    expect(cycleJob()).toMatchObject({ status: 'failed', error: expect.stringContaining('UNAVAILABLE') });
    expect(cycleJob().starGrantedAt).toBeUndefined();
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(0);
    expect(sub().nextLetterAt).toBe(DUE);
    expect(h.notify).not.toHaveBeenCalled();

    await tick(plus(NOW, 15 * MIN));
    expect(h.generateLetter).toHaveBeenCalledTimes(1);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(cycleJob()).toMatchObject({ status: 'completed', letterId: CYCLE_JOB, attempts: 2, retryAt: null });
  });

  it('credits the star once and moves the schedule once when the schedule update failed', async () => {
    seedSubscription();
    h.generateLetter.mockImplementation(async () => content());
    h.fake.failWrites('subscriptions');

    await tick(NOW);
    expect(cycleJob().status).toBe('failed');
    expect(cycleJob().starGrantedAt).toBe(NOW);
    expect(cycleJob().advancedAt).toBeUndefined();
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(DUE);

    await tick(plus(NOW, 15 * MIN));
    expect(h.generateLetter).toHaveBeenCalledTimes(1);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
    expect(cycleJob().status).toBe('completed');
  });

  it('keeps the letter that was written when the cycle then exhausts its retries', async () => {
    seedSubscription();
    h.generateLetter.mockImplementation(async () => content());
    h.fake.failWrites('wallets', MAX_LETTER_ATTEMPTS);

    for (const at of [0, 15, 75, 315]) await tick(plus(NOW, at * MIN));
    expect(cycleJob().status).toBe('exhausted');
    expect(h.generateLetter).toHaveBeenCalledTimes(1);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(0);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
  });
});

describe('the manual re-run of an exhausted cycle', () => {
  async function exhaust() {
    seedSubscription();
    h.generateLetter.mockRejectedValue(new Error('AI provider unavailable'));
    for (const at of [0, 15, 75, 315]) await tick(plus(NOW, at * MIN));
    expect(cycleJob().status).toBe('exhausted');
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
  }
  /** The documented reset: one field on the exhausted job. */
  const resetAttempts = () => h.fake.seed('letterJobs', CYCLE_JOB, { ...cycleJob(), attempts: 0 });

  it('writes the missed letter and its star when its attempts are reset, without moving the schedule again', async () => {
    await exhaust();
    h.generateLetter.mockReset().mockImplementation(async () => content());
    resetAttempts();

    const result = await tick(plus(NOW, 6 * 60 * MIN));
    expect(result.retried).toBe(1);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
    expect(cycleJob()).toMatchObject({ status: 'completed', attempts: 1 });

    // The next cycle still comes on its day, once.
    expect((await tick(plus(NEXT_CYCLE, MIN))).enqueued).toBe(1);
    expect(letters()).toHaveLength(2);
    expect(stars()).toBe(2);
    expect(sub().nextLetterAt).toBe('2026-11-23T20:00:00.000Z');
  });

  it('does not move the schedule a second time when the re-run exhausts its retries too', async () => {
    await exhaust();
    resetAttempts();
    for (const at of [360, 375, 435, 675]) await tick(plus(NOW, at * MIN));
    expect(cycleJob()).toMatchObject({ status: 'exhausted', attempts: 4 });
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
    expect(letters()).toHaveLength(0);
    expect(alerts()).toHaveLength(2);
  });

  it('leaves an exhausted cycle alone while its attempts are not reset', async () => {
    await exhaust();
    expect((await tick(plus(NOW, 6 * 60 * MIN))).retried).toBe(0);
    expect(h.generateLetter).toHaveBeenCalledTimes(4);
  });
});

describe('an attempt whose worker died', () => {
  it('counts as failed once its lease is over, and the cycle is retried', async () => {
    seedSubscription();
    vi.setSystemTime(new Date(NOW));
    await enqueueDueLetters(new Date(NOW));
    h.generateLetter.mockImplementationOnce(() => new Promise(() => {})).mockImplementation(async () => content());
    await deliverToWorkerThatDies(CYCLE_JOB);
    expect(cycleJob().status).toBe('running');

    expect((await tick(plus(NOW, 10 * MIN))).retried).toBe(0);
    expect(cycleJob().status).toBe('running');

    await tick(plus(NOW, 15 * MIN));
    expect(cycleJob()).toMatchObject({ status: 'failed', attempts: 1, error: expect.stringContaining('lease') });

    expect((await tick(plus(NOW, 30 * MIN))).retried).toBe(1);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
    expect(cycleJob()).toMatchObject({ status: 'completed', attempts: 2 });
  });
});

describe('a finished job that still has a retryAt', () => {
  it('clears it, so the retry lookup stops returning the job on every tick', async () => {
    // A job the new scheduler queued but the previous worker version completed during the deploy (it never clears retryAt).
    seedSubscription({ nextLetterAt: NEXT_CYCLE });
    h.fake.seed('letterJobs', CYCLE_JOB, {
      profileId: 'p1',
      ownerUid: 'u1',
      cadence: 'daily',
      windowStart: DUE,
      windowEnd: NOW,
      status: 'completed',
      attempts: 2,
      queuedAt: NOW,
      retryAt: plus(NOW, 15 * MIN),
      createdAt: NOW,
    });

    expect((await tick(plus(NOW, 30 * MIN))).retried).toBe(0);

    expect(cycleJob()).toMatchObject({ status: 'completed', retryAt: null });
    expect(h.generateLetter).not.toHaveBeenCalled();
  });
});

describe('a job written before retries existed', () => {
  it('recovers a subscription stuck on a job that the version without retries left failed', async () => {
    seedSubscription();
    h.fake.seed('letterJobs', CYCLE_JOB, {
      profileId: 'p1', ownerUid: 'u1', cadence: 'daily', windowStart: DUE, windowEnd: DUE,
      status: 'failed', attempts: 1, createdAt: DUE, error: 'AI provider unavailable',
    });
    delivered.add(CYCLE_JOB);
    h.generateLetter.mockImplementation(async () => content());

    expect((await tick(NOW)).retried).toBe(1);
    expect(letters()).toHaveLength(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
  });

  it('sends one letter, not one per missed cycle, when the job left the subscription stuck for days', async () => {
    const STUCK = '2026-11-11T20:00:00.000Z';
    const stuckJob = `p1__${STUCK.replace(/[:.]/g, '-')}`;
    seedSubscription({ nextLetterAt: STUCK });
    h.fake.seed('letterJobs', stuckJob, {
      profileId: 'p1', ownerUid: 'u1', cadence: 'daily', windowStart: STUCK, windowEnd: STUCK,
      status: 'failed', attempts: 1, createdAt: STUCK, error: 'AI provider unavailable',
    });
    delivered.add(stuckJob);
    h.generateLetter.mockImplementation(async () => content());

    for (let i = 0; i < 16; i++) await tick(plus(NOW, i * 15 * MIN));
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(h.notify).toHaveBeenCalledTimes(1);
    // The missed cycles are skipped: the next letter is the first cycle after the recovery, on the usual time of day.
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
  });
});

describe('a subscription whose schedule fell several cycles behind', () => {
  it('gets one letter and then its next cycle after now (for example active again after days past due)', async () => {
    seedSubscription({ nextLetterAt: '2026-11-16T20:00:00.000Z' });
    h.generateLetter.mockImplementation(async () => content());

    for (let i = 0; i < 16; i++) await tick(plus(NOW, i * 15 * MIN));
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
  });
});

describe('the guarantees of a subscription that stops', () => {
  it('sends no retried letter to a subscription paused since the failure', async () => {
    seedSubscription();
    h.generateLetter.mockRejectedValueOnce(new Error('AI provider unavailable')).mockImplementation(async () => content());
    await tick(NOW);
    h.fake.seed('subscriptions', 'p1', { ...sub(), status: 'paused' });

    await tick(plus(NOW, 15 * MIN));
    expect(h.generateLetter).toHaveBeenCalledTimes(1);
    expect(letters()).toHaveLength(0);
    expect(stars()).toBe(0);
    expect(cycleJob()).toMatchObject({ status: 'skipped', skipReason: 'subscription is paused', retryAt: null });

    // A resume restarts the schedule: the next letter is the resumed cycle's, not the missed one.
    const resumedAt = plus(NOW, 60 * MIN);
    h.fake.seed('subscriptions', 'p1', { ...sub(), status: 'active', nextLetterAt: resumedAt });
    expect((await tick(resumedAt)).enqueued).toBe(1);
    expect(letters()).toHaveLength(1);
    expect(sub().nextLetterAt).toBe(plus(resumedAt, 24 * 60 * MIN));
  });

  it('sends no retried letter once the cancel took effect', async () => {
    seedSubscription({ canceledAt: '2026-11-01T00:00:00.000Z', currentPeriodEnd: plus(NOW, 10 * MIN) });
    h.generateLetter.mockRejectedValueOnce(new Error('AI provider unavailable')).mockImplementation(async () => content());
    await tick(NOW);

    const result = await tick(plus(NOW, 15 * MIN));
    expect(result.closed).toBe(1);
    expect(sub().status).toBe('canceled');
    expect(letters()).toHaveLength(0);
    expect(stars()).toBe(0);
    expect(cycleJob().status).toBe('skipped');
  });
});

describe('one attempt per trigger', () => {
  it('runs a repeated creation event once', async () => {
    seedSubscription();
    h.generateLetter.mockImplementation(async () => content());
    await tick(NOW);
    delivered.delete(CYCLE_JOB);
    await deliverCreatedJobs();

    expect(h.generateLetter).toHaveBeenCalledTimes(1);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(NEXT_CYCLE);
  });
});

describe('the first letter after hiring', () => {
  it('is the job of the current cycle, so the next tick does not queue that cycle again', async () => {
    seedSubscription({ nextLetterAt: NOW });
    vi.setSystemTime(new Date(NOW));
    await enqueueImmediateLetter('p1', 'u1', 'daily');
    const id = `p1__${NOW.replace(/[:.]/g, '-')}`;
    expect(h.fake.all('letterJobs').get(id)).toMatchObject({ windowStart: NOW, status: 'queued', attempts: 1 });

    expect((await enqueueDueLetters(new Date(plus(NOW, MIN)))).enqueued).toBe(0);
    h.generateLetter.mockRejectedValueOnce(new Error('AI provider unavailable')).mockImplementation(async () => content());
    await deliverCreatedJobs();
    await tick(plus(NOW, 15 * MIN));

    expect(h.generateLetter).toHaveBeenCalledTimes(2);
    expect(letters()).toHaveLength(1);
    expect(stars()).toBe(1);
    expect(sub().nextLetterAt).toBe(plus(NOW, 24 * 60 * MIN));
  });
});

describe('persistLetter', () => {
  const meta = { cadence: 'manual', windowStart: NOW, windowEnd: NOW };

  it('stores a manual letter under a new id', async () => {
    const id = await persistLetter('p1', 'u1', content(), meta);
    expect(h.fake.all('letters/p1/items').get(id)).toMatchObject({ id, profileId: 'p1', ownerUid: 'u1', status: 'generated' });
  });

  it("stores a scheduled letter under its job's id and never overwrites it", async () => {
    expect(await persistLetter('p1', 'u1', content(), meta, CYCLE_JOB)).toBe(CYCLE_JOB);
    await expect(persistLetter('p1', 'u1', { ...content(), html: '<p>other</p>' }, meta, CYCLE_JOB)).rejects.toThrow();
    expect(letters()).toEqual([expect.objectContaining({ id: CYCLE_JOB, html: '<p>Dear Ann</p>' })]);
  });
});
