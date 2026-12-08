import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Globe2, Loader2, Lock, LogIn, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuthUser } from "@/lib/useAuthUser";
import { ensureSignedIn } from "@/lib/contentSync";
import { browserTimeZone, localDateIso } from "@/lib/localDay";
import { toAppLanguage } from "@/lib/language";
import { journalErrorOf } from "@/lib/journalErrors";
import {
  loadCalendarFilters,
  saveCalendarFilters,
  shownOnly,
  toggleSelection,
  type CalendarFilters,
  type TransitSelection,
} from "@/lib/calendarModel";
import {
  MAX_JOURNAL_DATE,
  MAX_JOURNAL_YEAR,
  MIN_JOURNAL_DATE,
  MIN_JOURNAL_YEAR,
  addDays,
  rangeKey,
  rangeOf,
  shiftYear,
  transitsForRange,
  yearOf,
  type DateRange,
  type JournalZoom,
  type TransitCache,
} from "@/lib/journalTimeline";
import {
  deleteJournalEntry,
  getJournal,
  getJournalTransits,
  saveJournalEntry,
  tailorJournalQuestion,
} from "@/api/journal";
import type { GetJournalResponse, JournalEntry } from "@/types/journal";
import { JournalTimeline, type TransitLayerView } from "./JournalTimeline";
import { JournalEntryPanel, type JournalEntryPatch } from "./JournalEntryPanel";
import type { TailorAttempt } from "./ReflectionQuestion";
import type { Coincidences } from "./CoincidenceBlock";

export interface JournalViewProps {
  profileId: string;
  /** This browser's device id, for the sign-in claim (ensureSignedIn). */
  ownerDeviceId: string;
}

type LoadState = { status: "loading" } | { status: "denied" } | { status: "error" } | { status: "ready"; data: GetJournalResponse };

