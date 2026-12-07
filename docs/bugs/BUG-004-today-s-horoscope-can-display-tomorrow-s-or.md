---
type: bug
id: BUG-004
title: Today's horoscope can display tomorrow's or yesterday's date around UTC midnight
status: fixed
severity: medium
reporter: Boris Tsekinovsky
created: 2026-12-07
provenance: Created by an AI agent through MarkView
related: simpler-horoscope-discovery-and-purchasing
schema: 1
branch: fix/subscription-letter-profile-date-bugs
---

# Today's horoscope can display tomorrow's or yesterday's date around UTC midnight

## Summary

The free daily horoscope uses a UTC date as the day shown to the reader and as its browser and server cache key. For part of each day it can disagree with the reader's local calendar date. This report concerns only the free daily view.

## Steps to reproduce

1. Use a browser in America/Chicago with the test clock set to 2026-12-08T02:00:00Z (Monday December 7 at 20:00 locally).
2. Open the free daily horoscope; inspect the displayed date and the day used by getForecast.
3. Repeat with an east-of-UTC zone whose calendar is already on the following day, and check the rollover at local midnight.

## Expected

The day used to generate, label and cache today's forecast agrees with the reader's local calendar day in the effective viewing time zone. A local-day change selects the matching forecast.

## Actual

For the Chicago example, the UI date helper produces December 8, 2026 while the local date is December 7. Both getForecast and ForecastView derive their day from toISOString().slice(0,10).

## Environment

Verified with the current web date and formatting helpers at a fixed instant; inspected functions/src/api/getForecast.ts:32 and web/src/components/chart/ForecastView.tsx:87. No live forecast requested.
