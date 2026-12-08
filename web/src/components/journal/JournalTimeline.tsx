import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronLeft, ChevronRight, Loader2, MapPin, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import { toAppLanguage } from "@/lib/language";
import type { CalendarFilters, TransitSelection } from "@/lib/calendarModel";
import {
  MAX_JOURNAL_DATE,
  MAX_JOURNAL_YEAR,
  MIN_JOURNAL_DATE,
  MIN_JOURNAL_YEAR,
  formatWeekRange,
  rangeOf,
  yearOf,
  type JournalZoom,
} from "@/lib/journalTimeline";
import type { JournalAngles, JournalEntry, TransitInterval, TransitOccurrence } from "@/types/journal";
import { CalendarWeek, type CalendarTransits } from "./CalendarWeek";
import { CalendarYear } from "./CalendarYear";
import { FOCUS_RING } from "./journalUi";

/** What the transit layer shows: hidden (the default, the layer is optional), being calculated, failed, or ready. */
export type TransitLayerView =
  | { visible: false }
  | { visible: true; status: "loading" | "error" }
  | {
      visible: true;
      status: "ready";
      occurrences: TransitOccurrence[];
      /** Every interval overlapping the displayed range (DEC-021). */
      intervals: TransitInterval[];
      timeKnown: boolean;
      /** Which place the ASC and MC targets use (DEC-022); null when the birth time is unknown. */
      angles: JournalAngles | null;
    };

export interface JournalTimelineProps {
  zoom: JournalZoom;
  /** The date in focus (YYYY-MM-DD); the year view shows its year, the week view its Monday..Sunday. */
  focusDate: string;
  /** Today in the journal's stored zone. */
  today: string;
  entries: JournalEntry[];
  selectedEntryId: string | null;
  transits: TransitLayerView;
  /** Which tiers the week shows (DEC-027). */
  filters: CalendarFilters;
  onFiltersChange: (filters: CalendarFilters) => void;
  /** The transit whose explanation is open, and where (DEC-026). */
  selection: TransitSelection | null;
  /** An item was selected (selecting it again closes it); null closes the open explanation. */
  onSelectTransit: (selection: TransitSelection | null) => void;
  onSelectEntry: (entryId: string) => void;
  /** A month heading of the year: open the week of this date with the date in focus. */
  onOpenWeek: (date: string) => void;
  onFocusDate: (date: string) => void;
  onNavigate: (step: -1 | 1) => void;
  onToday: () => void;
  onZoomChange: (zoom: JournalZoom) => void;
  onToggleLayer: (visible: boolean) => void;
  onRetryTransits: () => void;
}

/**
 * The calendar of a profile (DEC-012): navigation, the Year / Week scale and the "Show transits" switch, then the week
 * (DEC-013) or the year (DEC-027) view of the owner's events and, when the layer is on, the transits in words and
 * colour. Props only: the container owns the data, the selections and the requests.
 */
