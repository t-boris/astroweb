import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Crosshair,
  Focus,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  projectLngLat,
  type DestinationCityResult,
  type DestinationGoal,
  type DestinationMode,
  type GoalZoneOverlay,
  type TripEvaluationResult,
} from "@astroweb/chart-core";
import { toAppLanguage } from "@/lib/language";
import { HelpBubble } from "@/components/HelpBubble";
import { cn } from "@/lib/utils";
import {
  WORLD_LAND_PATHS,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
} from "./worldLandPaths";

export interface MapFocusTarget {
  lng: number;
  lat: number;
  seq: number;
}

export interface WorldZoneMapProps {
  overlay: GoalZoneOverlay;
  goal: DestinationGoal;
  mode: DestinationMode;
  matchingCities: readonly DestinationCityResult[];
  selectedCity: DestinationCityResult | null;
  currentCity: DestinationCityResult | null;
  tripResultsByCityId?: Record<string, TripEvaluationResult>;
  tripFilterActive?: boolean;
  onSelectCity: (cityId: string) => void;
  focusTarget?: MapFocusTarget | null;
}

interface ViewBoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type MapPresetKey = "world" | "europe-africa" | "americas" | "asia-oceania";

const MIN_ZOOM = 1;
const MAX_ZOOM = 12;

const WORLD_VIEWBOX: ViewBoxRect = {
  x: 0,
  y: 0,
  w: WORLD_MAP_WIDTH,
  h: WORLD_MAP_HEIGHT,
};

const REGION_PRESETS: Record<MapPresetKey, ViewBoxRect> = {
  world: WORLD_VIEWBOX,
  "europe-africa": { x: 200, y: 42, w: 410, h: 205 },
  americas: { x: 10, y: 46, w: 430, h: 215 },
  "asia-oceania": { x: 300, y: 54, w: 420, h: 210 },
};

const PRESET_ORDER: readonly MapPresetKey[] = [
  "world",
  "europe-africa",
  "americas",
  "asia-oceania",
];

interface GoalPalette {
  fill: string;
  stroke: string;
  exact: string;
  dotInner: string;
  dotOuter: string;
  hatchStroke: string;
}

const GOAL_PALETTES: Record<DestinationGoal, GoalPalette> = {
  "public-role": {
    fill: "#e8c969",
    stroke: "#f3da87",
    exact: "#fff0b8",
    dotInner: "#fff4cc",
    dotOuter: "#e8c969",
    hatchStroke: "#e8c969",
  },
  partnership: {
    fill: "#f48fb1",
    stroke: "#f8b4cb",
    exact: "#ffd6e5",
    dotInner: "#ffe3ee",
    dotOuter: "#f48fb1",
    hatchStroke: "#f48fb1",
  },
  "home-family": {
    fill: "#8fb6ff",
    stroke: "#b5d0ff",
    exact: "#dceaff",
    dotInner: "#e6f0ff",
    dotOuter: "#8fb6ff",
    hatchStroke: "#8fb6ff",
  },
};

function clampViewBox(vb: ViewBoxRect): ViewBoxRect {
  const minW = WORLD_MAP_WIDTH / MAX_ZOOM;
  const w = Math.max(minW, Math.min(WORLD_MAP_WIDTH, vb.w));
  const h = w / 2;
  const x = Math.max(0, Math.min(WORLD_MAP_WIDTH - w, vb.x));
  const y = Math.max(0, Math.min(WORLD_MAP_HEIGHT - h, vb.y));
  return { x, y, w, h };
}

function viewBoxCenteredAt(
  centerX: number,
  centerY: number,
  targetZoom: number,
): ViewBoxRect {
  const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom));
  const w = WORLD_MAP_WIDTH / clampedZoom;
  const h = w / 2;
  return clampViewBox({
    x: centerX - w / 2,
    y: centerY - h / 2,
    w,
    h,
  });
}

function viewBoxesClose(a: ViewBoxRect, b: ViewBoxRect): boolean {
  return (
    Math.abs(a.x - b.x) < 1 &&
    Math.abs(a.y - b.y) < 1 &&
    Math.abs(a.w - b.w) < 1 &&
    Math.abs(a.h - b.h) < 1
  );
}

