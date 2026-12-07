---
type: bug
id: BUG-001
title: Subscription cancellation, pause and resume report success after Stripe rejects the change
status: fixed
severity: high
reporter: Boris Tsekinovsky
created: 2026-12-07
provenance: Created by an AI agent through MarkView
related: simpler-horoscope-discovery-and-purchasing
schema: 1
branch: fix/subscription-letter-profile-date-bugs
---

# Subscription cancellation, pause and resume report success after Stripe rejects the change

## Summary

An account can see cancellation or a pause in AstroWeb while the provider still has an active recurring subscription. The same error handling also applies the local resume prematurely. See functions/src/api/astrologerSubscription.ts:36–83.

## Steps to reproduce

1. In a local test, seed an owned active subscription with a provider reference and configure the Stripe test double to reject subscriptions.update.
2. Invoke cancelSubscription as its owner. Inspect the response and the Firestore subscription. Repeat for pause and resume from their respective starting states.

## Expected

Show the confirmed provider state. If the provider rejects an update, surface the failure and keep the last confirmed state. If the outcome is unknown after a timeout, reconcile with the provider before confirming. A retry must be safe.

## Actual

Cancellation returned { ok: true } and wrote canceledAt after the simulated provider failure. The pause and resume catch blocks likewise log the failure and then write the requested state and return success.

## Environment

Firebase Functions, Node 22. Cancellation reproduced locally with the real callable, in-memory Firestore and a rejecting Stripe test double. Pause and resume confirmed by code inspection.
