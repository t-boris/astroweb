---
type: bug
id: BUG-003
title: Saving a recovered birth as a profile drops its time and place uncertainty
status: fixed
severity: medium
reporter: Boris Tsekinovsky
created: 2026-12-07
provenance: Created by an AI agent through MarkView
related: explain-my-natal-chart
schema: 1
branch: fix/subscription-letter-profile-date-bugs
---

# Saving a recovered birth as a profile drops its time and place uncertainty

## Summary

The reading shows a recovered birth time and location with uncertainty, but the profile creation handoff drops the source and both uncertainty values. The resulting profile displays inferred values with the same apparent precision as user-entered values.

## Steps to reproduce

1. Read a supported chart image that yields a birth time and location with nonzero timeAccuracyMinutes and placeAccuracyKm.
2. Note the intervals on the result card. Choose Save as profile, enter a name and save the prefilled values without editing them.
3. Reopen the saved profile and compare its birth details with the original reading.

## Expected

The saved profile distinguishes inferred birth values and retains the original time and place uncertainty for values the user accepted unchanged. Reopening it on another device preserves that context.

## Actual

profilePrefill returns only birthDate, birthTime, birthPlace, lat and lng. The createProfile payload contains neither the recovered origin nor its uncertainty. An inferred time is displayed like an ordinary known time.

## Environment

React web profile flow and Firebase profile model. Verified by code inspection of web/src/lib/explainChart.ts:91–107, web/src/pages/ProfileCreate.tsx:130–140 and functions/src/services/profile.ts. No production user data examined.
