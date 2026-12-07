---
type: plan
feature: birth-sky-to-natal-wheel
title: Birth sky to natal wheel
issues:
  - id: I-1
    title: Open the birth sky from either profile mode
    summary: Provide birth-sky entry from both natal and relocation modes when the birth time is known. Use the same birth instant and birthplace coordinates for the sky and the wheel within the flow. Preserve the active relocation mode and location and return the user to the original relocation wheel on exit. When the birth time is unknown, keep the birth-sky view unavailable and retain the existing wheel with its local-noon estimate notice.
    requirements: [REQ-001]
    decisions: [DEC-003]
  - id: I-2
    title: Show both celestial hemispheres and mark below-horizon planets
    summary: Show both celestial hemispheres at once when the birth sky opens. Make the local horizon identifiable and clearly distinguish planets below it so users can locate them before starting the transition.
    requirements: [REQ-001]
    decisions: [DEC-001]
  - id: I-3
    title: Transform the birth sky into the natal wheel with one gesture
    summary: Transform the birth sky into the existing natal wheel for the birthplace with one gesture. Map the horizon to the calculated ASC–DSC axis in the selected house system, including Whole Sign. Keep a selected planet identifiable throughout the transition and recognizable on the wheel, including when it starts below the horizon.
    requirements: [REQ-001]
    decisions: [DEC-001, DEC-003]
  - id: I-4
    title: Expose birth-sky navigation in the ASC tooltip
    summary: Verify that tapping ASC opens its angle details and aspects both on direct entry to the natal wheel and after the sky-to-wheel transition. Show the “Show in sky” button in the ASC tooltip when the birth-sky view is available and hide it when the birth time is unknown.
    requirements: [REQ-001]
    decisions: [DEC-002]
  - id: I-5
    title: Focus the birth sky on the Ascendant crossing
    summary: Make “Show in sky” open the birth sky focused on the eastern horizon and highlight the ecliptic crossing at the Ascendant calculated for the birth instant and birthplace. Verify that the highlighted point corresponds to the Ascendant of the birthplace natal wheel used within the flow.
    requirements: [REQ-001]
    decisions: [DEC-002, DEC-003]
updated: 2026-12-07
schema: 1
---

# Implementation plan — Birth sky to natal wheel

## I-1: Open the birth sky from either profile mode

Provide birth-sky entry from both natal and relocation modes when the birth time is known. Use the same birth instant and birthplace coordinates for the sky and the wheel within the flow. Preserve the active relocation mode and location and return the user to the original relocation wheel on exit. When the birth time is unknown, keep the birth-sky view unavailable and retain the existing wheel with its local-noon estimate notice.

Requirements: REQ-001
Decisions: DEC-003

## I-2: Show both celestial hemispheres and mark below-horizon planets

Show both celestial hemispheres at once when the birth sky opens. Make the local horizon identifiable and clearly distinguish planets below it so users can locate them before starting the transition.

Requirements: REQ-001
Decisions: DEC-001

## I-3: Transform the birth sky into the natal wheel with one gesture

Transform the birth sky into the existing natal wheel for the birthplace with one gesture. Map the horizon to the calculated ASC–DSC axis in the selected house system, including Whole Sign. Keep a selected planet identifiable throughout the transition and recognizable on the wheel, including when it starts below the horizon.

Requirements: REQ-001
Decisions: DEC-001, DEC-003

## I-4: Expose birth-sky navigation in the ASC tooltip

Verify that tapping ASC opens its angle details and aspects both on direct entry to the natal wheel and after the sky-to-wheel transition. Show the “Show in sky” button in the ASC tooltip when the birth-sky view is available and hide it when the birth time is unknown.

Requirements: REQ-001
Decisions: DEC-002

## I-5: Focus the birth sky on the Ascendant crossing

Make “Show in sky” open the birth sky focused on the eastern horizon and highlight the ecliptic crossing at the Ascendant calculated for the birth instant and birthplace. Verify that the highlighted point corresponds to the Ascendant of the birthplace natal wheel used within the flow.

Requirements: REQ-001
Decisions: DEC-002, DEC-003
