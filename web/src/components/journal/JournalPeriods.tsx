import type { TFunction } from "i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AppLanguage } from "@/lib/language";
import { clipInterval, compareIntervals, packIntervals, type DateRange, type MonthInfo } from "@/lib/journalTimeline";
import type { TransitInterval } from "@/types/journal";
import { aspectGlyph, bodyTone, dayFraction, intervalLabel, journalPointGlyph } from "./journalUi";

/**
 * The active intervals of the transit layer as bars on the timelines' shared day columns (DEC-021, DEC-024): the
 * year view draws Jupiter..Pluto in each month row, the week view every interval in its own lane. A diamond inside a
 * bar marks each date on which the aspect is exact. Selecting a bar shows its details (IntervalDetails).
 */

const pad2 = (n: number) => String(n).padStart(2, "0");
const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

/** The label of a bar plus what the view cuts off: "…; began before this year". */
function barLabel(t: TFunction, interval: TransitInterval, range: DateRange, language: AppLanguage, unit: "year" | "week"): string {
  const span = clipInterval(interval, range);
  const clauses = [intervalLabel(t, interval, range, language)];
  if (span?.startsBefore) clauses.push(t(unit === "year" ? "journal.interval.startedBeforeYear" : "journal.interval.startedBeforeWeek"));
  if (span?.endsAfter) clauses.push(t(unit === "year" ? "journal.interval.endsAfterYear" : "journal.interval.endsAfterWeek"));
  return clauses.join("; ");
}

/** A small arrow at the end of a year bar that goes on beyond the year. */
function ContinueArrow({ side }: { side: "before" | "after" }) {
  return (
    <svg
      viewBox="0 0 6 8"
      aria-hidden="true"
      className={cn("absolute top-[1px] h-2 w-1.5 fill-[#070a14]/80", side === "before" ? "left-px" : "right-px")}
    >
      <path d={side === "before" ? "M5 0 L0 4 L5 8 Z" : "M1 0 L6 4 L1 8 Z"} />
    </svg>
  );
}

interface PeriodBarsProps {
  t: TFunction;
  language: AppLanguage;
  selectedId: string | null;
  /** The bar that is the lane's tab stop. */
  tabStop: string | null;
  onSelect: (intervalId: string) => void;
  onFocusBar: (intervalId: string) => void;
}

/** The bars of one month row of the year view, on the month row's 31 day columns. */
export function YearPeriodRow({
  t,
  language,
  month,
  year,
  intervals,
  lanes,
  columns,
  selectedId,
  tabStop,
  onSelect,
  onFocusBar,
}: PeriodBarsProps & {
  month: MonthInfo;
  /** Jan 1..Dec 31 of the displayed year. */
  year: DateRange;
  /** Slow-body intervals overlapping the year. */
  intervals: TransitInterval[];
  /** Sub-lane of each interval for the whole year (packIntervals over the year). */
  lanes: Map<string, number>;
  /** The grid template of the month rows (label column + 31 day columns). */
  columns: string;
}) {
  const monthRange = { start: month.first, end: `${month.first.slice(0, 8)}${pad2(month.days)}` };
  const segments = intervals.flatMap((interval) => {
    const span = clipInterval(interval, monthRange);
    const yearSpan = clipInterval(interval, year);
    const lane = lanes.get(interval.id);
    return span && yearSpan && lane !== undefined ? [{ interval, span, yearSpan, lane }] : [];
  });
  if (segments.length === 0) return null;
  const rows = Math.max(...segments.map((s) => s.lane)) + 1;

  return (
    <div className={cn("grid pb-0.5", columns)} style={{ gridTemplateRows: `repeat(${rows}, 0.625rem)` }} data-period-rows={rows}>
      {segments.map(({ interval, span, yearSpan, lane }) => {
        // The segment where the interval enters the year carries the label; the other months repeat it for the eye only.
        const primary = span.from === yearSpan.from;
        const beforeYear = span.from === year.start && yearSpan.startsBefore;
        const afterYear = span.to === year.end && yearSpan.endsAfter;
        const selected = interval.id === selectedId;
        const label = barLabel(t, interval, year, language, "year");
        return (
          <button
            key={interval.id}
            type="button"
            data-marker="period"
            data-interval-id={interval.id}
            data-month={month.month}
            data-sub-lane={lane}
            data-from={span.from}
            data-to={span.to}
            {...(primary ? { "data-lane": "periods" } : { "aria-hidden": true as const })}
            {...(beforeYear ? { "data-starts-before": "true" } : {})}
            {...(afterYear ? { "data-ends-after": "true" } : {})}
            tabIndex={primary && tabStop === interval.id ? 0 : -1}
            aria-label={primary ? label : undefined}
            aria-pressed={primary ? selected : undefined}
            title={label}
            onFocus={() => onFocusBar(interval.id)}
            onClick={() => onSelect(interval.id)}
            style={{ gridColumn: `${Number(span.from.slice(8)) + 1} / ${Number(span.to.slice(8)) + 2}`, gridRow: lane + 1 }}
            className={cn("group relative min-w-0", FOCUS_RING)}
          >
            <span
              aria-hidden="true"
              className={cn(
                "absolute inset-x-0 top-[2px] h-1.5 transition-opacity",
                bodyTone(interval.body).bar,
                selected ? "opacity-100 ring-1 ring-white/85" : "opacity-55 group-hover:opacity-90",
                // A rounded end is a true start or end; a square one goes on in the next or previous month row.
                interval.start?.date === span.from && "rounded-l-full",
                interval.end?.date === span.to && "rounded-r-full",
              )}
            />
            {beforeYear && <ContinueArrow side="before" />}
            {afterYear && <ContinueArrow side="after" />}
          </button>
        );
      })}
      {segments.flatMap(({ interval, span, lane }) =>
        interval.exacts
          .filter((o) => o.date >= span.from && o.date <= span.to)
          .map((o) => (
            <span
              key={`${interval.id}:${o.id}`}
              aria-hidden="true"
              data-exact-date={o.date}
              data-interval-id={interval.id}
              className="pointer-events-none relative"
              style={{ gridColumn: Number(o.date.slice(8)) + 1, gridRow: lane + 1 }}
            >
              <span
                className="absolute top-[5px] size-[7px] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1px] bg-white shadow-[0_0_4px_rgba(255,255,255,0.75)]"
                style={{ left: `${dayFraction(o.time) * 100}%` }}
              />
            </span>
          )),
      )}
    </div>
  );
}

