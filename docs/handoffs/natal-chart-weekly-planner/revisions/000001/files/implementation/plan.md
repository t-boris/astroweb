---
type: plan
feature: natal-chart-weekly-planner
title: Natal chart weekly planner
issues:
  - id: I-1
    title: Expose eligible interpretation conclusions as planning topics
    summary: Populate the planner’s topic selector with conclusions from the full personal interpretation of the selected natal chart. Apply the existing interpretation entitlement, disable topic selection when the interpretation is locked, and direct the user to the existing unlock flow. Verify that topic selection works without a Dig Deeper reading.
    requirements: [REQ-001]
    decisions: [DEC-001]
  - id: I-2
    title: Guide users from a task to their own next action
    summary: Collect the task and its deadline, then immediately show a short in-app coaching question that connects the task to the selected conclusion. Let the user write or edit their own next action and set its duration. Verify that opening the planner and generating the template question make zero external model requests.
    requirements: [REQ-001]
    decisions: [DEC-001, DEC-005]
  - id: I-3
    title: Add consent for external coaching alternatives
    summary: Offer an optional model-generated coaching question and obtain explicit consent before every request. Verify that declining or dismissing the prompt makes zero external requests. Send only the task text and selected interpretation conclusion as planner inputs, keep the deadline within the application, and apply the stateless provider request requirements in REQ-012.
    requirements: [REQ-001]
    decisions: [DEC-005]
  - id: I-4
    title: Schedule and reschedule actions in the weekly calendar
    summary: Display the scheduled action in its weekly time slot alongside the task deadline and restore the saved interval when the user reopens the week. In the first release, keep commitment display, overlap detection and warnings, and busy-interval suggestions and restrictions disabled. Allow an interval that ends exactly at the deadline and reject one that ends later. A failed first scheduling attempt leaves the action unscheduled, a rejected reschedule preserves the prior interval, and a successful reschedule shows the action once in its new slot.
    requirements: [REQ-002]
    decisions: [DEC-002, DEC-003]
  - id: I-5
    title: Save action completion from the weekly calendar
    summary: Add a Completed checkbox to scheduled actions in the weekly calendar. Persist saved completion marks when the user reopens the week, leave the result field blank for unmarked actions, and ensure an unsaved checkbox change does not count as a recorded result.
    requirements: [REQ-002]
    decisions: [DEC-004]
  - id: I-6
    title: Measure saved completion after scheduling
    summary: Calculate the pilot share using unique users who saved a schedule as the denominator and unique users who subsequently saved a Completed mark for the same action as the numerator. Count qualifying saves in the same or a later session and deduplicate users across qualifying actions. The observation window and the rule for establishing save order remain open under DEC-006 and must be specified before the metric is finalized.
    requirements: [REQ-002]
    decisions: [DEC-004, DEC-006]
  - id: I-7
    title: Support confirmed commitment overlaps in a future release
    summary: When commitment-aware scheduling becomes available, warn before saving a new or rescheduled interval that overlaps a commitment and require explicit confirmation. Allow the confirmed overlap only when the action still ends at or before its task deadline. This issue is deferred under DEC-002.
    requirements: [REQ-002]
    decisions: [DEC-002, DEC-003]
updated: 2026-12-07
schema: 1
---

# Implementation plan — Natal chart weekly planner

## I-1: Expose eligible interpretation conclusions as planning topics

Populate the planner’s topic selector with conclusions from the full personal interpretation of the selected natal chart. Apply the existing interpretation entitlement, disable topic selection when the interpretation is locked, and direct the user to the existing unlock flow. Verify that topic selection works without a Dig Deeper reading.

Requirements: REQ-001
Decisions: DEC-001

## I-2: Guide users from a task to their own next action

Collect the task and its deadline, then immediately show a short in-app coaching question that connects the task to the selected conclusion. Let the user write or edit their own next action and set its duration. Verify that opening the planner and generating the template question make zero external model requests.

Requirements: REQ-001
Decisions: DEC-001, DEC-005

## I-3: Add consent for external coaching alternatives

Offer an optional model-generated coaching question and obtain explicit consent before every request. Verify that declining or dismissing the prompt makes zero external requests. Send only the task text and selected interpretation conclusion as planner inputs, keep the deadline within the application, and apply the stateless provider request requirements in REQ-012.

Requirements: REQ-001
Decisions: DEC-005

## I-4: Schedule and reschedule actions in the weekly calendar

Display the scheduled action in its weekly time slot alongside the task deadline and restore the saved interval when the user reopens the week. In the first release, keep commitment display, overlap detection and warnings, and busy-interval suggestions and restrictions disabled. Allow an interval that ends exactly at the deadline and reject one that ends later. A failed first scheduling attempt leaves the action unscheduled, a rejected reschedule preserves the prior interval, and a successful reschedule shows the action once in its new slot.

Requirements: REQ-002
Decisions: DEC-002, DEC-003

## I-5: Save action completion from the weekly calendar

Add a Completed checkbox to scheduled actions in the weekly calendar. Persist saved completion marks when the user reopens the week, leave the result field blank for unmarked actions, and ensure an unsaved checkbox change does not count as a recorded result.

Requirements: REQ-002
Decisions: DEC-004

## I-6: Measure saved completion after scheduling

Calculate the pilot share using unique users who saved a schedule as the denominator and unique users who subsequently saved a Completed mark for the same action as the numerator. Count qualifying saves in the same or a later session and deduplicate users across qualifying actions. The observation window and the rule for establishing save order remain open under DEC-006 and must be specified before the metric is finalized.

Requirements: REQ-002
Decisions: DEC-004, DEC-006

## I-7: Support confirmed commitment overlaps in a future release

When commitment-aware scheduling becomes available, warn before saving a new or rescheduled interval that overlaps a commitment and require explicit confirmation. Allow the confirmed overlap only when the action still ends at or before its task deadline. This issue is deferred under DEC-002.

Requirements: REQ-002
Decisions: DEC-002, DEC-003
