import { DateTime } from "luxon";
import {
  findTransitIntervals,
  type ExactPass,
  type ExactTransitTarget,
  type TransitIntervalOptions,
} from "../astro/exactTransits";
import { dateTimeToJd, jdToUtcIso } from "../astro/destinationMap";
import {
  JOURNAL_BODIES,
  type JournalBodyId,
  type TransitInterval,
  type TransitMoment,
  type TransitOccurrence,
} from "../types/journal";
import type { ChartResult } from "../types";

/**
 * Transit layer of the journal (docs/features/personal-turning-points-and-transit-journal, REQ-002): exact passes of
 * the ten transiting bodies over the natal targets (DEC-015) and the intervals in which each aspect is active
 * (DEC-021, DEC-023), all dated in the journal's stored time zone (DEC-014).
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

/** A Julian Day (UT) as a moment dated in `timeZone`, never in the zone of the process or the request (DEC-014). */
function momentOf(jd: number, timeZone: string): TransitMoment {
  const utc = jdToUtcIso(jd);
  const local = DateTime.fromISO(utc, { zone: "utc" }).setZone(timeZone);
  return { utc, date: local.toFormat("yyyy-MM-dd"), time: local.toFormat("HH:mm") };
}

const minuteOf = (utc: string) => utc.slice(0, 16);

export interface JournalTransitLayer {
  /** Every exact occurrence dated in [start, end], sorted by its UTC moment. */
  occurrences: TransitOccurrence[];
  /** Every interval overlapping [start, end] by date, sorted by start (open first), then id. */
  intervals: TransitInterval[];
}

/**
 * The transit layer of the inclusive `YYYY-MM-DD` range [start, end] in `timeZone`. Occurrences and the exact passes
 * of the intervals come from one search, so an occurrence and its copy in an interval are the same pass with the
 * same id. `options` overrides the per-body orbs and search windows (tests).
 */
export function computeJournalTransits(params: {
  targets: readonly ExactTransitTarget[];
  timeZone: string;
  start: string;
  end: string;
  options?: Pick<TransitIntervalOptions, "orbs" | "search">;
}): JournalTransitLayer {
  const { targets, timeZone, start, end } = params;
  const from = startOfLocalDay(start, timeZone);
  const until = startOfLocalDay(end, timeZone).plus({ days: 1 }).startOf("day");
  const found = findTransitIntervals(targets, dateTimeToJd(from), dateTimeToJd(until), params.options ?? {});

  const occurrenceOf = new Map<ExactPass, TransitOccurrence>();
  const toOccurrence = (p: ExactPass): TransitOccurrence => {
    let o = occurrenceOf.get(p);
    if (!o) {
      const { utc, date, time } = momentOf(p.jd, timeZone);
      o = {
        id: `${p.body}-${p.aspect}-${p.target}-${minuteOf(utc)}`,
        date,
        time,
        utc,
        body: p.body,
        aspect: p.aspect,
        target: p.target,
        retrograde: p.retrograde,
      };
      occurrenceOf.set(p, o);
    }
    return o;
  };

  const occurrences: TransitOccurrence[] = [];
  for (const p of found.passes) {
    const o = toOccurrence(p);
    if (o.date >= start && o.date <= end) occurrences.push(o);
  }

  const intervals: TransitInterval[] = [];
  for (const raw of found.intervals) {
    const startMoment = raw.startJd === null ? null : momentOf(raw.startJd, timeZone);
    const endMoment = raw.endJd === null ? null : momentOf(raw.endJd, timeZone);
    if ((startMoment && startMoment.date > end) || (endMoment && endMoment.date < start)) continue;
    const anchor = startMoment ? minuteOf(startMoment.utc) : endMoment ? `e${minuteOf(endMoment.utc)}` : "open";
    intervals.push({
      id: `${raw.body}-${raw.aspect}-${raw.target}-${anchor}`,
      body: raw.body,
      aspect: raw.aspect,
      target: raw.target,
      orb: raw.orb,
      start: startMoment,
      end: endMoment,
      exacts: raw.exacts.map(toOccurrence),
    });
  }
  intervals.sort((x, y) => {
    if (x.start === null || y.start === null) {
      if (x.start !== y.start) return x.start === null ? -1 : 1;
    } else if (x.start.utc !== y.start.utc) {
      return x.start.utc < y.start.utc ? -1 : 1;
    }
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
  });
  return { occurrences, intervals };
}
