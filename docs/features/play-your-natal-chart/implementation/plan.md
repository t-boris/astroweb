---
type: plan
feature: play-your-natal-chart
title: Play Your Natal Chart
issues:
  - id: I-1
    title: Play a natal chart with aspect accents
    summary: Build single-chart ensemble playback with a visible sweeping beam, a distinct timbre for each planet, and deterministic note scheduling for the same chart and musical settings. Sound both timbres at the later main onset of each enabled aspect pair and use the shared onset when they coincide. Verify that disabling an aspect removes its accent and preserves both main onset times.
    requirements: [REQ-001]
    decisions: [DEC-001]
  - id: I-2
    title: Solo a planet and return to the ensemble
    summary: Add controls to select a planet, hear its voice in isolation, and return to the full ensemble. Verify that solo playback contains only the selected planetary voice and that returning restores ensemble playback.
    requirements: [REQ-001]
    decisions: []
  - id: I-3
    title: Select two accessible saved profiles for a duet
    summary: Add a duet picker restricted to distinct saved profiles the user can access. When only one saved profile is available, prompt the user to create a second profile and keep duet playback unavailable until two eligible profiles can be selected.
    requirements: [REQ-002]
    decisions: [DEC-003]
  - id: I-4
    title: Synchronize duet playback across rotated chart rings
    summary: Display both chart rings and play their musical parts together with the established aspect accents. Start both beams simultaneously at their respective left edges and advance them at the same angular speed. Verify with differently rotated rings that equal directional distances from the starting edges yield simultaneous entries and that equal zodiac longitudes can yield different entry times.
    requirements: [REQ-002]
    decisions: [DEC-001, DEC-004]
  - id: I-5
    title: Preview and share the opening 15 seconds of a duet
    summary: Let the sender preview the opening 15 seconds of the duet and share that same excerpt as a standalone audio attachment. Verify that sharing is limited to the opening excerpt and that a recipient can play the full attachment and forward it independently of an AstroWeb account or playback link.
    requirements: [REQ-002]
    decisions: [DEC-002, DEC-005]
updated: 2026-12-07
schema: 1
---

# Implementation plan — Play your natal chart

## I-1: Play a natal chart with aspect accents

Build single-chart ensemble playback with a visible sweeping beam, a distinct timbre for each planet, and deterministic note scheduling for the same chart and musical settings. Sound both timbres at the later main onset of each enabled aspect pair and use the shared onset when they coincide. Verify that disabling an aspect removes its accent and preserves both main onset times.

Requirements: REQ-001
Decisions: DEC-001

## I-2: Solo a planet and return to the ensemble

Add controls to select a planet, hear its voice in isolation, and return to the full ensemble. Verify that solo playback contains only the selected planetary voice and that returning restores ensemble playback.

Requirements: REQ-001

## I-3: Select two accessible saved profiles for a duet

Add a duet picker restricted to distinct saved profiles the user can access. When only one saved profile is available, prompt the user to create a second profile and keep duet playback unavailable until two eligible profiles can be selected.

Requirements: REQ-002
Decisions: DEC-003

## I-4: Synchronize duet playback across rotated chart rings

Display both chart rings and play their musical parts together with the established aspect accents. Start both beams simultaneously at their respective left edges and advance them at the same angular speed. Verify with differently rotated rings that equal directional distances from the starting edges yield simultaneous entries and that equal zodiac longitudes can yield different entry times.

Requirements: REQ-002
Decisions: DEC-001, DEC-004

## I-5: Preview and share the opening 15 seconds of a duet

Let the sender preview the opening 15 seconds of the duet and share that same excerpt as a standalone audio attachment. Verify that sharing is limited to the opening excerpt and that a recipient can play the full attachment and forward it independently of an AstroWeb account or playback link.

Requirements: REQ-002
Decisions: DEC-002, DEC-005
