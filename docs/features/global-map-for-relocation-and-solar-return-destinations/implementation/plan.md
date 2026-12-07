---
type: plan
feature: global-map-for-relocation-and-solar-return-destinations
title: Global map for relocation and solar return destinations
issues:
  - id: I-1
    title: Calculate chart angles and goal matches in both modes
    summary: Implement the shared calculation for both modes. Relocation uses the birth instant, and Birthday uses the nominal solar-return instant for the selected year. Keep the calculation instant fixed in UTC when changing cities and recalculate the local chart angles. Compute the shortest angular separation for Sun–Midheaven, Venus–Descendant, and Moon–Imum Coeli, and classify the result using the unrounded value and inclusive 1° and 3° thresholds.
    requirements: [REQ-001, REQ-002, REQ-003]
    decisions: [DEC-001, DEC-002, DEC-004, DEC-007]
  - id: I-2
    title: Build the worldwide map, city search, and regional comparison
    summary: Build the worldwide map with the 0° alignment line and labeled inner and outer bands for each goal in both modes. Keep the overlays geographically aligned when zooming and refresh the zones and results when the goal, mode, or Birthday year changes. Let users browse matching cities by region and compare them with the profile’s current city when available. Provide full-catalog name search in both modes so any city can be opened, and exclude out-of-zone cities from goal-based recommendations.
    requirements: [REQ-001, REQ-002, REQ-003]
    decisions: [DEC-001, DEC-002, DEC-004, DEC-005]
  - id: I-3
    title: Explain city results and display local solar-return times
    summary: Show the selected city’s goal, mode, rule, measured separation, band or outside-zone status, and astrological interpretation. Explain why a city whose separation exceeds 3° falls outside the matching zones. In Birthday mode, show the nominal solar return and, when birth time is uncertain, both endpoints of the possible return window in the destination’s local time. Verify the illustrative Public Role values for London in Relocation mode and Warsaw in Birthday mode for 2027.
    requirements: [REQ-002, REQ-003]
    decisions: [DEC-001, DEC-002, DEC-004, DEC-005, DEC-007]
  - id: I-4
    title: Evaluate goal matches across uncertain birth times
    summary: Support an adjustable birth-time interval and determine where each band applies throughout the interval or only for part of it. Update the map and city card when the interval changes, calculate the full possible solar-return window for the selected Birthday year, and explain why personalized angular ranking is unavailable when the birth time is unknown and no interval is set. Implementation depends on specifying how to select the nominal birth time and how interval results affect recommendations.
    requirements: [REQ-002, REQ-004]
    decisions: [DEC-004, DEC-007]
  - id: I-5
    title: Filter Birthday destinations by verifiable one-way itineraries
    summary: Select and integrate a schedule and fare source, then filter astrologically matching Birthday destinations by departure location, departure-date range, and one-way fare budget. Require an available fare at or below budget and arrival strictly before the nominal return on the same itinerary. With a known birth time, mark qualifying arrivals confirmed. With an uncertain birth time, mark arrivals before the window start confirmed and arrivals from the window start up to the nominal return conditional. Keep trip status separate from the astrological match and identify missing schedule or fare data when verification is impossible.
    requirements: [REQ-005]
    decisions: [DEC-003, DEC-006, DEC-007]
updated: 2026-12-07
schema: 1
---

# Implementation plan — Global map for relocation and solar return destinations

## I-1: Calculate chart angles and goal matches in both modes

Implement the shared calculation for both modes. Relocation uses the birth instant, and Birthday uses the nominal solar-return instant for the selected year. Keep the calculation instant fixed in UTC when changing cities and recalculate the local chart angles. Compute the shortest angular separation for Sun–Midheaven, Venus–Descendant, and Moon–Imum Coeli, and classify the result using the unrounded value and inclusive 1° and 3° thresholds.

Requirements: REQ-001, REQ-002, REQ-003
Decisions: DEC-001, DEC-002, DEC-004, DEC-007

## I-2: Build the worldwide map, city search, and regional comparison

Build the worldwide map with the 0° alignment line and labeled inner and outer bands for each goal in both modes. Keep the overlays geographically aligned when zooming and refresh the zones and results when the goal, mode, or Birthday year changes. Let users browse matching cities by region and compare them with the profile’s current city when available. Provide full-catalog name search in both modes so any city can be opened, and exclude out-of-zone cities from goal-based recommendations.

Requirements: REQ-001, REQ-002, REQ-003
Decisions: DEC-001, DEC-002, DEC-004, DEC-005

## I-3: Explain city results and display local solar-return times

Show the selected city’s goal, mode, rule, measured separation, band or outside-zone status, and astrological interpretation. Explain why a city whose separation exceeds 3° falls outside the matching zones. In Birthday mode, show the nominal solar return and, when birth time is uncertain, both endpoints of the possible return window in the destination’s local time. Verify the illustrative Public Role values for London in Relocation mode and Warsaw in Birthday mode for 2027.

Requirements: REQ-002, REQ-003
Decisions: DEC-001, DEC-002, DEC-004, DEC-005, DEC-007

## I-4: Evaluate goal matches across uncertain birth times

Support an adjustable birth-time interval and determine where each band applies throughout the interval or only for part of it. Update the map and city card when the interval changes, calculate the full possible solar-return window for the selected Birthday year, and explain why personalized angular ranking is unavailable when the birth time is unknown and no interval is set. Implementation depends on specifying how to select the nominal birth time and how interval results affect recommendations.

Requirements: REQ-002, REQ-004
Decisions: DEC-004, DEC-007

## I-5: Filter Birthday destinations by verifiable one-way itineraries

Select and integrate a schedule and fare source, then filter astrologically matching Birthday destinations by departure location, departure-date range, and one-way fare budget. Require an available fare at or below budget and arrival strictly before the nominal return on the same itinerary. With a known birth time, mark qualifying arrivals confirmed. With an uncertain birth time, mark arrivals before the window start confirmed and arrivals from the window start up to the nominal return conditional. Keep trip status separate from the astrological match and identify missing schedule or fare data when verification is impossible.

Requirements: REQ-005
Decisions: DEC-003, DEC-006, DEC-007