export function JournalTimeline(props: JournalTimelineProps) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const layerId = useId();
  const { zoom, focusDate, transits } = props;

  const range = rangeOf(zoom, focusDate);
  const year = yearOf(focusDate);
  const ready: CalendarTransits | null = useMemo(
    () => (transits.visible && transits.status === "ready" ? { occurrences: transits.occurrences, intervals: transits.intervals } : null),
    [transits],
  );

  const canGoBack = zoom === "year" ? year > MIN_JOURNAL_YEAR : range.start > MIN_JOURNAL_DATE;
  const canGoForward = zoom === "year" ? year < MAX_JOURNAL_YEAR : range.end < MAX_JOURNAL_DATE;
  const periodLabel = zoom === "year" ? String(year) : formatWeekRange(range, language);

  return (
    <section className="ds-card min-w-0 space-y-4 p-4 sm:p-5" aria-label={t("journal.timeline.label")} data-journal-timeline={zoom}>
      {/* Navigation, scale and the transit layer switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => props.onNavigate(-1)}
            disabled={!canGoBack}
            aria-label={zoom === "year" ? t("journal.timeline.previousYear") : t("journal.timeline.previousWeek")}
            className={cn(
              "inline-flex size-8 items-center justify-center rounded-md border border-border/60 bg-background/50 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground disabled:opacity-40",
              FOCUS_RING,
            )}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <h3 className="min-w-[9.5rem] px-1 text-center font-serif text-lg leading-tight text-foreground" aria-live="polite">
            {periodLabel}
          </h3>
          <button
            type="button"
            onClick={() => props.onNavigate(1)}
            disabled={!canGoForward}
            aria-label={zoom === "year" ? t("journal.timeline.nextYear") : t("journal.timeline.nextWeek")}
            className={cn(
              "inline-flex size-8 items-center justify-center rounded-md border border-border/60 bg-background/50 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground disabled:opacity-40",
              FOCUS_RING,
            )}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          <Button type="button" variant="outline" size="sm" className="ml-1 rounded-full text-xs" onClick={props.onToday}>
            {t("journal.timeline.today")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <HelpBubble helpKey="journal.zoom">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{t("journal.timeline.zoom")}</span>
            </HelpBubble>
            <div className="inline-flex rounded-full border border-border/60 bg-background/50 p-1" role="group" aria-label={t("journal.timeline.zoom")}>
              {(["year", "week"] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  aria-pressed={zoom === z}
                  onClick={() => props.onZoomChange(z)}
                  className={cn(
                    "min-h-7 rounded-full px-3.5 py-0.5 text-xs font-medium transition-colors",
                    FOCUS_RING,
                    zoom === z ? "bg-primary/20 text-[#8fb6ff] ring-1 ring-primary/60" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {z === "year" ? t("journal.timeline.year") : t("journal.timeline.week")}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <HelpBubble helpKey="journal.layer" actionable label={t("journal.timeline.layer")}>
              <Switch id={layerId} checked={transits.visible} onCheckedChange={(on) => props.onToggleLayer(on)} />
            </HelpBubble>
            <Label htmlFor={layerId} className="cursor-pointer text-sm font-normal text-foreground/90">
              {t("journal.timeline.layer")}
            </Label>
          </div>
        </div>
      </div>

      {transits.visible && transits.status !== "ready" && (
        <TransitLayerStatus t={t} status={transits.status} onRetry={props.onRetryTransits} />
      )}

      {zoom === "year" ? (
        <CalendarYear
          year={year}
          today={props.today}
          entries={props.entries}
          selectedEntryId={props.selectedEntryId}
          transits={ready}
          filters={props.filters}
          selection={props.selection}
          onSelectTransit={props.onSelectTransit}
          onSelectEntry={props.onSelectEntry}
          onOpenWeek={props.onOpenWeek}
        />
      ) : (
        <CalendarWeek
          range={range}
          focusDate={focusDate}
          today={props.today}
          entries={props.entries}
          selectedEntryId={props.selectedEntryId}
          transits={ready}
          filters={props.filters}
          onFiltersChange={props.onFiltersChange}
          selection={props.selection}
          onSelectTransit={props.onSelectTransit}
          onSelectEntry={props.onSelectEntry}
          onFocusDate={props.onFocusDate}
        />
      )}

      {transits.visible && transits.status === "ready" && transits.angles && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-journal-angles={transits.angles.source}>
          <MapPin className="mt-px size-3.5 shrink-0 text-[#8fb6ff]" aria-hidden="true" />
          <span className="min-w-0 break-words">
            {t(transits.angles.source === "relocation" ? "journal.timeline.anglesRelocation" : "journal.timeline.anglesBirth", {
              place: transits.angles.place,
            })}
          </span>
        </p>
      )}
      {transits.visible && transits.status === "ready" && !transits.timeKnown && (
        <p className="text-xs text-muted-foreground">{t("journal.timeline.noTimeAngles")}</p>
      )}
    </section>
  );
}

/** The transit layer while it cannot show transits: a quiet loading line, or the unavailable message with Retry. */
function TransitLayerStatus({ t, status, onRetry }: { t: TFunction; status: "loading" | "error"; onRetry: () => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-transit-lane-status={status}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed border-[#8fb6ff]/35 bg-[#8fb6ff]/5 px-3 py-2 text-xs text-muted-foreground"
    >
      <span className="font-medium uppercase tracking-[0.14em] text-[#8fb6ff]">{t("journal.timeline.transits")}</span>
      {status === "loading" ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="size-3.5 animate-spin text-[#8fb6ff]" aria-hidden="true" />
          {t("journal.timeline.transitsLoading")}
        </span>
      ) : (
        <>
          <span>{t("journal.timeline.transitsUnavailable")}</span>
          <Button type="button" variant="outline" size="xs" onClick={onRetry} className="rounded-full">
            <RotateCcw aria-hidden="true" />
            {t("journal.retry")}
          </Button>
        </>
      )}
    </div>
  );
}
