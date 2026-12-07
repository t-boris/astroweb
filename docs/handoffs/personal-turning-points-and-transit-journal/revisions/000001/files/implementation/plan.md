---
type: plan
feature: personal-turning-points-and-transit-journal
title: Personal turning points and transit journal
issues:
  - id: I-1
    title: Implement owner-only journal storage and entry operations
    summary: Implement persistent storage for one journal per profile and enforce authenticated profile ownership on every server read and write. Store the creating device’s time zone on journal creation and preserve event dates as entered. Support creating, editing, and deleting individual entries across devices. Keep the entry identity when its date changes and retain its saved answer unless explicitly edited. Preserve entries when a profile is archived or restored and remove the journal when the profile is permanently deleted.
    requirements: [REQ-001, REQ-002]
    decisions: [DEC-002, DEC-005, DEC-013, DEC-014]
  - id: I-2
    title: Build the journal entry and editing interface
    summary: Build the journal entry interface for the selected profile. Prompt signed-out visitors to sign in, show only the selected profile’s entries, and let the owner create, reopen, edit, and delete an entry. Reopening an entry restores its saved note and answer. Changing the date moves the entry to that date. Report save failures and keep the entered text available for retry.
    requirements: [REQ-001]
    decisions: [DEC-002, DEC-005, DEC-013]
  - id: I-3
    title: Add reflection questions and per-note disclosure consent
    summary: Show an event-specific reflection question when available and let the owner save and revisit the answer. Before requesting confirmation for external tailoring, identify the provider and display the exact note text. Enforce confirmation for that specific note and text before sending it, and require fresh confirmation if the text changes. Show a general question when context is insufficient, the owner declines, or the provider cannot return a tailored question.
    requirements: [REQ-001]
    decisions: [DEC-004, DEC-005, DEC-012, DEC-013]
  - id: I-4
    title: Define transit coverage and calculate exact occurrences
    summary: Finalize the release list of supported aspect angles, transiting bodies, and natal targets. REQ-002 leaves that list open, so calculation and coverage tests depend on this specification decision. For the selected profile’s natal chart, calculate every exact occurrence in the displayed date range, including repeated exact passes. Convert occurrence timestamps to dates using the journal’s stored time zone and verify that occurrences near midnight have the same dates across devices.
    requirements: [REQ-002]
    decisions: [DEC-002, DEC-003, DEC-011, DEC-014]
  - id: I-5
    title: Build the synchronized journal and transit timelines
    summary: Build synchronized year and week views with journal events and optional transit markers on a shared date axis. Show one marker per transit date with its occurrence count in the year view, and open the corresponding week with that date in focus when selected. Show every exact occurrence separately in the week view and preserve the focused date when zooming. Hiding the transit layer preserves the selected event, notes, and zoom. If calculation is unavailable, indicate that on the transit layer while keeping the journal usable. Present same-date coincidences as prompts for reflection without causal claims.
    requirements: [REQ-002]
    decisions: [DEC-002, DEC-003, DEC-011, DEC-014]
updated: 2026-12-07
schema: 1
---

# Implementation plan — Personal turning points and transit journal

## I-1: Implement owner-only journal storage and entry operations

Implement persistent storage for one journal per profile and enforce authenticated profile ownership on every server read and write. Store the creating device’s time zone on journal creation and preserve event dates as entered. Support creating, editing, and deleting individual entries across devices. Keep the entry identity when its date changes and retain its saved answer unless explicitly edited. Preserve entries when a profile is archived or restored and remove the journal when the profile is permanently deleted.

Requirements: REQ-001, REQ-002
Decisions: DEC-002, DEC-005, DEC-013, DEC-014

## I-2: Build the journal entry and editing interface

Build the journal entry interface for the selected profile. Prompt signed-out visitors to sign in, show only the selected profile’s entries, and let the owner create, reopen, edit, and delete an entry. Reopening an entry restores its saved note and answer. Changing the date moves the entry to that date. Report save failures and keep the entered text available for retry.

Requirements: REQ-001
Decisions: DEC-002, DEC-005, DEC-013

## I-3: Add reflection questions and per-note disclosure consent

Show an event-specific reflection question when available and let the owner save and revisit the answer. Before requesting confirmation for external tailoring, identify the provider and display the exact note text. Enforce confirmation for that specific note and text before sending it, and require fresh confirmation if the text changes. Show a general question when context is insufficient, the owner declines, or the provider cannot return a tailored question.

Requirements: REQ-001
Decisions: DEC-004, DEC-005, DEC-012, DEC-013

## I-4: Define transit coverage and calculate exact occurrences

Finalize the release list of supported aspect angles, transiting bodies, and natal targets. REQ-002 leaves that list open, so calculation and coverage tests depend on this specification decision. For the selected profile’s natal chart, calculate every exact occurrence in the displayed date range, including repeated exact passes. Convert occurrence timestamps to dates using the journal’s stored time zone and verify that occurrences near midnight have the same dates across devices.

Requirements: REQ-002
Decisions: DEC-002, DEC-003, DEC-011, DEC-014

## I-5: Build the synchronized journal and transit timelines

Build synchronized year and week views with journal events and optional transit markers on a shared date axis. Show one marker per transit date with its occurrence count in the year view, and open the corresponding week with that date in focus when selected. Show every exact occurrence separately in the week view and preserve the focused date when zooming. Hiding the transit layer preserves the selected event, notes, and zoom. If calculation is unavailable, indicate that on the transit layer while keeping the journal usable. Present same-date coincidences as prompts for reflection without causal claims.

Requirements: REQ-002
Decisions: DEC-002, DEC-003, DEC-011, DEC-014