function formatSepCompact(deg: number, lang: "en" | "ru"): string {
  const locale = lang === "ru" ? "ru-RU" : "en-US";
  const digits = deg >= 10 ? 1 : 2;
  return `${new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(deg)}°`;
}

export function WorldZoneMap({
  overlay,
  goal,
  mode,
  matchingCities,
  selectedCity,
  currentCity,
  tripResultsByCityId,
  tripFilterActive = false,
  onSelectCity,
  focusTarget = null,
}: WorldZoneMapProps) {
  const { t, i18n } = useTranslation();
  const lang = toAppLanguage(i18n.language);
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");
  const oceanGradientId = `world-ocean-${uid}`;
  const partialHatchId = `world-partial-hatch-${uid}`;

  const [viewBox, setViewBox] = useState<ViewBoxRect>(WORLD_VIEWBOX);
  const [isDragging, setIsDragging] = useState(false);
  const [lastFocusSeq, setLastFocusSeq] = useState<number | null>(
    focusTarget?.seq ?? null,
  );
  const [lastSelectedCityId, setLastSelectedCityId] = useState<string | null>(
    selectedCity?.cityId ?? null,
  );

  // Explicit focus requests (e.g. "Center on map" button on the city card).
  if (focusTarget && focusTarget.seq !== lastFocusSeq) {
    setLastFocusSeq(focusTarget.seq);
    const pt = projectLngLat(focusTarget.lng, focusTarget.lat);
    const currentZoom = WORLD_MAP_WIDTH / viewBox.w;
    setViewBox(viewBoxCenteredAt(pt.x, pt.y, Math.max(currentZoom, 3.2)));
  }

  // If already zoomed in and the selected city falls outside the viewport, pan gently to show it.
  if (selectedCity && selectedCity.cityId !== lastSelectedCityId) {
    setLastSelectedCityId(selectedCity.cityId);
    const currentZoom = WORLD_MAP_WIDTH / viewBox.w;
    if (currentZoom > 1.05) {
      const pt = projectLngLat(selectedCity.lng, selectedCity.lat);
      const padX = viewBox.w * 0.1;
      const padY = viewBox.h * 0.12;
      const inside =
        pt.x >= viewBox.x + padX &&
        pt.x <= viewBox.x + viewBox.w - padX &&
        pt.y >= viewBox.y + padY &&
        pt.y <= viewBox.y + viewBox.h - padY;
      if (!inside) {
        setViewBox(viewBoxCenteredAt(pt.x, pt.y, currentZoom));
      }
    }
  }

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startViewBox: ViewBoxRect;
    moved: boolean;
  } | null>(null);

  const palette = GOAL_PALETTES[goal];
  const zoom = WORLD_MAP_WIDTH / viewBox.w;
  const invScale = 1 / Math.sqrt(zoom);

  const handleZoomBy = useCallback((factor: number) => {
    setViewBox((prev) => {
      const cx = prev.x + prev.w / 2;
      const cy = prev.y + prev.h / 2;
      const nextZoom = (WORLD_MAP_WIDTH / prev.w) * factor;
      return viewBoxCenteredAt(cx, cy, nextZoom);
    });
  }, []);

  const handleResetWorld = useCallback(() => {
    setViewBox(WORLD_VIEWBOX);
  }, []);

  const handleFocusZone = useCallback(() => {
    let centerLat = 24;
    if (matchingCities.length > 0) {
      const topSlice = matchingCities.slice(0, 8);
      const avgLat =
        topSlice.reduce((sum, item) => sum + item.lat, 0) / topSlice.length;
      centerLat = Math.max(-42, Math.min(54, avgLat));
    }
    const pt = projectLngLat(overlay.nominalCenterLng, centerLat);
    setViewBox(viewBoxCenteredAt(pt.x, pt.y, 3));
  }, [matchingCities, overlay.nominalCenterLng]);

  const handleCenterOnSelected = useCallback(() => {
    if (!selectedCity) return;
    const pt = projectLngLat(selectedCity.lng, selectedCity.lat);
    setViewBox((prev) =>
      viewBoxCenteredAt(pt.x, pt.y, Math.max(WORLD_MAP_WIDTH / prev.w, 3.2)),
    );
  }, [selectedCity]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const target = e.target as Element | null;
      if (target?.closest?.("[data-city-marker='true']")) return;

      dragStateRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewBox: viewBox,
        moved: false,
      };
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic PointerEvents in automated tests have no active pointer.
      }
    },
    [viewBox],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const state = dragStateRef.current;
      if (!state || state.pointerId !== e.pointerId) return;
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxPx = e.clientX - state.startClientX;
      const dyPx = e.clientY - state.startClientY;
      if (!state.moved && Math.hypot(dxPx, dyPx) > 3) {
        state.moved = true;
      }
      if (!state.moved) return;

      const dxSvg = (dxPx / rect.width) * state.startViewBox.w;
      const dySvg = (dyPx / rect.height) * state.startViewBox.h;
      setViewBox(
        clampViewBox({
          x: state.startViewBox.x - dxSvg,
          y: state.startViewBox.y - dySvg,
          w: state.startViewBox.w,
          h: state.startViewBox.h,
        }),
      );
    },
    [],
  );

  const finishDrag = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore when pointer capture was never acquired.
    }
  }, []);

  const handleDoubleClick = useCallback((e: ReactMouseEvent<SVGSVGElement>) => {
    const target = e.target as Element | null;
    if (target?.closest?.("[data-city-marker='true']")) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    setViewBox((prev) => {
      const clickX = prev.x + relX * prev.w;
      const clickY = prev.y + relY * prev.h;
      const nextZoom = (WORLD_MAP_WIDTH / prev.w) * 1.7;
      return viewBoxCenteredAt(clickX, clickY, nextZoom);
    });
  }, []);

  const handleMarkerKeyDown = useCallback(
    (cityId: string, e: ReactKeyboardEvent<SVGGElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelectCity(cityId);
      }
    },
    [onSelectCity],
  );

  const activePreset = useMemo<MapPresetKey | null>(() => {
    for (const key of PRESET_ORDER) {
      if (viewBoxesClose(viewBox, REGION_PRESETS[key])) return key;
    }
    return null;
  }, [viewBox]);

  const hasTripBadges =
    mode === "birthday" &&
    tripResultsByCityId !== undefined &&
    Object.keys(tripResultsByCityId).length > 0;

  const mapAriaLabel = t("destinationMap.map.ariaLabel", {
    goal: t(`destinationMap.goals.${goal}.title`),
    mode:
      mode === "birthday"
        ? t("destinationMap.modes.birthday")
        : t("destinationMap.modes.relocation"),
  });

  // Compute smart non-clipping floating label placement for selectedCity.
  const selectedTag = useMemo(() => {
    if (!selectedCity) return null;
    const pt = projectLngLat(selectedCity.lng, selectedCity.lat);
    const cityName = lang === "ru" ? selectedCity.nameRu : selectedCity.nameEn;
    const text = `${cityName} · ${formatSepCompact(selectedCity.nominalSeparationDeg, lang)}`;
    const fontSize = 9.2 * invScale;
    const padX = 5.5 * invScale;
    const boxH = 15.5 * invScale;
    const estWidth = Math.max(44 * invScale, text.length * fontSize * 0.56 + padX * 2);
    const offset = 8.5 * invScale;

    let boxX = pt.x + offset;
    if (boxX + estWidth > viewBox.x + viewBox.w - 4 * invScale) {
      boxX = pt.x - offset - estWidth;
    }
    boxX = Math.max(
      viewBox.x + 3 * invScale,
      Math.min(viewBox.x + viewBox.w - estWidth - 3 * invScale, boxX),
    );

    let boxY = pt.y - boxH / 2;
    if (boxY < viewBox.y + 3 * invScale) {
      boxY = pt.y + offset;
    } else if (boxY + boxH > viewBox.y + viewBox.h - 3 * invScale) {
      boxY = pt.y - offset - boxH;
    }
    boxY = Math.max(
      viewBox.y + 3 * invScale,
      Math.min(viewBox.y + viewBox.h - boxH - 3 * invScale, boxY),
    );

    return {
      pt,
      text,
      fontSize,
      padX,
      boxX,
      boxY,
      boxW: estWidth,
      boxH,
    };
  }, [selectedCity, lang, invScale, viewBox]);

  const currentCityPt = useMemo(
    () => (currentCity ? projectLngLat(currentCity.lng, currentCity.lat) : null),
    [currentCity],
  );

  const zoomLabel = `${new Intl.NumberFormat(lang === "ru" ? "ru-RU" : "en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(zoom)}×`;

  return (
    <figure className="ds-card overflow-hidden">
      {/* Map toolbar: region presets + zoom controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 px-4 py-3">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={t("destinationMap.map.regionPresetsLabel")}
        >
          {PRESET_ORDER.map((presetKey) => {
            const active = activePreset === presetKey;
            return (
              <button
                key={presetKey}
                type="button"
                aria-pressed={active}
                onClick={() => setViewBox(REGION_PRESETS[presetKey])}
                className={cn(
                  "min-h-7 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  active
                    ? "border-primary bg-primary/20 text-[#8fb6ff]"
                    : "border-border/50 bg-transparent text-muted-foreground hover:border-primary/60 hover:text-foreground",
                )}
              >
                {t(`destinationMap.map.presets.${presetKey}`)}
              </button>
            );
          })}
        </div>

        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={t("destinationMap.map.zoomControlsLabel")}
        >
          <button
            type="button"
            onClick={handleFocusZone}
            className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border/50 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Focus className="size-3.5" aria-hidden="true" />
            <span>{t("destinationMap.map.focusZone")}</span>
          </button>

          {selectedCity && (
            <button
              type="button"
              onClick={handleCenterOnSelected}
              className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border/50 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Crosshair className="size-3.5" aria-hidden="true" />
              <span>{t("destinationMap.map.centerSelected")}</span>
            </button>
          )}

          <div className="inline-flex items-center rounded-full border border-border/50 bg-background/40 p-0.5">
            <button
              type="button"
              onClick={() => handleZoomBy(1 / 1.6)}
              disabled={zoom <= MIN_ZOOM + 0.01}
              aria-label={t("destinationMap.map.zoomOut")}
              className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/15 hover:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
            >
              <ZoomOut className="size-3.5" aria-hidden="true" />
            </button>
            <span
              className="min-w-10 px-1 text-center text-[11px] font-medium tabular-nums text-muted-foreground"
              aria-live="off"
            >
              {zoomLabel}
            </span>
            <button
              type="button"
              onClick={() => handleZoomBy(1.6)}
              disabled={zoom >= MAX_ZOOM - 0.05}
              aria-label={t("destinationMap.map.zoomIn")}
              className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/15 hover:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
            >
              <ZoomIn className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleResetWorld}
              disabled={activePreset === "world"}
              aria-label={t("destinationMap.map.resetView")}
              className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/15 hover:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
            >
              <Maximize2 className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Interactive SVG World Map */}
      <div className="relative bg-[#090f22]">
        <svg
          ref={svgRef}
          role="img"
          aria-label={mapAriaLabel}
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onDoubleClick={handleDoubleClick}
          style={{ touchAction: zoom > 1.01 ? "none" : "pan-y" }}
          className={cn(
            "block aspect-[2/1] w-full select-none",
            isDragging
              ? "cursor-grabbing"
              : zoom > 1.01
                ? "cursor-grab"
                : "cursor-default",
          )}
        >
          <defs>
            <radialGradient id={oceanGradientId} cx="50%" cy="45%" r="65%">
              <stop offset="0%" stopColor="#101a36" />
              <stop offset="100%" stopColor="#070c1b" />
            </radialGradient>
            <pattern
              id={partialHatchId}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke={palette.hatchStroke}
                strokeOpacity={0.55}
                strokeWidth="1.6"
              />
            </pattern>
          </defs>

          {/* 1. Ocean backdrop */}
          <rect
            x={0}
            y={0}
            width={WORLD_MAP_WIDTH}
            height={WORLD_MAP_HEIGHT}
            fill={`url(#${oceanGradientId})`}
          />

          {/* 2. Subtle latitude / longitude graticule */}
          <g pointerEvents="none" aria-hidden="true">
            {[60, 120, 180, 240, 300].map((y) => (
              <line
                key={`lat-${y}`}
                x1={0}
                y1={y}
                x2={WORLD_MAP_WIDTH}
                y2={y}
                stroke="#8fb6ff"
                strokeOpacity={y === 180 ? 0.2 : 0.1}
                strokeWidth={y === 180 ? 0.8 : 0.5}
                strokeDasharray={y === 180 ? undefined : "3 3"}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {[120, 240, 360, 480, 600].map((x) => (
              <line
                key={`lng-${x}`}
                x1={x}
                y1={0}
                x2={x}
                y2={WORLD_MAP_HEIGHT}
                stroke="#8fb6ff"
                strokeOpacity={x === 360 ? 0.2 : 0.1}
                strokeWidth={x === 360 ? 0.8 : 0.5}
                strokeDasharray={x === 360 ? undefined : "3 3"}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>

          {/* 3. World country land polygons */}
          <g
            data-layer="countries"
            fill="#172342"
            stroke="#8fb6ff"
            strokeOpacity={0.26}
            strokeWidth={0.55}
            strokeLinejoin="round"
            pointerEvents="none"
          >
            {WORLD_LAND_PATHS.map((d, idx) => (
              <path
                key={idx}
                d={d}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>

          {/* 4. Geographic angular-match zone overlays (locked to 720x360 world coordinates) */}
          <g data-layer="zone-overlay" pointerEvents="none">
            {!overlay.isUncertain ? (
              <>
                {overlay.outerBandPaths.map((d, idx) => (
                  <path
                    key={`outer-${idx}`}
                    d={d}
                    fill={palette.fill}
                    fillOpacity={0.22}
                    stroke={palette.stroke}
                    strokeOpacity={0.42}
                    strokeWidth={0.8}
                    strokeDasharray="3 2"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {overlay.innerBandPaths.map((d, idx) => (
                  <path
                    key={`inner-${idx}`}
                    d={d}
                    fill={palette.fill}
                    fillOpacity={0.46}
                    stroke={palette.stroke}
                    strokeOpacity={0.68}
                    strokeWidth={0.9}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {overlay.exactPaths.map((d, idx) => (
                  <path
                    key={`exact-${idx}`}
                    d={d}
                    fill="none"
                    stroke={palette.exact}
                    strokeWidth={1.65}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </>
            ) : (
              <>
                {/* Uncertain birth-time interval: partial zone (hatch + soft tint) vs full-interval stable zone (solid) */}
                {overlay.partialZonePaths.map((d, idx) => (
                  <g key={`partial-${idx}`}>
                    <path
                      d={d}
                      fill={palette.fill}
                      fillOpacity={0.14}
                    />
                    <path
                      d={d}
                      fill={`url(#${partialHatchId})`}
                      stroke={palette.stroke}
                      strokeOpacity={0.48}
                      strokeWidth={0.85}
                      strokeDasharray="3 3"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                ))}
                {overlay.stableZonePaths.map((d, idx) => (
                  <path
                    key={`stable-outer-${idx}`}
                    d={d}
                    fill={palette.fill}
                    fillOpacity={0.36}
                    stroke={palette.exact}
                    strokeOpacity={0.78}
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {overlay.stableInnerPaths.map((d, idx) => (
                  <path
                    key={`stable-inner-${idx}`}
                    d={d}
                    fill={palette.fill}
                    fillOpacity={0.58}
                    stroke={palette.exact}
                    strokeOpacity={0.92}
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {overlay.exactPaths.map((d, idx) => (
                  <path
                    key={`nominal-exact-${idx}`}
                    d={d}
                    fill="none"
                    stroke={palette.exact}
                    strokeWidth={1.5}
                    strokeDasharray="5 3"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </>
            )}
          </g>

          {/* 5. Matching city markers */}
          <g data-layer="matching-cities">
            {matchingCities.map((city) => {
              const isSelected = selectedCity?.cityId === city.cityId;
              const isCurrent = currentCity?.cityId === city.cityId;
              if (isSelected) return null; // Rendered on top in selected layer
              const pt = projectLngLat(city.lng, city.lat);
              const isInner = city.band === "inner";
              const radius = (isInner ? 3.2 : 2.5) * invScale;
              const hitRadius = Math.max(6 * invScale, radius + 3 * invScale);
              const trip =
                mode === "birthday"
                  ? tripResultsByCityId?.[city.cityId]
                  : undefined;
              const labelName = lang === "ru" ? city.nameRu : city.nameEn;
              const labelCountry =
                lang === "ru" ? city.countryRu : city.countryEn;
              const sepText = formatSepCompact(city.nominalSeparationDeg, lang);

              return (
                <g
                  key={city.cityId}
                  data-city-marker="true"
                  role="button"
                  tabIndex={0}
                  aria-label={`${labelName}, ${labelCountry} — ${sepText}`}
                  onClick={() => onSelectCity(city.cityId)}
                  onKeyDown={(e) => handleMarkerKeyDown(city.cityId, e)}
                  className="cursor-pointer focus:outline-none"
                >
                  <title>{`${labelName}, ${labelCountry} (${sepText})`}</title>
                  {/* Invisible hit area for easier clicking */}
                  <circle cx={pt.x} cy={pt.y} r={hitRadius} fill="transparent" />

                  {/* Optional Birthday trip qualification status ring */}
                  {trip?.status === "confirmed" && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={radius + 2.1 * invScale}
                      fill="none"
                      stroke="#34d399"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  {trip?.status === "conditional" && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={radius + 2.1 * invScale}
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth={1.5}
                      strokeDasharray="2.5 2"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}

                  {/* City marker dot */}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={radius}
                    fill={
                      isCurrent
                        ? "#67e8f9"
                        : isInner
                          ? palette.dotInner
                          : palette.dotOuter
                    }
                    fillOpacity={
                      tripFilterActive && trip && !trip.qualifies ? 0.35 : 0.96
                    }
                    stroke="#070c1b"
                    strokeWidth={1.1}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })}
          </g>

          {/* 6. Current city diamond marker (when available and not selected) */}
          {currentCity &&
            currentCityPt &&
            currentCity.cityId !== selectedCity?.cityId && (
            <g
              data-city-marker="true"
              data-marker="current-city"
              role="button"
              tabIndex={0}
              aria-label={`${t("destinationMap.map.currentCityMarker")}: ${
                lang === "ru" ? currentCity.nameRu : currentCity.nameEn
              }`}
              onClick={() => onSelectCity(currentCity.cityId)}
              onKeyDown={(e) => handleMarkerKeyDown(currentCity.cityId, e)}
              className="cursor-pointer focus:outline-none"
            >
              <title>
                {`${t("destinationMap.map.currentCityMarker")}: ${
                  lang === "ru" ? currentCity.nameRu : currentCity.nameEn
                } (${formatSepCompact(currentCity.nominalSeparationDeg, lang)})`}
              </title>
              <circle
                cx={currentCityPt.x}
                cy={currentCityPt.y}
                r={7 * invScale}
                fill="transparent"
              />
              {(() => {
                const s = 4.5 * invScale;
                const { x, y } = currentCityPt;
                return (
                  <polygon
                    points={`${x},${y - s} ${x + s},${y} ${x},${y + s} ${x - s},${y}`}
                    fill="#22d3ee"
                    stroke="#f0fdff"
                    strokeWidth={1.25}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })()}
            </g>
          )}

          {/* 7. Selected city marker + floating tag (always rendered on top, including out-of-zone cities) */}
          {selectedCity && selectedTag && (
            <g
              data-city-marker="true"
              data-marker="selected-city"
              role="button"
              tabIndex={0}
              aria-label={`${
                lang === "ru" ? selectedCity.nameRu : selectedCity.nameEn
              } — ${formatSepCompact(selectedCity.nominalSeparationDeg, lang)}`}
              onClick={() => onSelectCity(selectedCity.cityId)}
              onKeyDown={(e) => handleMarkerKeyDown(selectedCity.cityId, e)}
              className="cursor-pointer focus:outline-none"
            >
              <title>
                {`${lang === "ru" ? selectedCity.nameRu : selectedCity.nameEn} (${formatSepCompact(selectedCity.nominalSeparationDeg, lang)})`}
              </title>
              {/* Outer halo */}
              <circle
                cx={selectedTag.pt.x}
                cy={selectedTag.pt.y}
                r={7.8 * invScale}
                fill={
                  selectedCity.band === "outside" ? "#fb7185" : palette.exact
                }
                fillOpacity={0.22}
                stroke={
                  selectedCity.band === "outside" ? "#fda4af" : "#ffffff"
                }
                strokeWidth={1.5}
                strokeDasharray={
                  selectedCity.band === "outside" ? "3 2" : undefined
                }
                vectorEffect="non-scaling-stroke"
              />
              {/* Inner crisp pin (cyan diamond when selected city is also current city) */}
              {currentCity && currentCity.cityId === selectedCity.cityId ? (
                (() => {
                  const s = 4.5 * invScale;
                  const { x, y } = selectedTag.pt;
                  return (
                    <polygon
                      points={`${x},${y - s} ${x + s},${y} ${x},${y + s} ${x - s},${y}`}
                      fill="#22d3ee"
                      stroke="#f0fdff"
                      strokeWidth={1.25}
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })()
              ) : (
                <circle
                  cx={selectedTag.pt.x}
                  cy={selectedTag.pt.y}
                  r={3.8 * invScale}
                  fill={
                    selectedCity.band === "outside" ? "#fb7185" : "#ffffff"
                  }
                  stroke="#070c1b"
                  strokeWidth={1.3}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {/* Floating SVG name & separation badge */}
              <g pointerEvents="none">
                <rect
                  x={selectedTag.boxX}
                  y={selectedTag.boxY}
                  width={selectedTag.boxW}
                  height={selectedTag.boxH}
                  rx={3.5 * invScale}
                  ry={3.5 * invScale}
                  fill="#0b1124"
                  fillOpacity={0.92}
                  stroke={
                    selectedCity.band === "outside"
                      ? "#fb7185"
                      : palette.exact
                  }
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={selectedTag.boxX + selectedTag.padX}
                  y={selectedTag.boxY + selectedTag.boxH * 0.68}
                  fill="#eaf0ff"
                  fontSize={selectedTag.fontSize}
                  fontWeight={600}
                  fontFamily="Hanken Grotesk, system-ui, sans-serif"
                >
                  {selectedTag.text}
                </text>
              </g>
            </g>
          )}
        </svg>
      </div>

      {/* Accessible Legend & Caption (<figcaption>) */}
      <figcaption className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 border-t border-border/40 bg-background/30 px-4 py-3 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <HelpBubble helpKey="destinationMap.bands">
            <span className="font-medium text-foreground">
              {t("destinationMap.map.legend.title")}:
            </span>
          </HelpBubble>

          {!overlay.isUncertain ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-0.5 w-4 rounded-full"
                  style={{ backgroundColor: palette.exact }}
                />
                <span>{t("destinationMap.map.legend.exact")}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-4 rounded-[2px] border"
                  style={{
                    backgroundColor: palette.fill,
                    opacity: 0.65,
                    borderColor: palette.stroke,
                  }}
                />
                <span>{t("destinationMap.map.legend.innerBand")}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-4 rounded-[2px] border border-dashed"
                  style={{
                    backgroundColor: palette.fill,
                    opacity: 0.28,
                    borderColor: palette.stroke,
                  }}
                />
                <span>{t("destinationMap.map.legend.outerBand")}</span>
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-4 rounded-[2px] border"
                  style={{
                    backgroundColor: palette.fill,
                    opacity: 0.6,
                    borderColor: palette.exact,
                  }}
                />
                <span>{t("destinationMap.map.legend.stableInterval")}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-4 rounded-[2px] border border-dashed"
                  style={{
                    backgroundImage: `repeating-linear-gradient(45deg, ${palette.fill}88 0 2px, transparent 2px 4px)`,
                    borderColor: palette.stroke,
                  }}
                />
                <span>{t("destinationMap.map.legend.partialInterval")}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-4 border-t-2 border-dashed"
                  style={{ borderColor: palette.exact }}
                />
                <span>{t("destinationMap.map.legend.nominalExact")}</span>
              </span>
            </>
          )}

          {currentCity && (
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rotate-45 border border-[#f0fdff] bg-[#22d3ee]"
              />
              <span>{t("destinationMap.map.currentCityMarker")}</span>
            </span>
          )}

          {hasTripBadges && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block size-2.5 rounded-full border-2 border-emerald-400"
                />
                <span>{t("destinationMap.trip.status.confirmed")}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block size-2.5 rounded-full border-2 border-dashed border-amber-400"
                />
                <span>{t("destinationMap.trip.status.conditional")}</span>
              </span>
            </>
          )}
        </div>

        <span className="text-[11px] text-muted-foreground/80">
          {t("destinationMap.map.panZoomHint")}
        </span>
      </figcaption>
    </figure>
  );
}