/** The "Active periods" lane of the week view: every interval active in the week as a bar over its days. */
export function WeekPeriodLane({
  t,
  language,
  days,
  intervals,
  selectedId,
  tabStop,
  onSelect,
  onFocusBar,
}: PeriodBarsProps & {
  /** Monday..Sunday of the displayed week. */
  days: string[];
  /** Every interval overlapping the week. */
  intervals: TransitInterval[];
}) {
  const week = { start: days[0], end: days[6] };
  const ordered = [...intervals].sort(compareIntervals);
  const lanes = packIntervals(ordered, week);
  const rows = lanes.size > 0 ? Math.max(...lanes.values()) + 1 : 0;

  return (
    <div className="space-y-1.5 border-t border-border/30 pt-2" data-week-periods="" role="group" aria-label={t("journal.timeline.periods")}>
      <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#8fb6ff]" aria-hidden="true">
        {t("journal.timeline.periods")}
      </p>
      {rows === 0 ? (
        <p className="text-xs text-muted-foreground">{t("journal.timeline.noPeriodsWeek")}</p>
      ) : (
        // A busy week has about fifty intervals in twenty-odd rows (mostly the Moon's), so the rows stay compact.
        <div className="grid grid-cols-7 gap-x-1.5 gap-y-1" style={{ gridTemplateRows: `repeat(${rows}, 1.125rem)` }}>
          {ordered.map((interval) => {
            const span = clipInterval(interval, week);
            const lane = lanes.get(interval.id);
            if (!span || lane === undefined) return null;
            const selected = interval.id === selectedId;
            const label = barLabel(t, interval, week, language, "week");
            return (
              <button
                key={interval.id}
                type="button"
                data-marker="period"
                data-lane="week-periods"
                data-interval-id={interval.id}
                data-sub-lane={lane}
                data-from={span.from}
                data-to={span.to}
                {...(span.startsBefore ? { "data-starts-before": "true" } : {})}
                {...(span.endsAfter ? { "data-ends-after": "true" } : {})}
                tabIndex={tabStop === interval.id ? 0 : -1}
                aria-label={label}
                aria-pressed={selected}
                title={label}
                onFocus={() => onFocusBar(interval.id)}
                onClick={() => onSelect(interval.id)}
                style={{ gridColumn: `${days.indexOf(span.from) + 1} / ${days.indexOf(span.to) + 2}`, gridRow: lane + 1 }}
                className={cn(
                  "relative flex min-w-0 items-center gap-0.5 overflow-hidden rounded-md border px-1 text-left transition-colors",
                  bodyTone(interval.body).soft,
                  selected ? "border-white/80 ring-1 ring-white/60" : "hover:border-white/50",
                  // A square end with an arrow: the interval goes on beyond the week.
                  span.startsBefore && "rounded-l-none",
                  span.endsAfter && "rounded-r-none",
                  FOCUS_RING,
                )}
              >
                {span.startsBefore && <ChevronLeft className="size-3 shrink-0 opacity-80" aria-hidden="true" />}
                <span aria-hidden="true" className="truncate whitespace-nowrap text-[12px] leading-none [font-family:serif]">
                  {journalPointGlyph(interval.body)} {aspectGlyph(interval.aspect)} {journalPointGlyph(interval.target)}
                </span>
                {span.endsAfter && <ChevronRight className="ml-auto size-3 shrink-0 opacity-80" aria-hidden="true" />}
              </button>
            );
          })}
          {ordered.flatMap((interval) => {
            const lane = lanes.get(interval.id);
            if (lane === undefined) return [];
            return interval.exacts
              .filter((o) => days.includes(o.date))
              .map((o) => (
                <span
                  key={`${interval.id}:${o.id}`}
                  aria-hidden="true"
                  data-exact-date={o.date}
                  data-interval-id={interval.id}
                  className="pointer-events-none relative"
                  style={{ gridColumn: days.indexOf(o.date) + 1, gridRow: lane + 1 }}
                >
                  <span
                    className="absolute bottom-px size-1.5 -translate-x-1/2 translate-y-1/2 rotate-45 rounded-[1px] bg-white shadow-[0_0_4px_rgba(255,255,255,0.75)]"
                    style={{ left: `${dayFraction(o.time) * 100}%` }}
                  />
                </span>
              ));
          })}
        </div>
      )}
    </div>
  );
}
