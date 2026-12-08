import type { ChartResult } from "@/types";

export type BirthSkyInitialFocus = "overview" | "asc";

export interface NatalChartBirthSkyConfig {
  /** True when the birth sky is available for this profile (known birth time). */
  available: boolean;
  /**
   * The birthplace natal chart calculated for the same birth instant and selected house system.
   * In natal mode this is the displayed chart; in relocation mode this is the separately fetched
   * birthplace chart so the profile keeps its active relocation mode and location (DEC-003).
   */
  birthChart: ChartResult | null;
  /** True while the birthplace chart is being fetched (relocation mode). */
  loading?: boolean;
  /** Error message if the birthplace chart failed to load. */
  error?: string | null;
  /** Retry callback when loading the birthplace chart failed. */
  onRetry?: () => void;
  /** Human-readable birthplace name for the context header. */
  birthPlaceName?: string | null;
  /** Birth date (YYYY-MM-DD) for context display. */
  birthDate?: string | null;
  /** Birth local time (HH:mm) for context display. */
  birthTime?: string | null;
  /**
   * Active relocation place name when the birth-sky flow is opened from relocation mode.
   * Non-null signals that exiting the flow returns to the original relocation wheel (DEC-003).
   */
  relocatedFrom?: string | null;
}

export interface BirthSkyFlowProps {
  /** Birthplace natal chart used for both the sky view and the wheel at morph = 1 (AC2). */
  birthChart: ChartResult | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  birthPlaceName?: string | null;
  birthDate?: string | null;
  birthTime?: string | null;
  /** Non-null when opened from relocation mode (DEC-003). */
  relocatedFrom?: string | null;
  /** Initial camera focus when the flow opens: "overview" (both hemispheres) or "asc" (eastern horizon). */
  initialFocus: BirthSkyInitialFocus;
  /** Monotonic trigger counter incremented each time "Show in sky" is invoked while already open. */
  focusRequestId?: number;
  /** Initial morph progress (0 = birth sky, 1 = natal wheel). Defaults to 0. */
  initialMorph?: number;
  /** Initial selected/tracked planet id (persists across sky -> wheel transition). */
  initialTrackedPlanetId?: string | null;
  /** Shared aspect filters from NatalChart so the morphed wheel matches the active filters. */
  activeFilters: ReadonlySet<string>;
  showSymbols: boolean;
  /** Called when the user exits the birth-sky flow back to the active (natal or relocation) wheel. */
  onExit: (lastSelectedId: string | null) => void;
}
