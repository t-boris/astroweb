import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  Globe2,
  HelpCircle,
  Loader2,
  MapPin,
  Plane,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import {
  buildGoalRecommendations,
  computeGoalZoneOverlay,
  DESTINATION_GOALS,
  evaluateCatalogForGoal,
  evaluateLocationForGoal,
  findWorldCityById,
  formatCityLabel,
  formatLocalDateTime,
  GOAL_RULES,
  searchWorldCities,
  WORLD_CITIES,
  WORLD_REGIONS,
  type BirthTimeIntervalInput,
  type DestinationCityResult,
  type DestinationGoal,
  type DestinationMapResponse,
  type DestinationMode,
  type TripCurrency,
  type VerifyDestinationTripsResponse,
  type WorldCity,
  type WorldRegion,
} from "@astroweb/chart-core";
import {
  fetchDestinationMap,
  verifyDestinationTrips,
} from "@/api/destinationMap";
import { HelpBubble } from "@/components/HelpBubble";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toAppLanguage, type AppLanguage } from "@/lib/language";
import { cn } from "@/lib/utils";
import type { Profile } from "@/types";
import { DestinationCityCard } from "./DestinationCityCard";
import { WorldZoneMap, type MapFocusTarget } from "./WorldZoneMap";

export interface GlobalDestinationMapViewProps {
  profile: Profile;
  ownerDeviceId: string;
  /** Optional initial server response for deterministic unit/SSR testing. */
  initialData?: DestinationMapResponse | null;
  /** Optional initial trip response for deterministic unit/SSR testing. */
  initialTripResponse?: VerifyDestinationTripsResponse | null;
  /** Optional initial mode/goal/city/demo overrides for testing or deep links. */
  initialMode?: DestinationMode;
  initialGoal?: DestinationGoal;
  initialSelectedCityId?: string | null;
  initialDemo?: boolean;
}

const SYMMETRIC_PRESETS: readonly number[] = [5, 10, 15, 30, 60];
const CURRENCIES: readonly TripCurrency[] = ["USD", "EUR", "GBP"];
const MAX_TRIP_CITIES = 25;
const CURRENT_CITY_SYNTHETIC_ID = "__current_city__";
const HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function formatSep(deg: number, lang: AppLanguage): string {
  const locale = lang === "ru" ? "ru-RU" : "en-US";
  return `${new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(deg)}°`;
}

