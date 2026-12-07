---
type: bug
id: BUG-002
title: A failed letter job blocks later scheduled letters for the subscription
status: fixed
severity: high
reporter: Boris Tsekinovsky
created: 2026-12-07
provenance: Created by an AI agent through MarkView
related: simpler-horoscope-discovery-and-purchasing
schema: 1
updated: 2026-12-07
branch: fix/subscription-letter-profile-date-bugs
---

# A failed letter job blocks later scheduled letters for the subscription

## Summary

A generation error leaves a failed document at the deterministic cycle ID. Later scheduler ticks collide with it, and nextLetterAt remains on that cycle. The retry behaviour described in tasks/personal-astrologer-spec.md:306 is missing for this path.

## Steps to reproduce

1. Seed an active, due subscription and run enqueueDueLetters once.
2. Simulate a generation failure before any letter or credit is persisted; the worker records the existing job as failed.
3. Run the scheduler 15 minutes later and again the following day. Inspect the job, nextLetterAt, letter and credit counts.

## Expected

Retry the same cycle with bounded backoff. On recovery persist one letter, grant one bonus star, and advance the schedule once. An exhausted retry must be visible and recoverable. Verify recovery both before and after letter persistence.

## Actual

Both subsequent local scheduler runs reported zero enqueued jobs. The failed document remained at the cycle ID and nextLetterAt still pointed to the original cycle. The worker's letter write, bonus and schedule updates are separate operations, so any new retry path must also handle partial completion.

## Environment

Firebase Functions with project in-memory Firestore. Reproduced with the real enqueueDueLetters and a seeded failed cycle; worker failure path inspected in functions/src/api/processLetterJob.ts:35–83. Scheduler create collision in functions/src/services/letterScheduling.ts:93–112.

## Clarifications

- 2026-12-07, Boris Tsekinovsky — what happens once the retries of a cycle are exhausted: **skip the missed letter.** After the last attempt the job is marked exhausted and an error is logged (the alert); the schedule moves on to the next cycle with no letter and no ✦, so later letters keep arriving. Resetting the exhausted job's attempts makes the scheduler run the missed letter again.
