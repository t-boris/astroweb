import { useSyncExternalStore } from "react";
import { isMusicBackgroundId, type MusicBackgroundId } from "@astroweb/chart-core";

/**
 * The listener's chart music choices, remembered in this browser (chart music DEC-006, REQ-003, REQ-004): the
 * background and endless play. One record serves the single chart and the duet, so both show the same choice.
 * Not stored in the profile and never sent anywhere.
 */
export interface ChartMusicPrefs {
  readonly background: MusicBackgroundId;
  readonly loop: boolean;
}

/** First use: no background, playback stops after one cycle. */
export const DEFAULT_CHART_MUSIC_PREFS: ChartMusicPrefs = Object.freeze({ background: "none", loop: false });

/** Where the choices are remembered on the device. */
export const CHART_MUSIC_PREFS_KEY = "astroweb:chartMusic:prefs:v1";

type PrefsStorage = Pick<Storage, "getItem" | "setItem">;

/** The device's storage, or null where there is none (a server render) or it may not be used (blocked cookies). */
function deviceStorage(): PrefsStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The remembered choices; anything missing or unreadable falls back to the defaults, field by field. Never throws. */
export function loadChartMusicPrefs(storage: PrefsStorage | null = deviceStorage()): ChartMusicPrefs {
  if (!storage) return DEFAULT_CHART_MUSIC_PREFS;
  try {
    const raw = storage.getItem(CHART_MUSIC_PREFS_KEY);
    if (!raw) return DEFAULT_CHART_MUSIC_PREFS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_CHART_MUSIC_PREFS;
    const stored = parsed as Partial<Record<keyof ChartMusicPrefs, unknown>>;
    return {
      background: isMusicBackgroundId(stored.background) ? stored.background : DEFAULT_CHART_MUSIC_PREFS.background,
      loop: typeof stored.loop === "boolean" ? stored.loop : DEFAULT_CHART_MUSIC_PREFS.loop,
    };
  } catch {
    return DEFAULT_CHART_MUSIC_PREFS;
  }
}

/** Remembers the choices on the device; a full or blocked storage keeps them for this visit only. */
export function saveChartMusicPrefs(prefs: ChartMusicPrefs, storage: PrefsStorage | null = deviceStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(CHART_MUSIC_PREFS_KEY, JSON.stringify({ background: prefs.background, loop: prefs.loop }));
  } catch {
    // Nothing to do: the choices still apply until the page is reloaded.
  }
}

// One live copy for the page: the single chart and the duet sit on the same tab and follow each other.
let current: ChartMusicPrefs | null = null;
const listeners = new Set<() => void>();

/** Calls `listener` after every change of the choices; returns the function that stops it. */
export function subscribeChartMusicPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current choices of the page, read from the device on first use. */
export function getChartMusicPrefs(): ChartMusicPrefs {
  if (current === null) current = loadChartMusicPrefs();
  return current;
}

/** A server render (and a static test render) always shows the defaults. */
function readDefaults(): ChartMusicPrefs {
  return DEFAULT_CHART_MUSIC_PREFS;
}

/** Changes some of the choices, remembers them on the device and updates every chart music panel on the page. */
export function updateChartMusicPrefs(patch: Partial<ChartMusicPrefs>): void {
  const next: ChartMusicPrefs = { ...getChartMusicPrefs(), ...patch };
  current = next;
  saveChartMusicPrefs(next);
  for (const listener of listeners) listener();
}

/** The remembered choices and the function that changes them. */
export function useChartMusicPrefs(): readonly [ChartMusicPrefs, (patch: Partial<ChartMusicPrefs>) => void] {
  const prefs = useSyncExternalStore(subscribeChartMusicPrefs, getChartMusicPrefs, readDefaults);
  return [prefs, updateChartMusicPrefs] as const;
}