function formatFareCompact(
  amount: number,
  currency: string,
  lang: AppLanguage,
): string {
  const locale = lang === "ru" ? "ru-RU" : "en-US";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${Math.round(amount)} ${currency.toUpperCase()}`;
  }
}

function isoDateFromUtc(utcIso: string | null | undefined): string | null {
  if (!utcIso) return null;
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getDefaultOriginCityId(
  data: DestinationMapResponse | null,
  profile: Profile,
): string {
  const matchedId = data?.currentCity?.matchedCatalogCityId;
  if (matchedId && findWorldCityById(matchedId)) {
    return matchedId;
  }
  const byTz = WORLD_CITIES.find(
    (c) => c.timezone === profile.timezone && c.iata !== null,
  );
  if (byTz) return byTz.id;
  return "london-gb";
}

function getYearOptions(currentUtcYear: number): number[] {
  const start = Math.min(currentUtcYear - 1, 2026);
  const end = Math.max(currentUtcYear + 5, 2028);
  const years: number[] = [];
  for (let y = start; y <= end; y++) {
    years.push(y);
  }
  if (!years.includes(2027)) {
    years.push(2027);
    years.sort((a, b) => a - b);
  }
  return years;
}

function defaultBirthTimeIntervalForProfile(
  profile: Profile,
  isDemo: boolean,
): BirthTimeIntervalInput | undefined {
  if (isDemo || profile.timeUnknown) return undefined;
  const half = profile.birthEstimate?.timeAccuracyMinutes;
  if (typeof half === "number" && Number.isFinite(half) && half > 0) {
    return { kind: "symmetric", halfWidthMinutes: Math.round(half) };
  }
  return undefined;
}

function goalAccentClasses(goal: DestinationGoal, active: boolean): string {
  if (!active) {
    return "border-border/50 bg-background/25 text-muted-foreground hover:border-primary/50 hover:text-foreground";
  }
  switch (goal) {
    case "public-role":
      return "border-[#e8c969]/70 bg-[#e8c969]/12 text-foreground shadow-[0_0_24px_-12px_rgba(232,201,105,0.65)]";
    case "partnership":
      return "border-[#f48fb1]/70 bg-[#f48fb1]/12 text-foreground shadow-[0_0_24px_-12px_rgba(244,143,177,0.65)]";
    case "home-family":
      return "border-[#8fb6ff]/70 bg-[#8fb6ff]/12 text-foreground shadow-[0_0_24px_-12px_rgba(143,182,255,0.65)]";
  }
}

function goalRuleAccentText(goal: DestinationGoal): string {
  switch (goal) {
    case "public-role":
      return "text-[#f2dd9a]";
    case "partnership":
      return "text-[#f8b4cb]";
    case "home-family":
      return "text-[#8fb6ff]";
  }
}

export function GlobalDestinationMapView({
  profile,
  ownerDeviceId,
  initialData = null,
  initialTripResponse = null,
  initialMode,
  initialGoal,
  initialSelectedCityId = null,
  initialDemo,
}: GlobalDestinationMapViewProps) {
  const { t, i18n } = useTranslation();
  const lang = toAppLanguage(i18n.language);

  const currentUtcYear = useMemo(() => new Date().getUTCFullYear(), []);
  const yearOptions = useMemo(
    () => getYearOptions(currentUtcYear),
    [currentUtcYear],
  );

  const resolvedInitialDemo = initialDemo ?? initialData?.isDemo ?? false;
  const resolvedInitialMode: DestinationMode =
    initialMode ?? initialData?.mode ?? "relocation";
  const resolvedInitialYear =
    initialData?.year ?? (resolvedInitialDemo ? 2027 : currentUtcYear);

  const [mode, setMode] = useState<DestinationMode>(resolvedInitialMode);
  const [goal, setGoal] = useState<DestinationGoal>(
    initialGoal ?? "public-role",
  );
  const [year, setYear] = useState<number>(resolvedInitialYear);
  const [isDemo, setIsDemo] = useState<boolean>(resolvedInitialDemo);

  const [birthTimeInterval, setBirthTimeInterval] = useState<
    BirthTimeIntervalInput | undefined
  >(() =>
    initialData
      ? undefined
      : defaultBirthTimeIntervalForProfile(profile, resolvedInitialDemo),
  );

  const [data, setData] = useState<DestinationMapResponse | null>(initialData);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState<number>(0);

  // Birth-time uncertainty editor inputs
  const [customMinutesInput, setCustomMinutesInput] = useState<string>(() => {
    const est = profile.birthEstimate?.timeAccuracyMinutes;
    return est && est > 0 ? String(Math.round(est)) : "20";
  });
  const [customStartInput, setCustomStartInput] = useState<string>(
    initialData?.birthIntervalStartLocal ?? "08:00",
  );
  const [customEndInput, setCustomEndInput] = useState<string>(
    initialData?.birthIntervalEndLocal ?? "12:00",
  );
  const [intervalValidationError, setIntervalValidationError] = useState<
    string | null
  >(null);
  const [showCustomWindowRow, setShowCustomWindowRow] =
    useState<boolean>(false);

  // Map, selection, search, and regional filters
  const [selectedCityId, setSelectedCityId] = useState<string | null>(
    initialSelectedCityId,
  );
  const [selectedRegion, setSelectedRegion] = useState<WorldRegion | "all">(
    "all",
  );
  const [stableOnly, setStableOnly] = useState<boolean>(false);
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null);
  const focusSeqRef = useRef<number>(0);

  // Full-catalog city search state
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchHighlightIdx, setSearchHighlightIdx] = useState<number>(0);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  // Birthday one-way trip verification state
  const [originCityId, setOriginCityId] = useState<string>(() =>
    getDefaultOriginCityId(initialData, profile),
  );
  const initialReturnIso = isoDateFromUtc(initialData?.nominalCalculationUtc);
  const [departureDateFrom, setDepartureDateFrom] = useState<string>(() =>
    initialReturnIso
      ? shiftIsoDate(initialReturnIso, -3)
      : `${resolvedInitialYear}-06-01`,
  );
  const [departureDateTo, setDepartureDateTo] = useState<string>(() =>
    initialReturnIso ?? `${resolvedInitialYear}-06-04`,
  );
  const [maxBudgetInput, setMaxBudgetInput] = useState<string>(() =>
    initialTripResponse ? String(initialTripResponse.maxBudget) : "500",
  );
  const [currency, setCurrency] = useState<TripCurrency>(
    initialTripResponse?.currency ?? "USD",
  );
  const [tripResponse, setTripResponse] =
    useState<VerifyDestinationTripsResponse | null>(initialTripResponse);
  const [tripLoading, setTripLoading] = useState<boolean>(false);
  const [tripError, setTripError] = useState<string | null>(null);
  const [tripFilterActive, setTripFilterActive] = useState<boolean>(false);

  // Accessible unique IDs
  const uid = useId();
  const yearSelectId = `${uid}-year`;
  const searchInputId = `${uid}-city-search`;
  const searchListboxId = `${uid}-city-listbox`;
  const customMinId = `${uid}-custom-min`;
  const customStartId = `${uid}-custom-start`;
  const customEndId = `${uid}-custom-end`;
  const originSelectId = `${uid}-origin-city`;
  const depFromId = `${uid}-dep-from`;
  const depToId = `${uid}-dep-to`;
  const budgetInputId = `${uid}-budget`;
  const currencySelectId = `${uid}-currency`;
  const stableSwitchId = `${uid}-stable-only`;
  const tripFilterSwitchId = `${uid}-trip-filter`;

  // Skip the initial network call when deterministic initialData was injected.
  const skipFirstFetchRef = useRef<boolean>(initialData !== null);
  const lastReturnUtcRef = useRef<string | null>(
    initialData?.nominalCalculationUtc ?? null,
  );
  const userTouchedOriginRef = useRef<boolean>(false);

  // Fetch destination map snapshot whenever request inputs change.
  useEffect(() => {
    if (skipFirstFetchRef.current) {
      skipFirstFetchRef.current = false;
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const request = isDemo
      ? {
          demo: true,
          mode,
          ...(mode === "birthday" ? { year } : {}),
          ...(birthTimeInterval ? { birthTimeInterval } : {}),
        }
      : {
          profileId: profile.id,
          ownerDeviceId,
          mode,
          ...(mode === "birthday" ? { year } : {}),
          ...(birthTimeInterval ? { birthTimeInterval } : {}),
        };

    fetchDestinationMap(request)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setLoading(false);
        if (res.birthIntervalStartLocal && res.birthIntervalEndLocal) {
          setCustomStartInput(res.birthIntervalStartLocal);
          setCustomEndInput(res.birthIntervalEndLocal);
        }
        if (
          !userTouchedOriginRef.current &&
          res.currentCity?.matchedCatalogCityId &&
          findWorldCityById(res.currentCity.matchedCatalogCityId)
        ) {
          setOriginCityId(res.currentCity.matchedCatalogCityId);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : t("destinationMap.errors.loadFailed");
        setError(msg);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    profile.id,
    ownerDeviceId,
    mode,
    year,
    isDemo,
    birthTimeInterval,
    retrySeq,
    t,
  ]);

  // Keep Birthday departure date defaults aligned whenever the nominal solar return shifts.
  useEffect(() => {
    if (mode !== "birthday") return;
    const nextUtc = data?.nominalCalculationUtc ?? null;
    if (!nextUtc || nextUtc === lastReturnUtcRef.current) return;
    lastReturnUtcRef.current = nextUtc;
    const isoDate = isoDateFromUtc(nextUtc);
    if (isoDate) {
      setDepartureDateFrom(shiftIsoDate(isoDate, -3));
      setDepartureDateTo(isoDate);
    }
  }, [mode, data?.nominalCalculationUtc]);

  // Close city search dropdown on outside pointer-down (client-only effect).
  useEffect(() => {
    if (!searchOpen) return;
    function handleOutside(e: MouseEvent) {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [searchOpen]);

  // Pure client-side evaluation of the map zone overlay and all 311 catalog cities.
  const nominalSnapshot = data?.nominalSnapshot ?? null;
  const sampleSnapshots = useMemo(
    () => data?.sampleSnapshots ?? [],
    [data?.sampleSnapshots],
  );

  const overlay = useMemo(() => {
    if (!nominalSnapshot) return null;
    return computeGoalZoneOverlay(nominalSnapshot, sampleSnapshots, goal);
  }, [nominalSnapshot, sampleSnapshots, goal]);

  const catalogResults = useMemo(() => {
    if (!nominalSnapshot) return [];
    return evaluateCatalogForGoal(
      nominalSnapshot,
      sampleSnapshots,
      goal,
      WORLD_CITIES,
    );
  }, [nominalSnapshot, sampleSnapshots, goal]);

  const resultsByCityId = useMemo(() => {
    const map = new Map<string, DestinationCityResult>();
    for (const r of catalogResults) {
      map.set(r.cityId, r);
    }
    return map;
  }, [catalogResults]);

  const currentCityResult = useMemo<DestinationCityResult | null>(() => {
    if (!nominalSnapshot || !data?.currentCity) return null;
    const matchedId = data.currentCity.matchedCatalogCityId;
    if (matchedId) {
      const matched = resultsByCityId.get(matchedId);
      if (matched) {
        return { ...matched, isCurrentCity: true };
      }
    }
    return evaluateLocationForGoal(
      nominalSnapshot,
      sampleSnapshots,
      goal,
      {
        id: CURRENT_CITY_SYNTHETIC_ID,
        nameEn: data.currentCity.name,
        nameRu: data.currentCity.name,
        countryEn: "",
        countryRu: "",
        region: "other",
        lat: data.currentCity.lat,
        lng: data.currentCity.lng,
        timezone: data.currentCity.timezone,
        iata: data.currentCity.iata,
      },
      true,
    );
  }, [nominalSnapshot, sampleSnapshots, data?.currentCity, goal, resultsByCityId]);

  const isTripFilteringActive =
    mode === "birthday" && tripFilterActive && tripResponse !== null;

  // All astrological recommendations (never includes out-of-zone cities).
  const allAstroRecommendations = useMemo(() => {
    if (catalogResults.length === 0) return [];
    return buildGoalRecommendations(catalogResults, {
      stableOnly: Boolean(data?.isBirthTimeUncertain && stableOnly),
    });
  }, [catalogResults, data?.isBirthTimeUncertain, stableOnly]);

  // Recommendations after optional Birthday one-way trip filter (across all regions).
  const allActiveRecommendations = useMemo(() => {
    if (catalogResults.length === 0) return [];
    return buildGoalRecommendations(catalogResults, {
      stableOnly: Boolean(data?.isBirthTimeUncertain && stableOnly),
      tripResultsByCityId: tripResponse?.resultsByCityId,
      tripFilterActive: isTripFilteringActive,
    });
  }, [
    catalogResults,
    data?.isBirthTimeUncertain,
    stableOnly,
    tripResponse,
    isTripFilteringActive,
  ]);

  const regionCounts = useMemo(() => {
    const counts: Record<WorldRegion, number> = {
      europe: 0,
      "north-america": 0,
      "south-america": 0,
      asia: 0,
      "middle-east": 0,
      africa: 0,
      oceania: 0,
    };
    for (const city of allActiveRecommendations) {
      if (city.region in counts) {
        counts[city.region as WorldRegion] += 1;
      }
    }
    return counts;
  }, [allActiveRecommendations]);

  const filteredRecommendations = useMemo(() => {
    if (selectedRegion === "all") return allActiveRecommendations;
    return buildGoalRecommendations(catalogResults, {
      region: selectedRegion,
      stableOnly: Boolean(data?.isBirthTimeUncertain && stableOnly),
      tripResultsByCityId: tripResponse?.resultsByCityId,
      tripFilterActive: isTripFilteringActive,
    });
  }, [
    selectedRegion,
    allActiveRecommendations,
    catalogResults,
    data?.isBirthTimeUncertain,
    stableOnly,
    tripResponse,
    isTripFilteringActive,
  ]);

  // Resolve the currently inspected city (supports out-of-zone search selections & current city).
  const selectedCity = useMemo<DestinationCityResult | null>(() => {
    if (selectedCityId === CURRENT_CITY_SYNTHETIC_ID) {
      return currentCityResult;
    }
    if (selectedCityId) {
      const found = resultsByCityId.get(selectedCityId);
      if (found) {
        if (currentCityResult && currentCityResult.cityId === found.cityId) {
          return { ...found, isCurrentCity: true };
        }
        return found;
      }
    }
    // Smart default selection: showcase London / Warsaw in demo mode, otherwise top match.
    if (data?.isDemo && goal === "public-role") {
      const demoPreferredId =
        mode === "birthday" && data.year === 2027 ? "warsaw-pl" : "london-gb";
      const demoMatch = allActiveRecommendations.find(
        (c) => c.cityId === demoPreferredId,
      );
      if (demoMatch) return demoMatch;
    }
    return filteredRecommendations[0] ?? allActiveRecommendations[0] ?? null;
  }, [
    selectedCityId,
    currentCityResult,
    resultsByCityId,
    data?.isDemo,
    data?.year,
    goal,
    mode,
    allActiveRecommendations,
    filteredRecommendations,
  ]);

  // Search results over the entire 311-city catalog (both in-zone and out-of-zone!).
  const searchMatches = useMemo<
    Array<{ city: WorldCity; result: DestinationCityResult | null }>
  >(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return [];
    return searchWorldCities(trimmed, 12).map((city) => ({
      city,
      result: resultsByCityId.get(city.id) ?? null,
    }));
  }, [searchQuery, resultsByCityId]);

  // Catalog cities grouped by region for the Birthday departure city selector.
  const citiesByRegion = useMemo(() => {
    const locale = lang === "ru" ? "ru" : "en";
    return WORLD_REGIONS.map((region) => ({
      region,
      cities: WORLD_CITIES.filter((c) => c.region === region).sort((a, b) =>
        (lang === "ru" ? a.nameRu : a.nameEn).localeCompare(
          lang === "ru" ? b.nameRu : b.nameEn,
          locale,
        ),
      ),
    }));
  }, [lang]);

  // Summary counts for Birthday trip check results.
  const tripSummary = useMemo(() => {
    if (!tripResponse) return null;
    const summary = {
      confirmed: 0,
      conditional: 0,
      unverified: 0,
      ineligible: 0,
    };
    for (const res of Object.values(tripResponse.resultsByCityId)) {
      summary[res.status] += 1;
    }
    return summary;
  }, [tripResponse]);

  // Reset transient trip check state whenever mode, goal, year, demo, or birth interval changes.
  const clearTripState = useCallback(() => {
    setTripResponse(null);
    setTripFilterActive(false);
    setTripError(null);
  }, []);

  const handleModeChange = useCallback(
    (nextMode: DestinationMode) => {
      if (nextMode === mode) return;
      setMode(nextMode);
      clearTripState();
      if (isDemo && nextMode === "birthday") {
        setYear(2027);
      }
    },
    [mode, isDemo, clearTripState],
  );

  const handleGoalChange = useCallback(
    (nextGoal: DestinationGoal) => {
      if (nextGoal === goal) return;
      setGoal(nextGoal);
      clearTripState();
    },
    [goal, clearTripState],
  );

  const handleYearChange = useCallback(
    (nextYear: number) => {
      if (nextYear === year) return;
      setYear(nextYear);
      clearTripState();
    },
    [year, clearTripState],
  );

  const handleToggleDemo = useCallback(
    (nextDemo: boolean) => {
      setIsDemo(nextDemo);
      setSelectedCityId(null);
      setSelectedRegion("all");
      setStableOnly(false);
      setIntervalValidationError(null);
      clearTripState();
      if (nextDemo) {
        setYear(2027);
        setBirthTimeInterval({ kind: "exact" });
      } else {
        setYear(currentUtcYear);
        setBirthTimeInterval(
          defaultBirthTimeIntervalForProfile(profile, false),
        );
      }
    },
    [clearTripState, currentUtcYear, profile],
  );

  const handleSelectSymmetricInterval = useCallback(
    (halfMinutes: number | null) => {
      setIntervalValidationError(null);
      clearTripState();
      if (halfMinutes === null) {
        setBirthTimeInterval({ kind: "exact" });
      } else {
        setBirthTimeInterval({
          kind: "symmetric",
          halfWidthMinutes: halfMinutes,
        });
        setCustomMinutesInput(String(halfMinutes));
      }
    },
    [clearTripState],
  );

  const handleApplyCustomMinutes = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const parsed = Number(customMinutesInput);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 720) {
        setIntervalValidationError(
          t("destinationMap.uncertainty.invalidMinutes"),
        );
        return;
      }
      setIntervalValidationError(null);
      clearTripState();
      setBirthTimeInterval({
        kind: "symmetric",
        halfWidthMinutes: Math.round(parsed),
      });
    },
    [customMinutesInput, clearTripState, t],
  );

  const handleApplyCustomWindow = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const start = customStartInput.trim();
      const end = customEndInput.trim();
      if (!HH_MM_RE.test(start) || !HH_MM_RE.test(end)) {
        setIntervalValidationError(
          t("destinationMap.uncertainty.invalidClockFormat"),
        );
        return;
      }
      if (start >= end) {
        setIntervalValidationError(
          t("destinationMap.uncertainty.startBeforeEnd"),
        );
        return;
      }
      setIntervalValidationError(null);
      clearTripState();
      setBirthTimeInterval({ kind: "custom", startTime: start, endTime: end });
    },
    [customStartInput, customEndInput, clearTripState, t],
  );

  const handleCenterOnCity = useCallback((city: DestinationCityResult) => {
    focusSeqRef.current += 1;
    setFocusTarget({
      lng: city.lng,
      lat: city.lat,
      seq: focusSeqRef.current,
    });
  }, []);

  const handleSelectSearchCity = useCallback((cityId: string) => {
    setSelectedCityId(cityId);
    setSearchOpen(false);
    setSearchQuery("");
  }, []);

  const handleSearchKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape") {
        setSearchOpen(false);
        return;
      }
      if (!searchOpen || searchMatches.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSearchHighlightIdx((prev) => (prev + 1) % searchMatches.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSearchHighlightIdx(
          (prev) => (prev - 1 + searchMatches.length) % searchMatches.length,
        );
      } else if (e.key === "Enter") {
        e.preventDefault();
        const picked = searchMatches[searchHighlightIdx] ?? searchMatches[0];
        if (picked) {
          handleSelectSearchCity(picked.city.id);
        }
      }
    },
    [searchOpen, searchMatches, searchHighlightIdx, handleSelectSearchCity],
  );

  const handleVerifyTrips = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!data?.nominalCalculationUtc) return;

      const parsedBudget = Number(maxBudgetInput);
      if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) {
        setTripError(t("destinationMap.trip.errors.invalidBudget"));
        return;
      }
      if (
        !departureDateFrom ||
        !departureDateTo ||
        departureDateFrom > departureDateTo
      ) {
        setTripError(t("destinationMap.trip.errors.invalidDateRange"));
        return;
      }

      const candidateIds: string[] = [];
      for (const rec of allAstroRecommendations) {
        if (candidateIds.length >= MAX_TRIP_CITIES) break;
        candidateIds.push(rec.cityId);
      }
      if (
        selectedCity &&
        selectedCity.cityId !== CURRENT_CITY_SYNTHETIC_ID &&
        !candidateIds.includes(selectedCity.cityId)
      ) {
        if (candidateIds.length >= MAX_TRIP_CITIES) {
          candidateIds[candidateIds.length - 1] = selectedCity.cityId;
        } else {
          candidateIds.push(selectedCity.cityId);
        }
      }

      if (candidateIds.length === 0) {
        setTripError(t("destinationMap.trip.errors.noCandidates"));
        return;
      }

      const originCity = findWorldCityById(originCityId);
      setTripLoading(true);
      setTripError(null);

      try {
        const res = await verifyDestinationTrips({
          ...(isDemo
            ? { demo: true }
            : { profileId: profile.id, ownerDeviceId }),
          originCityId: originCity ? originCity.id : null,
          originIata: originCity?.iata ?? null,
          departureDateFrom,
          departureDateTo,
          maxBudget: parsedBudget,
          currency,
          nominalSolarReturnUtc: data.nominalCalculationUtc,
          isBirthTimeUncertain: data.isBirthTimeUncertain,
          solarReturnWindowStartUtc: data.solarReturnWindowStartUtc,
          destinationCityIds: candidateIds,
        });
        setTripResponse(res);
        const qualifyingCount = Object.values(res.resultsByCityId).filter(
          (r) => r.qualifies,
        ).length;
        setTripFilterActive(qualifyingCount > 0);
      } catch (err: unknown) {
        const msg =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : t("destinationMap.trip.errors.requestFailed");
        setTripError(msg);
      } finally {
        setTripLoading(false);
      }
    },
    [
      data,
      maxBudgetInput,
      departureDateFrom,
      departureDateTo,
      allAstroRecommendations,
      selectedCity,
      originCityId,
      isDemo,
      profile.id,
      ownerDeviceId,
      currency,
      t,
    ],
  );

  // Determine which symmetric uncertainty preset is active for aria-pressed.
  const activeHalfMinutes: number | null =
    birthTimeInterval?.kind === "exact"
      ? null
      : birthTimeInterval?.kind === "symmetric"
        ? birthTimeInterval.halfWidthMinutes
        : birthTimeInterval?.kind === "custom"
          ? -1
          : data?.isBirthTimeUncertain
            ? (data.uncertaintyHalfMinutes ?? -1)
            : null;

  const isUnavailableUnknownTime =
    data?.unavailableReason === "unknown_birth_time_no_interval";

  const selectedTripResult =
    mode === "birthday" && selectedCity && tripResponse
      ? (tripResponse.resultsByCityId[selectedCity.cityId] ?? null)
      : null;

  return (
    <div className="space-y-5">
      {/* 1. Header Bar: Title, Mode Toggle, Year Selector & Illustrative Demo */}
      <section className="ds-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-[#8fb6ff]">
              <Globe2 className="size-3.5" aria-hidden="true" />
              <span>{t("destinationMap.eyebrow")}</span>
            </div>
            <h2 className="font-serif text-2xl text-foreground">
              {t("destinationMap.title")}
            </h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              {t("destinationMap.subtitle")}
            </p>
          </div>

          {/* Illustrative Demo toggle */}
          <div className="flex flex-wrap items-center gap-2">
            {isDemo ? (
              <div className="flex flex-wrap items-center gap-2 rounded-full border border-[#e8c969]/50 bg-[#e8c969]/12 px-3 py-1.5 text-xs">
                <span className="font-medium text-[#f5df96]">
                  {t("destinationMap.demo.activeBadge")}
                </span>
                <button
                  type="button"
                  onClick={() => handleToggleDemo(false)}
                  className="rounded-full border border-[#e8c969]/50 bg-background/60 px-2.5 py-0.5 font-medium text-foreground transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  {t("destinationMap.demo.backToProfile", {
                    name: profile.name,
                  })}
                </button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleToggleDemo(true)}
                className="rounded-full border-[#e8c969]/45 bg-[#e8c969]/8 text-xs text-[#f2dd9a] hover:border-[#e8c969] hover:bg-[#e8c969]/15"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                <span>{t("destinationMap.demo.tryButton")}</span>
              </Button>
            )}
          </div>
        </div>

        {/* Mode toggle + Birthday year selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-4">
          <div className="flex flex-wrap items-center gap-3">
            <HelpBubble helpKey="destinationMap.modes">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                {t("destinationMap.modes.label")}
              </span>
            </HelpBubble>

            <div
              className="inline-flex rounded-full border border-border/60 bg-background/50 p-1"
              role="group"
              aria-label={t("destinationMap.modes.label")}
            >
              {(["relocation", "birthday"] as const).map((m) => {
                const active = mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleModeChange(m)}
                    className={cn(
                      "min-h-8 rounded-full px-3.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                      active
                        ? "bg-primary/20 text-[#8fb6ff] ring-1 ring-primary/60"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m === "relocation"
                      ? t("destinationMap.modes.relocation")
                      : t("destinationMap.modes.birthday")}
                  </button>
                );
              })}
            </div>
          </div>

          {mode === "birthday" && (
            <div className="flex flex-wrap items-center gap-2">
              <Label
                htmlFor={yearSelectId}
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <Calendar className="size-3.5 text-[#8fb6ff]" aria-hidden="true" />
                <span>{t("destinationMap.birthdayYear.label")}</span>
              </Label>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    handleYearChange(Math.max(yearOptions[0], year - 1))
                  }
                  disabled={year <= yearOptions[0]}
                  aria-label={t("destinationMap.birthdayYear.previous")}
                  className="inline-flex size-8 items-center justify-center rounded-md border border-border/60 bg-background/50 text-xs text-muted-foreground hover:border-primary/60 hover:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  −
                </button>
                <select
                  id={yearSelectId}
                  value={year}
                  onChange={(e) => handleYearChange(Number(e.target.value))}
                  className="h-8 rounded-md border border-border/60 bg-background/80 px-2.5 text-xs font-medium text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    handleYearChange(
                      Math.min(yearOptions[yearOptions.length - 1], year + 1),
                    )
                  }
                  disabled={year >= yearOptions[yearOptions.length - 1]}
                  aria-label={t("destinationMap.birthdayYear.next")}
                  className="inline-flex size-8 items-center justify-center rounded-md border border-border/60 bg-background/50 text-xs text-muted-foreground hover:border-primary/60 hover:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  +
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 2. Goal Selector Cards */}
        <div className="space-y-2.5 border-t border-border/40 pt-4">
          <div className="flex items-center gap-2">
            <HelpBubble helpKey="destinationMap.goals">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                {t("destinationMap.goals.heading")}
              </span>
            </HelpBubble>
          </div>
          <div
            className="grid grid-cols-1 gap-2.5 md:grid-cols-3"
            role="group"
            aria-label={t("destinationMap.goals.heading")}
          >
            {DESTINATION_GOALS.map((g) => {
              const active = goal === g;
              const rule = GOAL_RULES[g];
              return (
                <button
                  key={g}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleGoalChange(g)}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                    goalAccentClasses(g, active),
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-serif text-base text-foreground">
                      {t(`destinationMap.goals.${g}.title`)}
                    </span>
                    <span
                      className={cn(
                        "rounded-full border border-current/30 px-2 py-0.5 font-mono text-[10px] font-medium",
                        goalRuleAccentText(g),
                      )}
                    >
                      {rule.planet} – {rule.angle}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-foreground/85">
                    {t(`destinationMap.rules.${g}`)}
                  </span>
                  <span className="text-xs leading-snug text-muted-foreground">
                    {t(`destinationMap.goals.${g}.summary`)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Loading & Error States */}
      {loading && (
        <div
          className="ds-card flex items-center justify-center gap-2.5 p-8 text-sm text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="size-4 animate-spin text-[#8fb6ff]" aria-hidden="true" />
          <span>{t("destinationMap.loading")}</span>
        </div>
      )}

      {!loading && error && (
        <div
          role="alert"
          className="ds-card flex flex-wrap items-center justify-between gap-3 border-destructive/50 p-5 text-sm"
        >
          <p className="text-destructive">{error}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRetrySeq((s) => s + 1)}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t("destinationMap.retry")}</span>
          </Button>
        </div>
      )}

      {/* 3A. Unknown Birth Time without Interval — Respectful Explanation & Inline Window Input (REQ-004 AC3) */}
      {!loading && !error && isUnavailableUnknownTime && (
        <section className="ds-card space-y-4 border-amber-400/35 p-6">
          <div className="flex items-start gap-3">
            <Clock
              className="mt-0.5 size-5 shrink-0 text-amber-300"
              aria-hidden="true"
            />
            <div className="space-y-1.5">
              <h3 className="font-serif text-xl text-foreground">
                {t("destinationMap.unknownTime.title")}
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t("destinationMap.unknownTime.explanation")}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("destinationMap.unknownTime.midpointHint")}
              </p>
            </div>
          </div>

          <form
            onSubmit={handleApplyCustomWindow}
            className="flex flex-wrap items-end gap-3 rounded-xl border border-border/50 bg-background/40 p-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor={customStartId} className="text-xs">
                {t("destinationMap.uncertainty.windowFrom")}
              </Label>
              <Input
                id={customStartId}
                type="time"
                value={customStartInput}
                onChange={(e) => setCustomStartInput(e.target.value)}
                required
                className="w-36"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={customEndId} className="text-xs">
                {t("destinationMap.uncertainty.windowTo")}
              </Label>
              <Input
                id={customEndId}
                type="time"
                value={customEndInput}
                onChange={(e) => setCustomEndInput(e.target.value)}
                required
                className="w-36"
              />
            </div>
            <Button
              type="submit"
              size="sm"
              className="h-9 bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {t("destinationMap.uncertainty.applyWindow")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleToggleDemo(true)}
              className="h-9 border-[#e8c969]/45 text-[#f2dd9a] hover:bg-[#e8c969]/15"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>{t("destinationMap.demo.tryButton")}</span>
            </Button>
          </form>

          {intervalValidationError && (
            <p role="alert" className="text-xs text-destructive">
              {intervalValidationError}
            </p>
          )}
        </section>
      )}

      {/* Main Active Workspace (when snapshot is available) */}
      {!loading && !error && data && nominalSnapshot && overlay && (
        <>
          {/* 3B. Birth-Time Uncertainty Panel (REQ-004, DEC-009, DEC-010) */}
          <section className="ds-card space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <HelpBubble helpKey="destinationMap.birthTimeUncertainty">
                  <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#8fb6ff]">
                    <Clock className="size-3.5" aria-hidden="true" />
                    <span>{t("destinationMap.uncertainty.heading")}</span>
                  </span>
                </HelpBubble>

                {!isDemo &&
                  data.profileEstimatedHalfMinutes !== null &&
                  data.profileEstimatedHalfMinutes > 0 && (
                    <span className="rounded-full border border-amber-400/40 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                      {t("destinationMap.uncertainty.recoveredBadge", {
                        minutes: data.profileEstimatedHalfMinutes,
                      })}
                    </span>
                  )}
              </div>

              <div className="text-xs text-muted-foreground">
                {data.isBirthTimeUncertain &&
                data.birthIntervalStartLocal &&
                data.birthIntervalEndLocal ? (
                  <span>
                    {t("destinationMap.uncertainty.activeIntervalSummary", {
                      start: data.birthIntervalStartLocal,
                      end: data.birthIntervalEndLocal,
                      nominal: data.nominalBirthLocalTime ?? "—",
                      tz: data.birthTimezone,
                    })}
                  </span>
                ) : (
                  <span>
                    {t("destinationMap.uncertainty.exactTimeSummary", {
                      date: data.birthDate,
                      time: data.nominalBirthLocalTime ?? "—",
                      tz: data.birthTimezone,
                    })}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(!data.profileTimeUnknown || isDemo) && (
                <>
                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    role="group"
                    aria-label={t("destinationMap.uncertainty.presetsLabel")}
                  >
                    <button
                      type="button"
                      aria-pressed={activeHalfMinutes === null}
                      onClick={() => handleSelectSymmetricInterval(null)}
                      className={cn(
                        "min-h-7 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                        activeHalfMinutes === null
                          ? "border-primary bg-primary/20 text-[#8fb6ff]"
                          : "border-border/50 text-muted-foreground hover:border-primary/60 hover:text-foreground",
                      )}
                    >
                      {t("destinationMap.uncertainty.exact")}
                    </button>
                    {SYMMETRIC_PRESETS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        aria-pressed={activeHalfMinutes === mins}
                        onClick={() => handleSelectSymmetricInterval(mins)}
                        className={cn(
                          "min-h-7 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                          activeHalfMinutes === mins
                            ? "border-primary bg-primary/20 text-[#8fb6ff]"
                            : "border-border/50 text-muted-foreground hover:border-primary/60 hover:text-foreground",
                        )}
                      >
                        {t("destinationMap.uncertainty.plusMinusMin", {
                          minutes: mins,
                        })}
                      </button>
                    ))}
                  </div>

                  {/* Custom symmetric ± minutes */}
                  <form
                    onSubmit={handleApplyCustomMinutes}
                    className="inline-flex items-center gap-1.5"
                  >
                    <Label htmlFor={customMinId} className="sr-only">
                      {t("destinationMap.uncertainty.customMinutesLabel")}
                    </Label>
                    <Input
                      id={customMinId}
                      type="number"
                      min={1}
                      max={720}
                      step={1}
                      value={customMinutesInput}
                      onChange={(e) => setCustomMinutesInput(e.target.value)}
                      aria-label={t(
                        "destinationMap.uncertainty.customMinutesLabel",
                      )}
                      className="h-7 w-20 px-2 text-xs"
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                    >
                      {t("destinationMap.uncertainty.applyPlusMinus")}
                    </Button>
                  </form>
                </>
              )}

              <button
                type="button"
                aria-expanded={showCustomWindowRow || data.profileTimeUnknown}
                onClick={() => setShowCustomWindowRow((v) => !v)}
                className="ml-auto text-xs font-medium text-[#8fb6ff] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                {showCustomWindowRow
                  ? t("destinationMap.uncertainty.hideClockWindow")
                  : t("destinationMap.uncertainty.customClockWindow")}
              </button>
            </div>

            {(showCustomWindowRow || (data.profileTimeUnknown && !isDemo)) && (
              <form
                onSubmit={handleApplyCustomWindow}
                className="flex flex-wrap items-end gap-3 border-t border-border/30 pt-3"
              >
                <div className="space-y-1">
                  <Label htmlFor={customStartId} className="text-xs">
                    {t("destinationMap.uncertainty.windowFrom")}
                  </Label>
                  <Input
                    id={customStartId}
                    type="time"
                    value={customStartInput}
                    onChange={(e) => setCustomStartInput(e.target.value)}
                    required
                    className="h-8 w-32 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={customEndId} className="text-xs">
                    {t("destinationMap.uncertainty.windowTo")}
                  </Label>
                  <Input
                    id={customEndId}
                    type="time"
                    value={customEndInput}
                    onChange={(e) => setCustomEndInput(e.target.value)}
                    required
                    className="h-8 w-32 text-xs"
                  />
                </div>
                <Button type="submit" variant="outline" size="sm" className="h-8 text-xs">
                  {t("destinationMap.uncertainty.applyWindow")}
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  {t("destinationMap.uncertainty.midpointNote")}
                </span>
              </form>
            )}

            {intervalValidationError && (
              <p role="alert" className="text-xs text-destructive">
                {intervalValidationError}
              </p>
            )}
          </section>

          {/* 4. Full-Catalog City Name Search (<search>, REQ-001 AC6, REQ-003 AC3) */}
          <search
            aria-label={t("destinationMap.search.landmarkLabel")}
            className="ds-card p-4"
          >
            <div ref={searchContainerRef} className="relative">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
                <Label
                  htmlFor={searchInputId}
                  className="text-xs font-medium text-foreground"
                >
                  {t("destinationMap.search.label")}
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {t("destinationMap.search.catalogHint", {
                    count: WORLD_CITIES.length,
                  })}
                </span>
              </div>

              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={searchInputId}
                  type="search"
                  role="combobox"
                  aria-expanded={searchOpen && searchMatches.length > 0}
                  aria-controls={searchListboxId}
                  aria-autocomplete="list"
                  placeholder={t("destinationMap.search.placeholder")}
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                    setSearchHighlightIdx(0);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  className="pr-9 pl-9"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchOpen(false);
                    }}
                    aria-label={t("destinationMap.search.clear")}
                    className="absolute top-1/2 right-2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {searchOpen && searchQuery.trim().length > 0 && (
                <div
                  id={searchListboxId}
                  role="listbox"
                  aria-label={t("destinationMap.search.resultsLabel")}
                  className="absolute right-0 left-0 z-30 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-border/70 bg-popover p-1.5 shadow-xl"
                >
                  {searchMatches.length === 0 ? (
                    <p className="px-3 py-2.5 text-xs text-muted-foreground">
                      {t("destinationMap.search.noMatches")}
                    </p>
                  ) : (
                    searchMatches.map(({ city, result }, idx) => {
                      const highlighted = idx === searchHighlightIdx;
                      return (
                        <button
                          key={city.id}
                          type="button"
                          role="option"
                          aria-selected={highlighted}
                          onMouseEnter={() => setSearchHighlightIdx(idx)}
                          onClick={() => handleSelectSearchCity(city.id)}
                          className={cn(
                            "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors",
                            highlighted
                              ? "bg-primary/20 text-foreground"
                              : "text-foreground/90 hover:bg-primary/10",
                          )}
                        >
                          <div className="min-w-0">
                            <span className="font-medium">
                              {formatCityLabel(city, lang)}
                            </span>
                            {city.iata && (
                              <span className="ml-2 rounded border border-border/60 px-1 py-0.5 font-mono text-[10px] text-[#8fb6ff]">
                                {city.iata}
                              </span>
                            )}
                          </div>
                          {result && (
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono tabular-nums text-muted-foreground">
                                {formatSep(result.nominalSeparationDeg, lang)}
                              </span>
                              <span
                                className={cn(
                                  "rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                  result.band === "inner" &&
                                    "border-[#e8c969]/50 bg-[#e8c969]/15 text-[#f5df96]",
                                  result.band === "outer" &&
                                    "border-[#8fb6ff]/45 bg-[#8fb6ff]/15 text-[#bfd7ff]",
                                  result.band === "outside" &&
                                    "border-rose-400/40 bg-rose-500/10 text-rose-200",
                                )}
                              >
                                {t(`destinationMap.bandsShort.${result.band}`)}
                              </span>
                            </div>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </search>

          {/* 5. Interactive Map + Selected City Inspection Card */}
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.35fr_0.95fr]">
            <WorldZoneMap
              overlay={overlay}
              goal={goal}
              mode={mode}
              matchingCities={filteredRecommendations}
              selectedCity={selectedCity}
              currentCity={currentCityResult}
              tripResultsByCityId={tripResponse?.resultsByCityId}
              tripFilterActive={isTripFilteringActive}
              onSelectCity={(cityId) => setSelectedCityId(cityId)}
              focusTarget={focusTarget}
            />

            {selectedCity ? (
              <DestinationCityCard
                city={selectedCity}
                goal={goal}
                mode={mode}
                year={data.year}
                nominalCalculationUtc={data.nominalCalculationUtc}
                isBirthTimeUncertain={data.isBirthTimeUncertain}
                birthIntervalStartLocal={data.birthIntervalStartLocal}
                birthIntervalEndLocal={data.birthIntervalEndLocal}
                solarReturnWindowStartUtc={data.solarReturnWindowStartUtc}
                solarReturnWindowEndUtc={data.solarReturnWindowEndUtc}
                currentCityResult={currentCityResult}
                tripResult={selectedTripResult}
                tripCheckPerformed={
                  mode === "birthday" && tripResponse !== null
                }
                onCenterOnMap={handleCenterOnCity}
                onSelectCurrentCity={
                  currentCityResult
                    ? () => setSelectedCityId(currentCityResult.cityId)
                    : undefined
                }
              />
            ) : (
              <div className="ds-card flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
                <Compass className="size-6 text-[#8fb6ff]" aria-hidden="true" />
                <p>{t("destinationMap.card.emptySelection")}</p>
              </div>
            )}
          </div>

          {/* 6. Birthday One-Way Travel Filter (REQ-005, DEC-003/006/007/008) */}
          {mode === "birthday" && data.nominalCalculationUtc && (
            <section className="ds-card space-y-4 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <HelpBubble helpKey="destinationMap.birthdayTrips">
                    <h3 className="flex items-center gap-2 font-serif text-lg text-[#8fb6ff]">
                      <Plane className="size-4" aria-hidden="true" />
                      <span>{t("destinationMap.trip.heading")}</span>
                    </h3>
                  </HelpBubble>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t("destinationMap.trip.scopeNote")}
                  </p>
                </div>
              </div>

              <form
                onSubmit={handleVerifyTrips}
                className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12"
              >
                {/* Departure city */}
                <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                  <Label htmlFor={originSelectId} className="text-xs">
                    {t("destinationMap.trip.originLabel")}
                  </Label>
                  <select
                    id={originSelectId}
                    value={originCityId}
                    onChange={(e) => {
                      userTouchedOriginRef.current = true;
                      setOriginCityId(e.target.value);
                    }}
                    className="h-9 w-full rounded-md border border-input bg-background/80 px-2.5 text-xs text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    {citiesByRegion.map(({ region, cities }) => (
                      <optgroup
                        key={region}
                        label={t(`destinationMap.regions.${region}`)}
                      >
                        {cities.map((c) => (
                          <option key={c.id} value={c.id}>
                            {formatCityLabel(c, lang)}{" "}
                            {c.iata
                              ? `(${c.iata})`
                              : `(${t("destinationMap.trip.noAirportShort")})`}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                {/* Departure date range */}
                <div className="space-y-1.5 lg:col-span-2">
                  <Label htmlFor={depFromId} className="text-xs">
                    {t("destinationMap.trip.departureFromLabel")}
                  </Label>
                  <Input
                    id={depFromId}
                    type="date"
                    value={departureDateFrom}
                    onChange={(e) => setDepartureDateFrom(e.target.value)}
                    required
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1.5 lg:col-span-2">
                  <Label htmlFor={depToId} className="text-xs">
                    {t("destinationMap.trip.departureToLabel")}
                  </Label>
                  <Input
                    id={depToId}
                    type="date"
                    value={departureDateTo}
                    onChange={(e) => setDepartureDateTo(e.target.value)}
                    required
                    className="h-9 text-xs"
                  />
                </div>

                {/* One-way budget & currency */}
                <div className="space-y-1.5 lg:col-span-2">
                  <Label htmlFor={budgetInputId} className="text-xs">
                    {t("destinationMap.trip.budgetLabel")}
                  </Label>
                  <div className="flex gap-1.5">
                    <Input
                      id={budgetInputId}
                      type="number"
                      min={1}
                      step="any"
                      value={maxBudgetInput}
                      onChange={(e) => setMaxBudgetInput(e.target.value)}
                      required
                      className="h-9 min-w-0 flex-1 text-xs"
                    />
                    <Label htmlFor={currencySelectId} className="sr-only">
                      {t("destinationMap.trip.currencyLabel")}
                    </Label>
                    <select
                      id={currencySelectId}
                      value={currency}
                      onChange={(e) =>
                        setCurrency(e.target.value as TripCurrency)
                      }
                      aria-label={t("destinationMap.trip.currencyLabel")}
                      className="h-9 rounded-md border border-input bg-background/80 px-2 text-xs font-medium text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      {CURRENCIES.map((cur) => (
                        <option key={cur} value={cur}>
                          {cur}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Submit button */}
                <div className="flex items-end lg:col-span-2">
                  <Button
                    type="submit"
                    disabled={tripLoading}
                    className="h-9 w-full bg-primary text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    {tripLoading ? (
                      <>
                        <Loader2
                          className="size-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        <span>{t("destinationMap.trip.checking")}</span>
                      </>
                    ) : (
                      <span>{t("destinationMap.trip.checkButton")}</span>
                    )}
                  </Button>
                </div>
              </form>

              {tripError && (
                <p role="alert" className="text-xs text-destructive">
                  {tripError}
                </p>
              )}

              {/* Trip verification summary banner & recommendation filter switch */}
              {tripResponse && tripSummary && (
                <div className="space-y-3 border-t border-border/40 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div
                      className="flex flex-wrap items-center gap-2 text-xs"
                      aria-live="polite"
                    >
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/12 px-2.5 py-0.5 text-emerald-200">
                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                        <span>
                          {t("destinationMap.trip.summary.confirmed", {
                            count: tripSummary.confirmed,
                          })}
                        </span>
                      </span>
                      {(data.isBirthTimeUncertain ||
                        tripSummary.conditional > 0) && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/12 px-2.5 py-0.5 text-amber-200">
                          <AlertTriangle
                            className="size-3.5"
                            aria-hidden="true"
                          />
                          <span>
                            {t("destinationMap.trip.summary.conditional", {
                              count: tripSummary.conditional,
                            })}
                          </span>
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-amber-500/10 px-2.5 py-0.5 text-amber-100">
                        <HelpCircle className="size-3.5" aria-hidden="true" />
                        <span>
                          {t("destinationMap.trip.summary.unverified", {
                            count: tripSummary.unverified,
                          })}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-background/40 px-2.5 py-0.5 text-muted-foreground">
                        <XCircle className="size-3.5" aria-hidden="true" />
                        <span>
                          {t("destinationMap.trip.summary.ineligible", {
                            count: tripSummary.ineligible,
                          })}
                        </span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <Switch
                        id={tripFilterSwitchId}
                        checked={tripFilterActive}
                        onCheckedChange={setTripFilterActive}
                      />
                      <Label
                        htmlFor={tripFilterSwitchId}
                        className="cursor-pointer text-xs text-foreground"
                      >
                        {t("destinationMap.trip.filterToggle")}
                      </Label>
                    </div>
                  </div>

                  {!tripResponse.providerConfigured && (
                    <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
                      {t("destinationMap.trip.providerNotConfiguredNote")}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* 7. Regional Browser & Goal-Based Recommendations */}
          <section className="ds-card space-y-4 p-5">
            {/* Current-city quick comparison banner (REQ-001 AC5) */}
            {currentCityResult && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-400/30 bg-cyan-500/8 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <MapPin
                    className="size-4 shrink-0 text-cyan-300"
                    aria-hidden="true"
                  />
                  <span className="font-medium text-foreground">
                    {t("destinationMap.currentCityBar.label")}:{" "}
                    {lang === "ru"
                      ? currentCityResult.nameRu
                      : currentCityResult.nameEn}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-cyan-200">
                    {formatSep(currentCityResult.nominalSeparationDeg, lang)}
                  </span>
                  <span className="rounded-full border border-cyan-400/35 bg-background/50 px-2 py-0.5 text-[11px] text-cyan-100">
                    {t(`destinationMap.bands.${currentCityResult.band}`)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCityId(currentCityResult.cityId)}
                  className="font-medium text-cyan-200 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  {t("destinationMap.currentCityBar.inspectButton")}
                </button>
              </div>
            )}

            {/* Header + Stable-only switch */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="font-serif text-lg text-foreground">
                  {t("destinationMap.recommendations.heading", {
                    count: filteredRecommendations.length,
                  })}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {t("destinationMap.recommendations.subtitle")}
                </p>
              </div>

              {data.isBirthTimeUncertain && (
                <div className="flex items-center gap-2">
                  <Switch
                    id={stableSwitchId}
                    checked={stableOnly}
                    onCheckedChange={setStableOnly}
                  />
                  <Label
                    htmlFor={stableSwitchId}
                    className="cursor-pointer text-xs text-foreground"
                  >
                    {t("destinationMap.uncertainty.stableOnlyToggle")}
                  </Label>
                </div>
              )}
            </div>

            {/* Region filter pills */}
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label={t("destinationMap.regions.filterLabel")}
            >
              <button
                type="button"
                aria-pressed={selectedRegion === "all"}
                onClick={() => setSelectedRegion("all")}
                className={cn(
                  "min-h-7 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  selectedRegion === "all"
                    ? "border-primary bg-primary/20 text-[#8fb6ff]"
                    : "border-border/50 text-muted-foreground hover:border-primary/60 hover:text-foreground",
                )}
              >
                {t("destinationMap.regions.all")} (
                {allActiveRecommendations.length})
              </button>
              {WORLD_REGIONS.map((region) => {
                const active = selectedRegion === region;
                const count = regionCounts[region];
                return (
                  <button
                    key={region}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedRegion(region)}
                    className={cn(
                      "min-h-7 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                      active
                        ? "border-primary bg-primary/20 text-[#8fb6ff]"
                        : "border-border/50 text-muted-foreground hover:border-primary/60 hover:text-foreground",
                      count === 0 && !active && "opacity-60",
                    )}
                  >
                    {t(`destinationMap.regions.${region}`)} ({count})
                  </button>
                );
              })}
            </div>

            {/* Ranked Recommendations List (strictly matching-zone cities only) */}
            {filteredRecommendations.length === 0 ? (
              <div className="space-y-3 rounded-xl border border-border/40 bg-background/30 p-6 text-center text-xs text-muted-foreground">
                <p>
                  {isTripFilteringActive
                    ? t("destinationMap.recommendations.emptyTripFilter")
                    : data.isBirthTimeUncertain && stableOnly
                      ? t("destinationMap.recommendations.emptyStableOnly")
                      : selectedRegion !== "all"
                        ? t("destinationMap.recommendations.emptyRegion")
                        : t("destinationMap.recommendations.emptyGlobal")}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {isTripFilteringActive && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setTripFilterActive(false)}
                    >
                      {t("destinationMap.recommendations.showAllAstroMatches")}
                    </Button>
                  )}
                  {data.isBirthTimeUncertain && stableOnly && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setStableOnly(false)}
                    >
                      {t("destinationMap.recommendations.includePartialMatches")}
                    </Button>
                  )}
                  {selectedRegion !== "all" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedRegion("all")}
                    >
                      {t("destinationMap.recommendations.showAllRegions")}
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {filteredRecommendations.map((city) => {
                  const isSelected = selectedCity?.cityId === city.cityId;
                  const trip =
                    mode === "birthday"
                      ? tripResponse?.resultsByCityId[city.cityId]
                      : undefined;
                  const name = lang === "ru" ? city.nameRu : city.nameEn;
                  const country =
                    lang === "ru" ? city.countryRu : city.countryEn;

                  return (
                    <li key={city.cityId}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedCityId(city.cityId)}
                        className={cn(
                          "flex w-full flex-col gap-2 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                          isSelected
                            ? "border-primary bg-primary/15"
                            : "border-border/45 bg-background/30 hover:border-primary/50 hover:bg-background/50",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-foreground">
                                {name}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {country}
                              </span>
                              {city.iata && (
                                <span className="rounded border border-border/50 px-1 py-0.5 font-mono text-[10px] text-[#8fb6ff]">
                                  {city.iata}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {t(`destinationMap.regions.${city.region}`)}
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                              {formatSep(city.nominalSeparationDeg, lang)}
                            </span>
                            <span
                              className={cn(
                                "rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                city.band === "inner"
                                  ? "border-[#e8c969]/50 bg-[#e8c969]/15 text-[#f5df96]"
                                  : city.band === "outer"
                                    ? "border-[#8fb6ff]/45 bg-[#8fb6ff]/15 text-[#bfd7ff]"
                                    : "border-amber-400/40 bg-amber-500/12 text-amber-200",
                              )}
                            >
                              {t(`destinationMap.bandsShort.${city.band}`)}
                            </span>
                          </div>
                        </div>

                        {/* Stability & Birthday local solar-return details */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {data.isBirthTimeUncertain && (
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                  city.matchingZoneStability === "all"
                                    ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                                    : "border-amber-400/40 bg-amber-500/15 text-amber-200",
                                )}
                              >
                                <ShieldCheck
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                <span>
                                  {city.matchingZoneStability === "all"
                                    ? t(
                                        "destinationMap.recommendations.stableBadge",
                                      )
                                    : t(
                                        "destinationMap.recommendations.partialBadge",
                                      )}
                                </span>
                                <span className="font-mono opacity-80">
                                  ({formatSep(city.minSeparationDeg, lang)}–
                                  {formatSep(city.maxSeparationDeg, lang)})
                                </span>
                              </span>
                            )}

                            {mode === "birthday" &&
                              data.nominalCalculationUtc && (
                                <span className="inline-flex items-center gap-1">
                                  <Calendar
                                    className="size-3 text-[#8fb6ff]"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {formatLocalDateTime(
                                      data.nominalCalculationUtc,
                                      city.timezone,
                                      lang,
                                    )}
                                  </span>
                                </span>
                              )}
                          </div>

                          {/* Separate Trip Status pill (never merged with astrological band!) */}
                          {trip && (
                            <span
                              className={cn(
                                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                trip.status === "confirmed" &&
                                  "border-emerald-400/45 bg-emerald-500/15 text-emerald-200",
                                trip.status === "conditional" &&
                                  "border-amber-400/45 bg-amber-500/15 text-amber-200",
                                trip.status === "unverified" &&
                                  "border-amber-300/35 bg-amber-500/10 text-amber-100",
                                trip.status === "ineligible" &&
                                  "border-rose-400/35 bg-rose-500/10 text-rose-200",
                              )}
                            >
                              <Plane className="size-2.5" aria-hidden="true" />
                              <span>
                                {t(`destinationMap.trip.status.${trip.status}`)}
                              </span>
                              {trip.qualifies &&
                                typeof trip.bestItinerary?.fareAmount ===
                                  "number" &&
                                trip.bestItinerary.fareCurrency && (
                                  <span className="font-mono">
                                    ·{" "}
                                    {formatFareCompact(
                                      trip.bestItinerary.fareAmount,
                                      trip.bestItinerary.fareCurrency,
                                      lang,
                                    )}
                                  </span>
                                )}
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
