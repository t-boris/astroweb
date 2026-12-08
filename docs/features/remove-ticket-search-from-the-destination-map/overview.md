---
type: feature
id: remove-ticket-search-from-the-destination-map
title: Remove ticket search from the destination map
status: implementing
owner: Boris Tsekinovsky
created: 2026-12-08
provenance: "Created by an AI agent through MarkView from Owner's instruction in the Claude Code session of 2026-12-08: «Лучше вообще удали поиск билетов»"
understanding:
  Problem: known
  Target Users: known
  Primary Workflow: known
  Permissions: n/a
  Failure Scenarios: known
  Data Model: known
  Notifications: n/a
  Security: known
  Analytics: n/a
  Dependencies: known
  Acceptance Criteria: known
schema: 1
related: global-map-for-relocation-and-solar-return-destinations
issues: [68]
---

# Remove ticket search from the destination map

## Idea

The live schedule and fare provider (Amadeus) was never configured on the server. So in Birthday mode every city showed "Not verified" (no data provider), with inputs for departure place, dates and budget that could never work. The owner decided to remove ticket search entirely. Birthday mode keeps finding cities by the chosen astrological rule. The city card keeps the nominal solar return and, when the birth time is uncertain, its possible window in local time. Flights, fares, schedules, budgets and trip statuses disappear from the map, the cards, the help texts and the server, along with the trip-verification callable and its provider client.

## Problem

## Scope