/** Entries in the server's order: by date, then by creation time (API contract 1). */
function sortEntries(entries: JournalEntry[]): JournalEntry[] {
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

/** A range the server accepts: never before 1900-01-01 or after 2100-12-31. */
function clampRange(range: DateRange): DateRange {
  return {
    start: range.start < MIN_JOURNAL_DATE ? MIN_JOURNAL_DATE : range.start,
    end: range.end > MAX_JOURNAL_DATE ? MAX_JOURNAL_DATE : range.end,
  };
}

/**
 * The Calendar tab of a profile (DEC-012; the journal's data and callables keep their names). Signed-out visitors get a
 * sign-in card; the owner gets the week or year of events and transits and the entry editor. Mounted with
 * `key={profile.id}`, so another profile starts from scratch.
 */
export function JournalView({ profileId, ownerDeviceId }: JournalViewProps) {
  const { t, i18n } = useTranslation();
  const language = toAppLanguage(i18n.resolvedLanguage);
  const { user, ready } = useAuthUser();
  const uid = user?.uid ?? null;

  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [reloadSeq, setReloadSeq] = useState(0);
  const [signingIn, setSigningIn] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<JournalZoom>("year");
  /** Set to today in the journal's zone when the journal loads. */
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [layerOn, setLayerOn] = useState(false);
  /** The transit whose explanation is open and the place it was selected in (DEC-026): one at a time. */
  const [transitSelection, setTransitSelection] = useState<TransitSelection | null>(null);
  /** Which tiers the week shows, remembered on the device (DEC-027). */
  const [filters, setFilters] = useState<CalendarFilters>(() => loadCalendarFilters());
  const [transitCache, setTransitCache] = useState<TransitCache>({});

  useEffect(() => {
    if (!ready || !uid) return;
    let cancelled = false;
    getJournal(profileId, browserTimeZone())
      .then((data) => {
        if (cancelled) return;
        setLoad({ status: "ready", data: { ...data, entries: sortEntries(data.entries) } });
        // The view opens on today in the journal's zone and stays there until the owner moves it.
        setFocusDate((current) => current ?? localDateIso(new Date(), data.journal.timeZone));
      })
      .catch((error) => {
        if (!cancelled) setLoad({ status: journalErrorOf(error) === "denied" ? "denied" : "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [ready, uid, profileId, reloadSeq]);

  const data = load.status === "ready" ? load.data : null;
  const journalZone = data?.journal.timeZone ?? "UTC";
  const today = localDateIso(new Date(), journalZone);
  const focus = focusDate ?? today;
  const range = rangeOf(zoom, focus);
  const rangeStart = range.start;
  const rangeEnd = range.end;

  const transitLookup = useMemo(
    () => transitsForRange(transitCache, clampRange({ start: rangeStart, end: rangeEnd })),
    [transitCache, rangeStart, rangeEnd],
  );
  const transits = useMemo(
    (): TransitLayerView =>
      !layerOn
        ? { visible: false }
        : transitLookup.status === "ready"
          ? {
              visible: true,
              status: "ready",
              occurrences: transitLookup.occurrences,
              intervals: transitLookup.intervals,
              timeKnown: transitLookup.timeKnown,
              angles: transitLookup.angles,
            }
          : { visible: true, status: transitLookup.status === "error" ? "error" : "loading" },
    [layerOn, transitLookup],
  );

  const entries = useMemo(() => data?.entries ?? [], [data]);
  const selectedEntry = entries.find((e) => e.id === selectedId) ?? null;
  // The shown exact transits of the selected entry's date and, separately, the shown intervals active on it (DEC-027).
  const coincidences = useMemo((): Coincidences | null => {
    if (!layerOn || !selectedEntry) return null;
    const lookup = transitsForRange(transitCache, { start: selectedEntry.date, end: selectedEntry.date });
    if (lookup.status !== "ready") return null;
    return {
      date: selectedEntry.date,
      occurrences: shownOnly(lookup.occurrences, filters),
      intervals: shownOnly(lookup.intervals, filters),
    };
  }, [layerOn, selectedEntry, transitCache, filters]);

  /** Asks for the transits of a range unless the cache already covers or is loading it. */
  function requestTransits(target: DateRange, force = false) {
    if (!data) return;
    const wanted = clampRange(target);
    const known = transitsForRange(transitCache, wanted).status;
    if (!force && known !== "missing") return;
    const key = rangeKey(wanted);
    setTransitCache((cache) => ({ ...cache, [key]: { status: "loading" } }));
    getJournalTransits(profileId, wanted.start, wanted.end, data.journal.timeZone)
      .then((res) =>
        setTransitCache((cache) => ({
          ...cache,
          [key]: {
            status: "ready",
            occurrences: res.occurrences,
            // While a deploy rolls out, a server from before DEC-021 sends neither; the exact markers still work.
            intervals: res.intervals ?? [],
            timeKnown: res.timeKnown,
            angles: res.angles ?? null,
          },
        })),
      )
      .catch(() => setTransitCache((cache) => ({ ...cache, [key]: { status: "error" } })));
  }

  /** Every move of the view goes through here, so a visible layer always asks for what it shows. */
  function showView(nextZoom: JournalZoom, nextFocus: string, layer = layerOn) {
    setZoom(nextZoom);
    setFocusDate(nextFocus);
    if (layer) requestTransits(rangeOf(nextZoom, nextFocus));
  }

  function navigate(step: -1 | 1) {
    if (zoom === "year") {
      const year = yearOf(focus) + step;
      if (year < MIN_JOURNAL_YEAR || year > MAX_JOURNAL_YEAR) return;
      showView("year", shiftYear(focus, step));
    } else {
      showView("week", addDays(focus, step * 7));
    }
  }

  function changeFilters(next: CalendarFilters) {
    setFilters(next);
    saveCalendarFilters(next);
  }

  /** Opens an explanation; selecting the open one again closes it, and null closes whatever is open. */
  function selectTransit(next: TransitSelection | null) {
    setTransitSelection((current) => (next ? toggleSelection(current, next) : null));
  }

  function toggleLayer(on: boolean) {
    setLayerOn(on);
    if (on) requestTransits(range);
  }

  function selectEntry(entryId: string) {
    const entry = entries.find((e) => e.id === entryId);
    setSelectedId(entryId);
    if (entry) showView(zoom, entry.date);
  }

  function replaceEntries(update: (list: JournalEntry[]) => JournalEntry[]) {
    setLoad((state) => (state.status === "ready" ? { status: "ready", data: { ...state.data, entries: sortEntries(update(state.data.entries)) } } : state));
  }

  async function createEntry(input: { date: string; note: string }): Promise<JournalEntry> {
    const entry = await saveJournalEntry({ profileId, date: input.date, note: input.note, timeZone: browserTimeZone() });
    replaceEntries((list) => [...list.filter((e) => e.id !== entry.id), entry]);
    setSelectedId(entry.id);
    showView(zoom, entry.date);
    return entry;
  }

  async function updateEntry(entryId: string, patch: JournalEntryPatch): Promise<JournalEntry> {
    const entry = await saveJournalEntry({ profileId, entryId, ...patch });
    replaceEntries((list) => list.map((e) => (e.id === entry.id ? entry : e)));
    if (patch.date) showView(zoom, entry.date);
    return entry;
  }

  async function deleteEntry(entryId: string): Promise<void> {
    await deleteJournalEntry(profileId, entryId);
    replaceEntries((list) => list.filter((e) => e.id !== entryId));
    setSelectedId((current) => (current === entryId ? null : current));
  }

  /** Re-reads the journal (entries, quota) without dropping the view state. */
  async function refreshJournal(): Promise<void> {
    try {
      const fresh = await getJournal(profileId, browserTimeZone());
      setLoad({ status: "ready", data: { ...fresh, entries: sortEntries(fresh.entries) } });
    } catch {
      // Keep what is on screen; the next attempt reloads again.
    }
  }

  async function tailorEntry(entry: JournalEntry): Promise<TailorAttempt> {
    if (!data) return { kind: "outcome", outcome: "provider_failed" };
    try {
      const res = await tailorJournalQuestion({
        profileId,
        entryId: entry.id,
        noteText: entry.note,
        confirmed: true,
        language,
      });
      replaceEntries((list) => list.map((e) => (e.id === res.entry.id ? res.entry : e)));
      if (res.outcome === "limit_reached") {
        setLoad((state) =>
          state.status === "ready"
            ? { status: "ready", data: { ...state.data, tailorQuota: { ...state.data.tailorQuota, used: state.data.tailorQuota.limit } } }
            : state,
        );
      }
      return { kind: "outcome", outcome: res.outcome };
    } catch (error) {
      const kind = journalErrorOf(error);
      if (kind === "note_changed" || kind === "confirmation_required") {
        await refreshJournal();
        return { kind: "ask_again" };
      }
      // Timeouts, network and server errors end like a provider failure: the general question (DEC-004).
      return { kind: "outcome", outcome: "provider_failed" };
    }
  }

  async function signIn() {
    // The popup must open from the click itself, before anything else is awaited.
    const pending = ensureSignedIn(ownerDeviceId);
    setSigningIn(true);
    await pending;
    setSigningIn(false);
  }

  const header = (
    <section className="ds-card space-y-2 p-5">
      <div className="flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-[#e8c969]">
        <CalendarDays className="size-3.5" aria-hidden="true" />
        <span>{t("journal.eyebrow")}</span>
      </div>
      <h2 className="font-serif text-2xl text-foreground">{t("journal.title")}</h2>
      <p className="max-w-2xl text-sm text-muted-foreground">{t("journal.subtitle")}</p>
      {data && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3.5 text-[#8fb6ff]" aria-hidden="true" />
            {t("journal.private")}
          </span>
          <span className="inline-flex items-center gap-1.5" data-journal-zone={data.journal.timeZone}>
            <Globe2 className="size-3.5 text-[#8fb6ff]" aria-hidden="true" />
            {t("journal.timeZone", { zone: data.journal.timeZone })}
          </span>
        </div>
      )}
    </section>
  );

  if (!ready) {
    return (
      <div className="space-y-5">
        {header}
        <JournalLoading text={t("journal.loading")} />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-5">
        {header}
        <section className="ds-card flex flex-col items-start gap-3 border-[#e8c969]/35 p-5 sm:flex-row sm:items-center sm:justify-between" data-journal-signed-out="">
          <div className="space-y-1">
            <h3 className="font-serif text-lg text-foreground">{t("journal.signedOut.title")}</h3>
            <p className="text-sm text-muted-foreground">{t("journal.signedOut.text")}</p>
          </div>
          <Button
            type="button"
            onClick={() => void signIn()}
            disabled={signingIn}
            className="shrink-0 bg-[#e8c969] text-[#1a1606] hover:bg-[#f2dd9a]"
          >
            <LogIn aria-hidden="true" />
            {t("journal.signedOut.action")}
          </Button>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}
      {load.status === "loading" && <JournalLoading text={t("journal.loading")} />}
      {load.status === "denied" && (
        <div role="alert" className="ds-card border-destructive/40 p-5 text-sm text-foreground/90">
          {t("journal.denied")}
        </div>
      )}
      {load.status === "error" && (
        <div role="alert" className="ds-card flex flex-wrap items-center justify-between gap-3 border-destructive/50 p-5 text-sm">
          <p className="text-destructive">{t("journal.loadFailed")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoad({ status: "loading" });
              setReloadSeq((n) => n + 1);
            }}
          >
            <RotateCcw aria-hidden="true" />
            {t("journal.retry")}
          </Button>
        </div>
      )}
      {data && (
        <>
          <JournalTimeline
            zoom={zoom}
            focusDate={focus}
            today={today}
            entries={entries}
            selectedEntryId={selectedId}
            transits={transits}
            filters={filters}
            onFiltersChange={changeFilters}
            selection={transitSelection}
            onSelectTransit={selectTransit}
            onSelectEntry={selectEntry}
            onOpenWeek={(date) => showView("week", date)}
            onFocusDate={(date) => showView(zoom, date)}
            onNavigate={navigate}
            onToday={() => showView(zoom, today)}
            onZoomChange={(z) => showView(z, focus)}
            onToggleLayer={toggleLayer}
            onRetryTransits={() => requestTransits(range, true)}
          />
          <JournalEntryPanel
            entries={entries}
            selectedEntry={selectedEntry}
            focusDate={focus}
            quota={data.tailorQuota}
            coincidences={coincidences}
            transitSelection={transitSelection}
            onSelectTransit={selectTransit}
            onSelectEntry={selectEntry}
            onCreate={createEntry}
            onUpdate={updateEntry}
            onDelete={deleteEntry}
            onTailor={tailorEntry}
          />
        </>
      )}
    </div>
  );
}

function JournalLoading({ text }: { text: string }) {
  return (
    <div className="ds-card flex items-center justify-center gap-2.5 p-8 text-sm text-muted-foreground" role="status" aria-live="polite">
      <Loader2 className="size-4 animate-spin text-[#8fb6ff]" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}
