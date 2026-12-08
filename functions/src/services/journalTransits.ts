import { DateTime } from "luxon";
import { findExactTransits, type ExactTransitTarget } from "../astro/exactTransits";
import { dateTimeToJd, jdToUtcIso } from "../astro/destinationMap";
import { JOURNAL_BODIES, type JournalBodyId, type TransitOccurrence } from "../types/journal";
import type { ChartResult } from "../types";

/**
 * Transit layer of the journal (docs/features/personal-turning-points-and-transit-journal, REQ-002): exact passes of
 * the ten transiting bodies over the natal targets (DEC-015), dated in the journal's stored time zone (DEC-014).
 */

const NATAL_BODIES = new Set<string>(JOURNAL_BODIES);

/**
 * DEC-015 targets of a natal chart: Sun through Pluto, then ASC and MC only when the birth time is known and the
 * chart has angles. Reads `positions` and falls back to `points` for charts cached before calcVersion 2.
 */
export function natalTargetsFromChart(chart: ChartResult, timeKnown: boolean): ExactTransitTarget[] {
  const lons = new Map<string, number>();
  for (const p of chart.positions ?? []) {
    if (NATAL_BODIES.has(p.id)) lons.set(p.id, p.lon);
  }
  for (const p of chart.points ?? []) {
    if (NATAL_BODIES.has(p.body) && !lons.has(p.body)) lons.set(p.body, p.lon);
  }
  const targets: ExactTransitTarget[] = [];
  for (const body of JOURNAL_BODIES) {
    const lon = lons.get(body);
    if (lon === undefined || !Number.isFinite(lon)) throw new Error(`Natal chart has no longitude for ${body}`);
    targets.push({ id: body as JournalBodyId, lon });
  }
  if (timeKnown && chart.angles) {
    targets.push({ id: "ASC", lon: chart.angles.asc }, { id: "MC", lon: chart.angles.mc });
  }
  return targets;
}

/** The first instant of a local calendar date in the zone; throws on an invalid date or zone. */
function startOfLocalDay(date: string, timeZone: string): DateTime {
  const dt = DateTime.fromISO(date, { zone: timeZone }).startOf("day");
  if (!dt.isValid) throw new Error(`Invalid date ${date} or time zone ${timeZone}: ${dt.invalidReason ?? "unknown"}`);
  return dt;
}

/**
 * Every exact occurrence whose date in `timeZone` lies in [start, end] (inclusive `YYYY-MM-DD`), sorted by its UTC
 * moment. The date and time come only from `timeZone`, never from the zone of the process or the request (DEC-014).
 */
export function computeJournalTransits(params: {
  targets: readonly ExactTransitTarget[];
  timeZone: string;
  start: string;
  end: string;
}): TransitOccurrence[] {
  const { targets, timeZone, start, end } = params;
  const from = startOfLocalDay(start, timeZone);
  const until = startOfLocalDay(end, timeZone).plus({ days: 1 }).startOf("day");
  const passes = findExactTransits(targets, dateTimeToJd(from), dateTimeToJd(until));

  const occurrences: TransitOccurrence[] = [];
  for (const p of passes) {
    const utc = jdToUtcIso(p.jd);
    const local = DateTime.fromISO(utc, { zone: "utc" }).setZone(timeZone);
    const date = local.toFormat("yyyy-MM-dd");
    if (date < start || date > end) continue;
    occurrences.push({
      id: `${p.body}-${p.aspect}-${p.target}-${utc.slice(0, 16)}`,
      date,
      time: local.toFormat("HH:mm"),
      utc,
      body: p.body,
      aspect: p.aspect,
      target: p.target,
      retrograde: p.retrograde,
    });
  }
  return occurrences;
}
