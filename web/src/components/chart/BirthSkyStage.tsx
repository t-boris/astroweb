import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Compass, Eye, Globe, RotateCcw, Sparkles, X } from "lucide-react";
import {
  ANGLE_COLOR,
  CHART_LAYOUT,
  SIGN_ELEMENTS,
  angleEntries,
  buildBirthSkyModel,
  connectedIds,
  eclipticToHorizontal,
  eclipticToSvgAngle,
  formatCompassBearing,
  formatDegreeMinute,
  interpolateCameraAngles,
  interpolateCameraBasis,
  makeSkyCamera,
  normalizeDegrees,
  polarToCartesian,
  projectBirthSkyFrame,
  signGlyph,
  signedAngleDelta,
  type BirthSkyFrame,
  type BirthSkyModel,
  type BirthSkyPoint,
  type Point2D,
  type ProjectedPoint3D,
  type SkyCameraAngles,
} from "@astroweb/chart-core";
import { cn } from "@/lib/utils";
import { signLabel } from "@/lib/signs";
import type { ChartResult } from "@/types";
import type { BirthSkyInitialFocus } from "./birthSkyTypes";
import { buildWheelModel } from "./wheelModel";
import WheelStage, { type WheelFocus } from "./WheelStage";
import type { TooltipTarget } from "./ChartTooltip";
import { clickReleasesPinned, keyReleasesPinned } from "./wheelSelection";
import { ELEMENT_COLORS } from "./utils/elementColors";
import { pointLabel } from "./utils/labels";

export interface BirthSkyStageProps {
  birthChart: ChartResult;
  initialFocus: BirthSkyInitialFocus;
  focusRequestId?: number;
  initialMorph?: number;
  initialTrackedPlanetId?: string | null;
  activeFilters: ReadonlySet<string>;
  showSymbols: boolean;
  onSelectedIdChange?: (id: string | null) => void;
}

const ANIMATION_DURATION_MS = 850;
const DRAG_THRESHOLD_PX = 5;
const MORPH_DRAG_PX = 220;
const MORPH_SNAP_THRESHOLD = 0.35;
const SETTLED_THRESHOLD = 0.999;
const TRAIL_SAMPLES = 12;
const HEMISPHERE_ARC_STEPS = 24;
const HOVER_LEAVE_GRACE_MS = 180;
const TOOLTIP_LEAVE_GRACE_MS = 120;

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

const NOOP_HOVER = () => {};
const NOOP_SELECT = () => {};

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startMorph: number;
  startCamera: SkyCameraAngles;
  axis: "none" | "morph" | "orbit";
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function smoothstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

function safeNum(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function fmt(value: number, fallback = 0): string {
  return safeNum(value, fallback).toFixed(2);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Build an SVG polyline path from an open sequence of 2D/3D projected points. */
function polylinePath(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length < 2) return "";
  let d = `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${fmt(points[i].x)} ${fmt(points[i].y)}`;
  }
  return d;
}

/** Build a closed SVG polygon path from a cyclic list of points. */
function closedRingPath(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length < 3) return "";
  return `${polylinePath(points)} Z`;
}

/**
 * Split a closed 3D projected ring into its front (`depth >= 0`) and back (`depth < 0`)
 * edge paths so translucent celestial circles show crisp 3D depth separation.
 */
function splitRingByDepth(points: ReadonlyArray<ProjectedPoint3D>): {
  front: string;
  back: string;
} {
  const n = points.length;
  if (n < 2) return { front: "", back: "" };

  let front = "";
  let back = "";
  let prevFront = false;
  let prevBack = false;

  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const isFront = (a.depth + b.depth) * 0.5 >= 0;
    if (isFront) {
      if (!prevFront) {
        front += `${front ? " " : ""}M ${fmt(a.x)} ${fmt(a.y)}`;
      }
      front += ` L ${fmt(b.x)} ${fmt(b.y)}`;
      prevFront = true;
      prevBack = false;
    } else {
      if (!prevBack) {
        back += `${back ? " " : ""}M ${fmt(a.x)} ${fmt(a.y)}`;
      }
      back += ` L ${fmt(b.x)} ${fmt(b.y)}`;
      prevBack = true;
      prevFront = false;
    }
  }

  return { front, back };
}

/**
 * Compute the exact 2D unit screen direction pointing toward Nadir (`u`) and the
 * perpendicular horizon-silhouette direction (`t`) for shading the below-horizon dome.
 */
function computeHemisphereDirections(frame: BirthSkyFrame): {
  nadirDir: Point2D;
  tangentDir: Point2D;
} {
  const nadir = frame.cardinals.find((c) => c.id === "Nadir");
  if (nadir) {
    const dx = nadir.x - frame.cx;
    const dy = nadir.y - frame.cy;
    const len = Math.hypot(dx, dy);
    if (len > 1e-3) {
      const ux = dx / len;
      const uy = dy / len;
      return {
        nadirDir: { x: ux, y: uy },
        tangentDir: { x: -uy, y: ux },
      };
    }
  }
  return {
    nadirDir: { x: 0, y: 1 },
    tangentDir: { x: -1, y: 0 },
  };
}

/**
 * Build the SVG path covering the below-horizon hemisphere inside the celestial sphere:
 * traces the front arc of the local horizon from rim to rim, then closes around the
 * Nadir semicircle of radius `frame.radius`.
 */
function buildBelowHorizonHemispherePath(
  frame: BirthSkyFrame,
  nadirDir: Point2D,
  tangentDir: Point2D,
): string {
  const { cx, cy, radius, horizonRing } = frame;
  if (horizonRing.length < 4 || !Number.isFinite(radius) || radius <= 0) {
    return "";
  }

  const frontPoints = horizonRing
    .filter((pt) => pt.depth >= -1e-4)
    .map((pt) => ({
      pt,
      projT: (pt.x - cx) * tangentDir.x + (pt.y - cy) * tangentDir.y,
    }))
    .sort((a, b) => a.projT - b.projT);

  const startRim: Point2D = {
    x: cx - radius * tangentDir.x,
    y: cy - radius * tangentDir.y,
  };
  const endRim: Point2D = {
    x: cx + radius * tangentDir.x,
    y: cy + radius * tangentDir.y,
  };

  let d = `M ${fmt(startRim.x)} ${fmt(startRim.y)}`;
  for (const item of frontPoints) {
    d += ` L ${fmt(item.pt.x)} ${fmt(item.pt.y)}`;
  }
  d += ` L ${fmt(endRim.x)} ${fmt(endRim.y)}`;

  // Semicircle on the Nadir side from +tangentDir through +nadirDir to -tangentDir.
  for (let k = 1; k <= HEMISPHERE_ARC_STEPS; k++) {
    const phi = (k / HEMISPHERE_ARC_STEPS) * Math.PI;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    const x = cx + radius * (cosPhi * tangentDir.x + sinPhi * nadirDir.x);
    const y = cy + radius * (cosPhi * tangentDir.y + sinPhi * nadirDir.y);
    d += ` L ${fmt(x)} ${fmt(y)}`;
  }

  return `${d} Z`;
}

/**
 * Build a lightweight 12-sample SVG motion trail showing the path the tracked planet
 * followed from its opening birth-sky coordinate (`t = 0`) to the current `morph`.
 */
function buildTrackedPlanetTrailPath(
  model: BirthSkyModel,
  point: BirthSkyPoint,
  camera: SkyCameraAngles,
  morph: number,
  cx: number,
  cy: number,
  radius: number,
): string {
  if (morph <= 0.02) return "";
  const skyBasis = makeSkyCamera(camera.azimuthDeg, camera.pitchDeg);
  const trailPoints: Point2D[] = [];

  for (let i = 0; i <= TRAIL_SAMPLES; i++) {
    const s = (i / TRAIL_SAMPLES) * morph;
    const sEase = smoothstep(s);
    const basis = interpolateCameraBasis(skyBasis, model.wheelCamera, sEase);
    const spreadT = smoothstep(clamp((s - 0.65) / 0.35, 0, 1));
    const vec =
      spreadT <= 0
        ? point.vec
        : eclipticToHorizontal(
            normalizeDegrees(point.lon + signedAngleDelta(point.lon, point.displayLon) * spreadT),
            model.ramcDeg,
            model.obliquityDeg,
            model.lat,
          ).vec;

    const x = cx + radius * (vec.x * basis.right.x + vec.y * basis.right.y + vec.z * basis.right.z);
    const y = cy - radius * (vec.x * basis.up.x + vec.y * basis.up.y + vec.z * basis.up.z);
    trailPoints.push({ x, y });
  }

  return polylinePath(trailPoints);
}

/** Build a small triangular arrowhead polygon pointing from `start` toward `end`. */
function buildArrowheadPolygon(start: Point2D, end: Point2D, length = 12, halfWidth = 5.5): string {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return "";
  const ux = dx / dist;
  const uy = dy / dist;
  const bx = end.x - ux * length;
  const by = end.y - uy * length;
  const px = -uy * halfWidth;
  const py = ux * halfWidth;
  return `${fmt(end.x)},${fmt(end.y)} ${fmt(bx + px)},${fmt(by + py)} ${fmt(bx - px)},${fmt(by - py)}`;
}

export default function BirthSkyStage({
  birthChart,
  initialFocus,
  focusRequestId,
  initialMorph = 0,
  initialTrackedPlanetId = null,
  activeFilters,
  showSymbols,
  onSelectedIdChange,
}: BirthSkyStageProps) {
  const { t } = useTranslation();
  const { cx, cy, planetRadius, houseInner } = CHART_LAYOUT;

  const skyModel = useMemo(() => buildBirthSkyModel(birthChart), [birthChart]);
  const wheelModel = useMemo(
    () => buildWheelModel(birthChart, activeFilters),
    [birthChart, activeFilters],
  );

  const skyPointIdSet = useMemo(
    () => new Set(skyModel ? skyModel.skyPoints.map((p) => p.id) : []),
    [skyModel],
  );

  const initialClampedMorph = clamp(initialMorph, 0, 1);
  const defaultCamera: SkyCameraAngles = skyModel
    ? initialFocus === "asc"
      ? skyModel.easternHorizonCamera
      : skyModel.overviewCamera
    : { azimuthDeg: 0, pitchDeg: 18 };

  const [morph, setMorph] = useState<number>(initialClampedMorph);
  const [camera, setCamera] = useState<SkyCameraAngles>(defaultCamera);
  const [ascHighlighted, setAscHighlighted] = useState<boolean>(initialFocus === "asc");
  const [trackedPlanetId, setTrackedPlanetId] = useState<string | null>(
    initialTrackedPlanetId ?? null,
  );
  const [wheelHoveredId, setWheelHoveredId] = useState<string | null>(null);
  const [wheelSelectedId, setWheelSelectedId] = useState<string | null>(
    initialTrackedPlanetId ?? null,
  );
  const [isDragging, setIsDragging] = useState(false);

  const wheelSvgRef = useRef<SVGSVGElement>(null);
  const previewSvgRef = useRef<SVGSVGElement>(null);
  const morphRef = useRef<number>(initialClampedMorph);
  const cameraRef = useRef<SkyCameraAngles>(defaultCamera);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const tooltipHoveringRef = useRef<boolean>(false);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevFocusRequestIdRef = useRef<number | undefined>(focusRequestId);

  const settled = morph >= SETTLED_THRESHOLD;
  const wheelFocusId = wheelHoveredId ?? wheelSelectedId;

  const clearHoverLeaveTimer = useCallback(() => {
    if (hoverLeaveTimerRef.current !== null) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  }, []);

  const cancelAnimation = useCallback(() => {
    if (rafRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancelAnimation();
      clearHoverLeaveTimer();
    };
  }, [cancelAnimation, clearHoverLeaveTimer]);

  const animateTo = useCallback(
    (targetMorph: number, targetCamera: SkyCameraAngles, highlightAsc: boolean) => {
      cancelAnimation();
      const clampedTarget = clamp(targetMorph, 0, 1);
      setAscHighlighted(highlightAsc);

      const startMorph = morphRef.current;
      const startCamera = cameraRef.current;
      const unchanged =
        Math.abs(startMorph - clampedTarget) < 1e-4 &&
        Math.abs(signedAngleDelta(startCamera.azimuthDeg, targetCamera.azimuthDeg)) < 0.05 &&
        Math.abs(startCamera.pitchDeg - targetCamera.pitchDeg) < 0.05;

      if (
        unchanged ||
        prefersReducedMotion() ||
        isDocumentHidden() ||
        typeof requestAnimationFrame !== "function"
      ) {
        morphRef.current = clampedTarget;
        cameraRef.current = targetCamera;
        setMorph(clampedTarget);
        setCamera(targetCamera);
        return;
      }

      let startTime: number | null = null;

      const step = (now: number) => {
        const timestamp = Number.isFinite(now) ? now : Date.now();
        if (startTime === null) {
          startTime = timestamp;
        }
        const elapsed = Math.max(0, timestamp - startTime);
        const rawT = clamp(elapsed / ANIMATION_DURATION_MS, 0, 1);
        const eased =
          rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
        const nextMorph = lerp(startMorph, clampedTarget, eased);
        const nextCamera = interpolateCameraAngles(startCamera, targetCamera, eased);

        morphRef.current = nextMorph;
        cameraRef.current = nextCamera;
        setMorph(nextMorph);
        setCamera(nextCamera);

        if (rawT < 1) {
          rafRef.current = requestAnimationFrame(step);
        } else {
          morphRef.current = clampedTarget;
          cameraRef.current = targetCamera;
          setMorph(clampedTarget);
          setCamera(targetCamera);
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(step);
    },
    [cancelAnimation],
  );

  const handleFocusEasternHorizon = useCallback(() => {
    if (!skyModel) return;
    clearHoverLeaveTimer();
    tooltipHoveringRef.current = false;
    setWheelHoveredId(null);
    setWheelSelectedId(null);
    animateTo(0, skyModel.easternHorizonCamera, true);
  }, [skyModel, clearHoverLeaveTimer, animateTo]);

  const handleOverviewCamera = useCallback(() => {
    if (!skyModel) return;
    animateTo(0, skyModel.overviewCamera, false);
  }, [skyModel, animateTo]);

  const handleToggleMorph = useCallback(() => {
    if (!skyModel) return;
    if (settled) {
      clearHoverLeaveTimer();
      tooltipHoveringRef.current = false;
      setWheelHoveredId(null);
      setWheelSelectedId(trackedPlanetId);
      animateTo(0, skyModel.overviewCamera, false);
    } else {
      animateTo(1, cameraRef.current, false);
    }
  }, [skyModel, settled, trackedPlanetId, clearHoverLeaveTimer, animateTo]);

  // Respond to external "Show in sky" requests (monotonic focusRequestId counter).
  useEffect(() => {
    if (focusRequestId === undefined || focusRequestId === prevFocusRequestIdRef.current) {
      return;
    }
    if (!skyModel) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled || focusRequestId === prevFocusRequestIdRef.current) return;
      prevFocusRequestIdRef.current = focusRequestId;
      handleFocusEasternHorizon();
    });
    return () => {
      cancelled = true;
    };
  }, [focusRequestId, skyModel, handleFocusEasternHorizon]);

  // Report current selected id back to BirthSkyFlow (used for Exit and two-step Escape).
  const reportedSelectedId = settled ? wheelSelectedId : trackedPlanetId;
  useEffect(() => {
    onSelectedIdChange?.(reportedSelectedId);
  }, [onSelectedIdChange, reportedSelectedId]);

  // Outside click / Escape releases pinned wheel tooltip (when settled) or tracked planet (when in sky).
  useEffect(() => {
    if (settled) {
      if (wheelSelectedId === null) return;
      const onClick = (event: MouseEvent) => {
        if (
          event.target instanceof Element &&
          event.target.closest("[data-birth-sky-planet-bar], [data-birth-sky-controls]")
        ) {
          return;
        }
        if (clickReleasesPinned(event.target, wheelSvgRef.current)) {
          setWheelSelectedId(null);
        }
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (keyReleasesPinned(event.key)) {
          clearHoverLeaveTimer();
          tooltipHoveringRef.current = false;
          setWheelHoveredId(null);
          setWheelSelectedId(null);
        }
      };
      document.addEventListener("click", onClick);
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("click", onClick);
        document.removeEventListener("keydown", onKeyDown);
      };
    }

    if (trackedPlanetId === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (keyReleasesPinned(event.key)) {
        setTrackedPlanetId(null);
        setWheelSelectedId(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [settled, wheelSelectedId, trackedPlanetId, clearHoverLeaveTimer]);

  const handleToggleTrackedPlanet = useCallback(
    (id: string) => {
      const next = trackedPlanetId === id ? null : id;
      setTrackedPlanetId(next);
      setWheelSelectedId(next);
      if (next === null) {
        clearHoverLeaveTimer();
        tooltipHoveringRef.current = false;
        setWheelHoveredId(null);
      }
    },
    [trackedPlanetId, clearHoverLeaveTimer],
  );

  const handleClearSelection = useCallback(() => {
    clearHoverLeaveTimer();
    tooltipHoveringRef.current = false;
    setTrackedPlanetId(null);
    setWheelSelectedId(null);
    setWheelHoveredId(null);
  }, [clearHoverLeaveTimer]);

  const handleWheelHover = useCallback(
    (id: string | null) => {
      clearHoverLeaveTimer();
      if (id !== null) {
        setWheelHoveredId(id);
        return;
      }
      hoverLeaveTimerRef.current = setTimeout(() => {
        if (!tooltipHoveringRef.current) {
          setWheelHoveredId(null);
        }
      }, HOVER_LEAVE_GRACE_MS);
    },
    [clearHoverLeaveTimer],
  );

  const handleTooltipPointerEnter = useCallback(() => {
    tooltipHoveringRef.current = true;
    clearHoverLeaveTimer();
  }, [clearHoverLeaveTimer]);

  const handleTooltipPointerLeave = useCallback(() => {
    tooltipHoveringRef.current = false;
    clearHoverLeaveTimer();
    hoverLeaveTimerRef.current = setTimeout(() => {
      if (!tooltipHoveringRef.current) {
        setWheelHoveredId(null);
      }
    }, TOOLTIP_LEAVE_GRACE_MS);
  }, [clearHoverLeaveTimer]);

  const handleWheelSelect = useCallback(
    (id: string) => {
      const next = wheelSelectedId === id ? null : id;
      setWheelSelectedId(next);
      if (next !== null) {
        if (skyPointIdSet.has(next)) {
          setTrackedPlanetId(next);
        }
      } else if (wheelSelectedId !== null && skyPointIdSet.has(wheelSelectedId)) {
        setTrackedPlanetId(null);
      }
    },
    [wheelSelectedId, skyPointIdSet],
  );

  // Pointer drag gesture on the sky stage (vertical = sky-to-wheel morph, horizontal = horizon orbit).
  const handleStagePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (settled || event.button !== 0) return;
      if (
        event.target instanceof Element &&
        event.target.closest("[data-sky-point], button, input, a")
      ) {
        return;
      }
      cancelAnimation();
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startMorph: morphRef.current,
        startCamera: cameraRef.current,
        axis: "none",
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic PointerEvents in tests do not have an active pointer to capture.
      }
    },
    [settled, cancelAnimation],
  );

  const handleStagePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;

      const totalDx = event.clientX - drag.startX;
      const totalDy = event.clientY - drag.startY;

      if (drag.axis === "none") {
        if (Math.hypot(totalDx, totalDy) < DRAG_THRESHOLD_PX) return;
        if (Math.abs(totalDy) >= Math.abs(totalDx) || drag.startMorph >= 0.25) {
          drag.axis = "morph";
        } else {
          drag.axis = "orbit";
        }
        setIsDragging(true);
      }

      if (drag.axis === "morph") {
        const nextMorph = clamp(drag.startMorph + totalDy / MORPH_DRAG_PX, 0, 1);
        if (nextMorph >= SETTLED_THRESHOLD) {
          morphRef.current = 1;
          setMorph(1);
          setAscHighlighted(false);
          dragRef.current = null;
          setIsDragging(false);
          try {
            event.currentTarget.releasePointerCapture(event.pointerId);
          } catch {
            // Ignore when capture was not active.
          }
          return;
        }
        morphRef.current = nextMorph;
        setMorph(nextMorph);
        if (nextMorph >= 0.7) {
          setAscHighlighted(false);
        }
      } else if (drag.axis === "orbit") {
        const nextAzimuth = normalizeDegrees(drag.startCamera.azimuthDeg - totalDx * 0.45);
        const nextPitch = clamp(drag.startCamera.pitchDeg + totalDy * 0.25, -12, 48);
        const nextCamera: SkyCameraAngles = { azimuthDeg: nextAzimuth, pitchDeg: nextPitch };
        cameraRef.current = nextCamera;
        setCamera(nextCamera);
        if (
          skyModel &&
          Math.abs(signedAngleDelta(nextAzimuth, skyModel.easternHorizonCamera.azimuthDeg)) > 25
        ) {
          setAscHighlighted(false);
        }
      }
    },
    [skyModel],
  );

  const finishStageDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setIsDragging(false);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore when capture was not active.
      }
      if (!cancelled && drag.axis === "morph") {
        const currentMorph = morphRef.current;
        if (currentMorph >= MORPH_SNAP_THRESHOLD) {
          animateTo(1, cameraRef.current, false);
        } else {
          animateTo(0, cameraRef.current, ascHighlighted);
        }
      }
    },
    [animateTo, ascHighlighted],
  );

  const handleSliderChange = useCallback(
    (value: number) => {
      cancelAnimation();
      const nextMorph = clamp(value / 100, 0, 1);
      morphRef.current = nextMorph;
      setMorph(nextMorph);
      if (nextMorph >= 0.7) {
        setAscHighlighted(false);
      }
    },
    [cancelAnimation],
  );

  const frame = useMemo(
    () =>
      skyModel
        ? projectBirthSkyFrame(skyModel, {
            morph,
            cameraAzimuthDeg: camera.azimuthDeg,
            cameraPitchDeg: camera.pitchDeg,
          })
        : null,
    [skyModel, morph, camera],
  );

  const wheelLinked = useMemo(
    () => connectedIds(wheelFocusId, wheelModel.visibleAspects),
    [wheelFocusId, wheelModel.visibleAspects],
  );

  const previewLinked = useMemo(
    () => connectedIds(trackedPlanetId, wheelModel.visibleAspects),
    [trackedPlanetId, wheelModel.visibleAspects],
  );

  const wheelFocus = useMemo<WheelFocus | null>(() => {
    if (!settled || wheelFocusId === null) return null;
    const point = wheelModel.placed.find((p) => p.id === wheelFocusId);
    if (point) {
      const target: TooltipTarget = {
        id: point.id,
        lon: point.lon,
        house: point.house,
        retrograde: point.retrograde,
      };
      const anchor = polarToCartesian(
        cx,
        cy,
        planetRadius,
        eclipticToSvgAngle(point.displayLon, wheelModel.rotation),
      );
      return { target, anchor };
    }
    const angle = wheelModel.angles
      ? angleEntries(wheelModel.angles).find((a) => a.id === wheelFocusId)
      : undefined;
    if (angle) {
      const target: TooltipTarget = {
        id: angle.id,
        lon: angle.lon,
        house: null,
        retrograde: false,
      };
      const anchor = polarToCartesian(
        cx,
        cy,
        houseInner + 100,
        eclipticToSvgAngle(angle.lon, wheelModel.rotation),
      );
      return { target, anchor };
    }
    return null;
  }, [settled, wheelFocusId, wheelModel, cx, cy, planetRadius, houseInner]);

  if (!skyModel || !frame) {
    return null;
  }

  const ascAngleEntry = skyModel.skyAngles.find((a) => a.id === "ASC") ?? skyModel.skyAngles[0];
  const trackedPoint = trackedPlanetId
    ? skyModel.skyPoints.find((p) => p.id === trackedPlanetId) ?? null
    : null;
  const aboveCount = skyModel.skyPoints.filter((p) => !p.belowHorizon).length;
  const belowCount = skyModel.skyPoints.length - aboveCount;
  const morphPercent = Math.round(morph * 100);

  // Derived sky-layer geometry (only needed when !settled).
  const { nadirDir, tangentDir } = computeHemisphereDirections(frame);
  const belowHemispherePath = !settled
    ? buildBelowHorizonHemispherePath(frame, nadirDir, tangentDir)
    : "";
  const horizonSplit = !settled ? splitRingByDepth(frame.horizonRing) : { front: "", back: "" };
  const horizonDiskPath = !settled ? closedRingPath(frame.horizonRing) : "";

  // Meridian split: indices 0..half are above horizon (N -> Zenith -> S), half..n -> 0 are below horizon.
  const meridianHalf = Math.floor(frame.meridianArc.length / 2);
  const meridianAbovePath = !settled
    ? polylinePath(frame.meridianArc.slice(0, meridianHalf + 1))
    : "";
  const meridianBelowPath =
    !settled && frame.meridianArc.length > 0
      ? polylinePath([...frame.meridianArc.slice(meridianHalf), frame.meridianArc[0]])
      : "";

  // Horizon diameter smoothly extending from sphere rim (r = 330) to wheel signInner (r = 374) as morph -> 1.
  const axisExtendT = smoothstep(clamp((morph - 0.5) / 0.5, 0, 1));
  const horizonAxisX1 = lerp(frame.horizonAxisStart.x, frame.horizonAxisWheelStart.x, axisExtendT);
  const horizonAxisY1 = lerp(frame.horizonAxisStart.y, frame.horizonAxisWheelStart.y, axisExtendT);
  const horizonAxisX2 = lerp(frame.horizonAxisEnd.x, frame.horizonAxisWheelEnd.x, axisExtendT);
  const horizonAxisY2 = lerp(frame.horizonAxisEnd.y, frame.horizonAxisWheelEnd.y, axisExtendT);

  // Rising ecliptic directional arrow centered on ASC crossing.
  const ascPt = frame.ascCrossing.point;
  const tanDx = frame.ascCrossing.tangentEnd.x - frame.ascCrossing.tangentStart.x;
  const tanDy = frame.ascCrossing.tangentEnd.y - frame.ascCrossing.tangentStart.y;
  const tanLen = Math.hypot(tanDx, tanDy);
  const ascArrowStart: Point2D =
    tanLen > 1e-3
      ? { x: ascPt.x - (tanDx / tanLen) * 38, y: ascPt.y - (tanDy / tanLen) * 38 }
      : frame.ascCrossing.tangentStart;
  const ascArrowEnd: Point2D =
    tanLen > 1e-3
      ? { x: ascPt.x + (tanDx / tanLen) * 38, y: ascPt.y + (tanDy / tanLen) * 38 }
      : frame.ascCrossing.tangentEnd;
  const ascArrowHead = buildArrowheadPolygon(ascArrowStart, ascArrowEnd, 12, 5.5);

  // Depth-sorted planets (back-to-front), with the tracked planet always rendered last on top.
  const sortedPoints = !settled
    ? [...frame.points].sort((a, b) => {
        if (a.point.id === trackedPlanetId) return 1;
        if (b.point.id === trackedPlanetId) return -1;
        return a.depth - b.depth;
      })
    : [];

  const trackedTrailPath =
    !settled && trackedPoint && morph > 0.02
      ? buildTrackedPlanetTrailPath(
          skyModel,
          trackedPoint,
          camera,
          morph,
          frame.cx,
          frame.cy,
          frame.radius,
        )
      : "";

  const skyFadeOut = 1 - frame.wheelOpacity * 0.85;
  const showWheelPreview = !settled && frame.wheelOpacity > 0.01;
  const showAscCallout = ascHighlighted && morph < 0.7;

  // Position the SVG ASC callout pill inside safe viewBox bounds.
  const ascCalloutText = `ASC ${formatDegreeMinute(skyModel.angles.asc)} ${signGlyph(ascAngleEntry.sign)} · 0°00′`;
  const ascCalloutWidth = Math.max(228, Math.ceil(ascCalloutText.length * 8.6 + 28));
  const ascCalloutX = clamp(ascPt.x, ascCalloutWidth / 2 + 16, 1000 - ascCalloutWidth / 2 - 16);
  const ascCalloutY = ascPt.y > 220 ? ascPt.y - 54 : ascPt.y + 62;

  // Hemisphere zone label anchors (opposite along projected Zenith/Nadir axis inside sphere).
  const aboveZoneText = t("birthSky.aboveHorizon").toUpperCase();
  const belowZoneText = t("birthSky.belowHorizon").toUpperCase();
  const aboveZoneWidth = Math.max(136, Math.ceil(aboveZoneText.length * 8.4 + 28));
  const belowZoneWidth = Math.max(136, Math.ceil(belowZoneText.length * 8.4 + 28));
  const aboveLabelPos: Point2D = {
    x: clamp(
      frame.cx - nadirDir.x * (frame.radius * 0.76),
      aboveZoneWidth / 2 + 24,
      1000 - aboveZoneWidth / 2 - 24,
    ),
    y: clamp(frame.cy - nadirDir.y * (frame.radius * 0.76), 44, 956),
  };
  const belowLabelPos: Point2D = {
    x: clamp(
      frame.cx + nadirDir.x * (frame.radius * 0.76),
      belowZoneWidth / 2 + 24,
      1000 - belowZoneWidth / 2 - 24,
    ),
    y: clamp(frame.cy + nadirDir.y * (frame.radius * 0.76), 44, 956),
  };

  const liveAnnouncement = settled
    ? t("birthSky.phaseWheel")
    : ascHighlighted
      ? t("birthSky.ascCrossingBadge")
      : t("birthSky.phaseSky");

  const handlePointKeyDown = (event: ReactKeyboardEvent<SVGGElement>, id: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      handleToggleTrackedPlanet(id);
    }
  };

  return (
    <div className="w-full">
      {/* Screen reader status region */}
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      {/* Main 1000x1000 stage */}
      <div className="relative mx-auto w-full max-w-[600px]">
        {settled ? (
          <WheelStage
            model={wheelModel}
            showSymbols={showSymbols}
            ariaLabel={t("natalWheel.ariaLabel")}
            revealed={true}
            focusId={wheelFocusId}
            linked={wheelLinked}
            onHover={handleWheelHover}
            onSelect={handleWheelSelect}
            focus={wheelFocus}
            aspects={wheelModel.visibleAspects}
            svgRef={wheelSvgRef}
            onShowInSky={handleFocusEasternHorizon}
            onTooltipPointerEnter={handleTooltipPointerEnter}
            onTooltipPointerLeave={handleTooltipPointerLeave}
          />
        ) : (
          <div
            data-birth-sky-drag-surface="true"
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={(e) => finishStageDrag(e, false)}
            onPointerCancel={(e) => finishStageDrag(e, true)}
            className={cn(
              "relative w-full select-none",
              isDragging ? "cursor-grabbing" : "cursor-grab",
            )}
            style={{
              touchAction: "none",
              WebkitUserSelect: "none",
              userSelect: "none",
            }}
          >
            {/* Cross-fading natal wheel preview underneath during late morph */}
            {showWheelPreview && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{ opacity: frame.wheelOpacity }}
              >
                <WheelStage
                  model={wheelModel}
                  showSymbols={showSymbols}
                  ariaLabel={t("natalWheel.ariaLabel")}
                  revealed={true}
                  focusId={trackedPlanetId}
                  linked={previewLinked}
                  onHover={NOOP_HOVER}
                  onSelect={NOOP_SELECT}
                  focus={null}
                  aspects={wheelModel.visibleAspects}
                  svgRef={previewSvgRef}
                />
              </div>
            )}

            {/* 3D Birth Sky & continuous morph SVG */}
            <svg
              viewBox="0 0 1000 1000"
              role="img"
              aria-label={t("birthSky.ariaLabel")}
              data-birth-sky-svg="true"
              data-morph={morph.toFixed(3)}
              data-asc-highlighted={ascHighlighted ? "true" : "false"}
              className="relative z-10 h-auto w-full"
            >
              <defs>
                <radialGradient id="sky-bg" cx="50%" cy="46%" r="54%">
                  <stop offset="0%" stopColor="#162449" />
                  <stop offset="62%" stopColor="#0d142c" />
                  <stop offset="100%" stopColor="#070b1a" />
                </radialGradient>
                <radialGradient id="sky-above-grad" cx="50%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="rgba(91, 141, 239, 0.24)" />
                  <stop offset="65%" stopColor="rgba(30, 50, 102, 0.12)" />
                  <stop offset="100%" stopColor="rgba(10, 15, 36, 0.04)" />
                </radialGradient>
                <linearGradient id="sky-below-grad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="rgba(8, 10, 24, 0.68)" />
                  <stop offset="100%" stopColor="rgba(4, 6, 15, 0.86)" />
                </linearGradient>
                <pattern
                  id="sky-below-hatch"
                  width="12"
                  height="12"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(35)"
                >
                  <line
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="12"
                    stroke="rgba(148, 163, 184, 0.13)"
                    strokeWidth="1.2"
                  />
                </pattern>
                <clipPath id="sky-clip-sphere">
                  <circle cx={frame.cx} cy={frame.cy} r={safeNum(frame.radius, 330)} />
                </clipPath>
                <filter id="sky-gold-glow" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="3.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Outer cosmic backdrop disc matching PAGE_WHEEL_LOOK */}
              <circle
                cx={frame.cx}
                cy={frame.cy}
                r={500}
                fill="url(#sky-bg)"
                opacity={1 - frame.wheelOpacity}
              />

              {/* Celestial sphere disc & both hemispheres */}
              <g data-layer="sky-hemispheres" opacity={frame.skyGuideOpacity}>
                {/* Upper sky dome glow */}
                <circle
                  cx={frame.cx}
                  cy={frame.cy}
                  r={safeNum(frame.radius, 330)}
                  fill="url(#sky-above-grad)"
                />

                {/* Shaded & hatched below-horizon hemisphere clipped to the celestial sphere */}
                <g clipPath="url(#sky-clip-sphere)">
                  {belowHemispherePath && (
                    <>
                      <path
                        data-hemisphere-fill="below"
                        d={belowHemispherePath}
                        fill="url(#sky-below-grad)"
                      />
                      <path d={belowHemispherePath} fill="url(#sky-below-hatch)" />
                    </>
                  )}
                </g>

                {/* Celestial sphere silhouette rim */}
                <circle
                  cx={frame.cx}
                  cy={frame.cy}
                  r={safeNum(frame.radius, 330)}
                  fill="none"
                  stroke="rgba(143, 182, 255, 0.32)"
                  strokeWidth={1.6}
                />

                {/* Unmistakable above-horizon and below-horizon hemisphere tags */}
                <g data-hemisphere-zone="above">
                  <rect
                    x={safeNum(aboveLabelPos.x - aboveZoneWidth / 2)}
                    y={safeNum(aboveLabelPos.y - 12)}
                    width={aboveZoneWidth}
                    height={24}
                    rx={12}
                    fill="rgba(15, 29, 64, 0.72)"
                    stroke="rgba(147, 197, 253, 0.35)"
                    strokeWidth={1}
                  />
                  <text
                    x={safeNum(aboveLabelPos.x)}
                    y={safeNum(aboveLabelPos.y)}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={12}
                    fontWeight={600}
                    letterSpacing="0.06em"
                    fill="#bfdbfe"
                  >
                    {aboveZoneText}
                  </text>
                </g>
                <g data-hemisphere-zone="below">
                  <rect
                    x={safeNum(belowLabelPos.x - belowZoneWidth / 2)}
                    y={safeNum(belowLabelPos.y - 12)}
                    width={belowZoneWidth}
                    height={24}
                    rx={12}
                    fill="rgba(10, 13, 28, 0.84)"
                    stroke="rgba(165, 180, 252, 0.4)"
                    strokeDasharray="4 3"
                    strokeWidth={1}
                  />
                  <text
                    x={safeNum(belowLabelPos.x)}
                    y={safeNum(belowLabelPos.y)}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={12}
                    fontWeight={600}
                    letterSpacing="0.06em"
                    fill="#c7d2fe"
                  >
                    {belowZoneText}
                  </text>
                </g>
              </g>

              {/* Altitude rings, local meridian, and cardinal compass markers */}
              <g data-layer="sky-guides" opacity={frame.skyGuideOpacity}>
                {frame.altitudeRings.map((ring) => {
                  const split = splitRingByDepth(ring.points);
                  const strokeColor = ring.belowHorizon
                    ? "rgba(148, 163, 184, 0.24)"
                    : "rgba(147, 197, 253, 0.24)";
                  const backColor = ring.belowHorizon
                    ? "rgba(148, 163, 184, 0.12)"
                    : "rgba(147, 197, 253, 0.11)";
                  return (
                    <g key={ring.altitudeDeg} data-altitude-ring={ring.altitudeDeg}>
                      {split.back && (
                        <path
                          d={split.back}
                          fill="none"
                          stroke={backColor}
                          strokeWidth={1}
                          strokeDasharray={ring.belowHorizon ? "4 5" : "2 4"}
                        />
                      )}
                      {split.front && (
                        <path
                          d={split.front}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={1.1}
                          strokeDasharray={ring.belowHorizon ? "5 4" : undefined}
                        />
                      )}
                    </g>
                  );
                })}

                {/* Local meridian arc (solid above horizon, dashed below horizon) */}
                {meridianAbovePath && (
                  <path
                    data-meridian="above"
                    d={meridianAbovePath}
                    fill="none"
                    stroke="rgba(191, 219, 254, 0.34)"
                    strokeWidth={1.3}
                  />
                )}
                {meridianBelowPath && (
                  <path
                    data-meridian="below"
                    d={meridianBelowPath}
                    fill="none"
                    stroke="rgba(148, 163, 184, 0.28)"
                    strokeWidth={1.2}
                    strokeDasharray="5 4"
                  />
                )}

                {/* Cardinal compass points (N, E, S, W, Zenith, Nadir) */}
                {frame.cardinals.map((cardinal) => {
                  const dx = cardinal.x - frame.cx;
                  const dy = cardinal.y - frame.cy;
                  const dist = Math.hypot(dx, dy);
                  const offset = cardinal.id === "Z" || cardinal.id === "Nadir" ? 26 : 24;
                  const lx =
                    dist > 1e-3 ? cardinal.x + (dx / dist) * offset : cardinal.x;
                  const ly =
                    dist > 1e-3 ? cardinal.y + (dy / dist) * offset : cardinal.y - offset;
                  const isEast = cardinal.id === "E";
                  return (
                    <g
                      key={cardinal.id}
                      data-cardinal={cardinal.id}
                      opacity={cardinal.depth < -0.25 ? 0.55 : 0.95}
                    >
                      <circle
                        cx={safeNum(cardinal.x)}
                        cy={safeNum(cardinal.y)}
                        r={isEast ? 3.5 : 2.5}
                        fill={isEast ? ANGLE_COLOR : "rgba(191, 219, 254, 0.75)"}
                      />
                      <text
                        x={clamp(safeNum(lx), 26, 974)}
                        y={clamp(safeNum(ly), 22, 978)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={cardinal.id === "Z" || cardinal.id === "Nadir" ? 13 : 15}
                        fontWeight={700}
                        fill={isEast ? ANGLE_COLOR : "rgba(219, 234, 254, 0.82)"}
                      >
                        {t(`birthSky.cardinals.${cardinal.id}`)}
                      </text>
                    </g>
                  );
                })}
              </g>

              {/* Local Horizon Great Circle -> ASC-DSC Axis */}
              <g data-layer="sky-horizon">
                {horizonDiskPath && frame.skyGuideOpacity > 0.01 && (
                  <path
                    d={horizonDiskPath}
                    fill="rgba(232, 201, 105, 0.07)"
                    opacity={frame.skyGuideOpacity}
                  />
                )}
                {horizonSplit.back && frame.skyGuideOpacity > 0.01 && (
                  <path
                    data-sky-horizon="back"
                    d={horizonSplit.back}
                    fill="none"
                    stroke="rgba(232, 201, 105, 0.45)"
                    strokeWidth={1.8}
                    strokeDasharray="6 5"
                    opacity={frame.skyGuideOpacity}
                  />
                )}
                {horizonSplit.front && (
                  <path
                    data-sky-horizon="true"
                    d={horizonSplit.front}
                    fill="none"
                    stroke="rgba(232, 201, 105, 0.92)"
                    strokeWidth={2.6}
                    opacity={Math.max(frame.skyGuideOpacity, 0.15) * (1 - frame.wheelOpacity * 0.7)}
                  />
                )}
                {/* Emphasized golden ASC-DSC diameter matching AngleAxes at morph = 1 */}
                <line
                  data-sky-horizon-axis="true"
                  x1={safeNum(horizonAxisX1)}
                  y1={safeNum(horizonAxisY1)}
                  x2={safeNum(horizonAxisX2)}
                  y2={safeNum(horizonAxisY2)}
                  stroke={ANGLE_COLOR}
                  strokeWidth={lerp(2.4, 3.2, axisExtendT)}
                  strokeLinecap="round"
                  opacity={1 - frame.wheelOpacity * 0.5}
                />
              </g>

              {/* Ecliptic Circle (above solid luminous, below dashed) & 12 Zodiac Sign Glyphs */}
              <g data-layer="sky-ecliptic">
                {frame.eclipticBelow.map((segment, idx) => {
                  const path = polylinePath(segment);
                  if (!path) return null;
                  return (
                    <path
                      key={`ecl-below-${idx}`}
                      data-ecliptic-half="below"
                      d={path}
                      fill="none"
                      stroke="rgba(165, 180, 252, 0.58)"
                      strokeWidth={2.2}
                      strokeDasharray="6 5"
                      opacity={1 - frame.wheelOpacity * 0.78}
                    />
                  );
                })}
                {frame.eclipticAbove.map((segment, idx) => {
                  const path = polylinePath(segment);
                  if (!path) return null;
                  return (
                    <path
                      key={`ecl-above-${idx}`}
                      data-ecliptic-half="above"
                      d={path}
                      fill="none"
                      stroke="rgba(143, 182, 255, 0.92)"
                      strokeWidth={2.8}
                      opacity={1 - frame.wheelOpacity * 0.78}
                    />
                  );
                })}

                {frame.zodiacMarkers.map((marker) => {
                  const color = ELEMENT_COLORS[SIGN_ELEMENTS[marker.sign]].text;
                  const baseOpacity = marker.belowHorizon && morph < 0.7 ? 0.52 : 0.92;
                  return (
                    <text
                      key={marker.sign}
                      data-zodiac-sign={marker.sign}
                      x={safeNum(marker.x)}
                      y={safeNum(marker.y)}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={lerp(21, 26, morph)}
                      fill={color}
                      opacity={baseOpacity * skyFadeOut}
                    >
                      {marker.glyph}
                    </text>
                  );
                })}
              </g>

              {/* Four Chart Angles (ASC, DSC, MC, IC) & Eastern Horizon ASC Crossing Highlight */}
              <g data-layer="sky-angles">
                {frame.angles.map((entry) => {
                  const dx = entry.x - frame.cx;
                  const dy = entry.y - frame.cy;
                  const dist = Math.hypot(dx, dy);
                  const ux = dist > 1e-3 ? dx / dist : 0;
                  const uy = dist > 1e-3 ? dy / dist : -1;
                  const lx = clamp(entry.x + ux * 22, 34, 966);
                  const ly = clamp(entry.y + uy * 22, 24, 976);
                  const isAsc = entry.angle.id === "ASC";
                  return (
                    <g
                      key={entry.angle.id}
                      data-sky-angle={entry.angle.id}
                      data-hemisphere={entry.angle.belowHorizon ? "below" : "above"}
                      opacity={(entry.angle.belowHorizon && morph < 0.7 ? 0.75 : 1) * skyFadeOut}
                    >
                      <polygon
                        points={`${fmt(entry.x)},${fmt(entry.y - 6.5)} ${fmt(entry.x + 6.5)},${fmt(entry.y)} ${fmt(entry.x)},${fmt(entry.y + 6.5)} ${fmt(entry.x - 6.5)},${fmt(entry.y)}`}
                        fill={ANGLE_COLOR}
                        stroke="#070b1a"
                        strokeWidth={1.6}
                      />
                      <text
                        x={safeNum(lx)}
                        y={safeNum(ly)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={isAsc ? 15 : 13.5}
                        fontWeight={700}
                        fill={ANGLE_COLOR}
                      >
                        {entry.angle.label}
                      </text>
                    </g>
                  );
                })}

                {/* Quiet eastern-horizon marker when ASC focus is not active */}
                {!showAscCallout && morph < 0.7 && (
                  <circle
                    cx={safeNum(ascPt.x)}
                    cy={safeNum(ascPt.y)}
                    r={14}
                    fill="none"
                    stroke="rgba(232, 201, 105, 0.48)"
                    strokeWidth={1.5}
                    opacity={frame.skyGuideOpacity}
                  />
                )}

                {/* Prominent Eastern Horizon ASC Crossing Highlight */}
                {showAscCallout && (
                  <g data-asc-crossing-highlight="true">
                    {/* Concentric golden reticle */}
                    <circle
                      cx={safeNum(ascPt.x)}
                      cy={safeNum(ascPt.y)}
                      r={34}
                      fill="rgba(232, 201, 105, 0.08)"
                      stroke={ANGLE_COLOR}
                      strokeWidth={1.6}
                      strokeDasharray="5 4"
                    />
                    <circle
                      cx={safeNum(ascPt.x)}
                      cy={safeNum(ascPt.y)}
                      r={21}
                      fill="none"
                      stroke={ANGLE_COLOR}
                      strokeWidth={2.3}
                      filter="url(#sky-gold-glow)"
                    />

                    {/* Rising ecliptic directional arrow crossing the eastern horizon */}
                    <line
                      x1={safeNum(ascArrowStart.x)}
                      y1={safeNum(ascArrowStart.y)}
                      x2={safeNum(ascArrowEnd.x)}
                      y2={safeNum(ascArrowEnd.y)}
                      stroke="#fff4cc"
                      strokeWidth={2.6}
                      strokeLinecap="round"
                    />
                    {ascArrowHead && <polygon points={ascArrowHead} fill="#fff4cc" />}

                    <circle
                      cx={safeNum(ascPt.x)}
                      cy={safeNum(ascPt.y)}
                      r={6}
                      fill="#fff4cc"
                      stroke={ANGLE_COLOR}
                      strokeWidth={2}
                    />

                    {/* High-contrast ASC crossing callout pill */}
                    <g>
                      <rect
                        x={safeNum(ascCalloutX - ascCalloutWidth / 2)}
                        y={safeNum(ascCalloutY - 16)}
                        width={ascCalloutWidth}
                        height={32}
                        rx={16}
                        fill="rgba(9, 13, 30, 0.92)"
                        stroke={ANGLE_COLOR}
                        strokeWidth={1.6}
                      />
                      <text
                        x={safeNum(ascCalloutX)}
                        y={safeNum(ascCalloutY)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={14}
                        fontWeight={700}
                        fill="#fff4cc"
                      >
                        {ascCalloutText}
                      </text>
                    </g>
                  </g>
                )}
              </g>

              {/* Plotted Planets & Points */}
              <g data-layer="sky-points">
                {/* Motion trail for the tracked planet during sky -> wheel morph */}
                {trackedTrailPath && trackedPlanetId && (
                  <path
                    data-tracked-trail={trackedPlanetId}
                    d={trackedTrailPath}
                    fill="none"
                    stroke={ANGLE_COLOR}
                    strokeWidth={2.2}
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                    opacity={0.9}
                    filter="url(#sky-gold-glow)"
                  />
                )}

                {sortedPoints.map((p) => {
                  const isTracked = trackedPlanetId === p.point.id;
                  const dimmed = trackedPlanetId !== null && !isTracked;
                  const below = p.point.belowHorizon;
                  const dropLineOpacity =
                    frame.skyGuideOpacity * (isTracked ? 0.95 : dimmed ? 0.2 : 0.55);
                  const markerOpacity = isTracked
                    ? 1
                    : (dimmed ? 0.35 : p.depth < -0.15 ? 0.78 : 1) * skyFadeOut;

                  const planetName = pointLabel(t, p.point.id);
                  const planetPosText = `${p.point.degree}°${String(p.point.minute).padStart(2, "0")}′`;
                  const trackedLabelText = `${p.point.glyph} ${planetName} ${planetPosText}`;
                  const trackedLabelX = clamp(p.x, 120, 880);
                  const trackedLabelY = p.y > 110 ? p.y - 42 : p.y + 44;
                  const labelPillWidth = Math.max(136, trackedLabelText.length * 8.4 + 26);

                  return (
                    <g key={p.point.id}>
                      {/* Altitude drop-line to local horizon */}
                      {dropLineOpacity > 0.01 && (
                        <g opacity={dropLineOpacity}>
                          <line
                            x1={safeNum(p.x)}
                            y1={safeNum(p.y)}
                            x2={safeNum(p.horizonFoot.x)}
                            y2={safeNum(p.horizonFoot.y)}
                            stroke={below ? "#a5b4fc" : "#93c5fd"}
                            strokeWidth={isTracked ? 1.8 : 1.1}
                            strokeDasharray={below ? "3 3" : undefined}
                          />
                          <circle
                            cx={safeNum(p.horizonFoot.x)}
                            cy={safeNum(p.horizonFoot.y)}
                            r={2.3}
                            fill={below ? "#a5b4fc" : "#93c5fd"}
                          />
                        </g>
                      )}

                      {/* Interactive planet marker */}
                      <g
                        data-sky-point={p.point.id}
                        data-hemisphere={below ? "below" : "above"}
                        data-tracked={isTracked ? "true" : undefined}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isTracked}
                        aria-label={`${planetName} ${formatDegreeMinute(p.point.lon)} ${signLabel(t, p.point.sign)}, ${below ? t("birthSky.belowHorizon") : t("birthSky.aboveHorizon")}`}
                        opacity={markerOpacity}
                        className="cursor-pointer outline-none"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleTrackedPlanet(p.point.id);
                        }}
                        onKeyDown={(e) => handlePointKeyDown(e, p.point.id)}
                      >
                        {/* Tracked golden-cyan double halo */}
                        {isTracked && (
                          <>
                            <circle
                              cx={safeNum(p.x)}
                              cy={safeNum(p.y)}
                              r={28}
                              fill="none"
                              stroke="rgba(143, 182, 255, 0.78)"
                              strokeWidth={1.8}
                            />
                            <circle
                              cx={safeNum(p.x)}
                              cy={safeNum(p.y)}
                              r={24}
                              fill="rgba(232, 201, 105, 0.16)"
                              stroke={ANGLE_COLOR}
                              strokeWidth={2.6}
                              filter="url(#sky-gold-glow)"
                            />
                          </>
                        )}

                        {/* Above-horizon vs below-horizon unmistakable visual distinction */}
                        {below ? (
                          <>
                            <circle
                              cx={safeNum(p.x)}
                              cy={safeNum(p.y)}
                              r={20}
                              fill="none"
                              stroke="#a5b4fc"
                              strokeWidth={1.6}
                              strokeDasharray="4 3"
                            />
                            <circle
                              cx={safeNum(p.x)}
                              cy={safeNum(p.y)}
                              r={17}
                              fill="rgba(13, 18, 36, 0.9)"
                              stroke="rgba(165, 180, 252, 0.42)"
                              strokeWidth={1.1}
                            />
                            <text
                              data-below-horizon-badge={p.point.id}
                              x={safeNum(p.x)}
                              y={safeNum(p.y + 27)}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fontSize={12}
                              fill="#a5b4fc"
                              aria-hidden="true"
                            >
                              ▾
                            </text>
                          </>
                        ) : (
                          <circle
                            cx={safeNum(p.x)}
                            cy={safeNum(p.y)}
                            r={17}
                            fill="rgba(16, 30, 68, 0.94)"
                            stroke={isTracked ? ANGLE_COLOR : "#93c5fd"}
                            strokeWidth={isTracked ? 2 : 1.6}
                          />
                        )}

                        {/* Planet glyph */}
                        <text
                          x={safeNum(p.x)}
                          y={safeNum(p.y)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontFamily="serif"
                          fontSize={p.point.glyph.length > 1 ? 14 : 20}
                          fill={isTracked ? "#fff4cc" : below ? "#c7d2fe" : "#ffffff"}
                        >
                          {p.point.glyph}
                        </text>

                        {/* Floating identity pill for tracked planet */}
                        {isTracked && (
                          <g pointerEvents="none">
                            <rect
                              x={safeNum(trackedLabelX - labelPillWidth / 2)}
                              y={safeNum(trackedLabelY - 14)}
                              width={labelPillWidth}
                              height={28}
                              rx={14}
                              fill="rgba(9, 13, 30, 0.94)"
                              stroke={ANGLE_COLOR}
                              strokeWidth={1.5}
                            />
                            <text
                              x={safeNum(trackedLabelX)}
                              y={safeNum(trackedLabelY)}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fontSize={13.5}
                              fontWeight={600}
                              fill="#fff4cc"
                            >
                              {trackedLabelText}
                            </text>
                          </g>
                        )}

                        {/* Generous invisible hit target */}
                        <circle
                          cx={safeNum(p.x)}
                          cy={safeNum(p.y)}
                          r={24}
                          fill="transparent"
                        />
                      </g>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
        )}
      </div>

      {/* Eastern Horizon ASC Crossing Info Card */}
      {ascHighlighted && !settled && (
        <div
          data-asc-crossing-card="true"
          className="mx-auto mt-3 max-w-[600px] rounded-xl border border-[#e8c969]/45 bg-[#e8c969]/10 px-3.5 py-2.5 text-left"
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#f4de95]">
            <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t("birthSky.ascCrossingBadge")}</span>
          </div>
          <p className="mt-1 text-sm font-medium text-white">
            {t("birthSky.ascCrossingDetail", {
              pos: formatDegreeMinute(skyModel.angles.asc),
              sign: signLabel(t, ascAngleEntry.sign),
              azimuth: Math.round(skyModel.ascHorizon.azimuthDeg),
              bearing: formatCompassBearing(skyModel.ascHorizon.azimuthDeg),
            })}
          </p>
          <p className="mt-0.5 text-xs text-white/70">{t("birthSky.ascCrossingHint")}</p>
        </div>
      )}

      {/* One-Gesture Morph Controls Bar */}
      <div
        data-birth-sky-controls="true"
        className="mx-auto mt-3.5 max-w-[600px] rounded-2xl border border-white/15 bg-white/[0.04] p-3.5 backdrop-blur-sm"
      >
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            data-birth-sky-toggle-morph="true"
            onClick={handleToggleMorph}
            className={cn(
              "inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold motion-safe:transition-colors",
              FOCUS_RING,
              settled
                ? "border-[#8fb6ff]/55 bg-[#5b8def]/20 text-[#eaf0ff] hover:border-[#8fb6ff] hover:bg-[#5b8def]/30"
                : "border-[#e8c969]/65 bg-[#e8c969]/18 text-[#fff4cc] hover:border-[#e8c969] hover:bg-[#e8c969]/28",
            )}
          >
            {settled ? (
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{settled ? t("birthSky.backToSky") : t("birthSky.turnIntoWheel")}</span>
          </button>

          <button
            type="button"
            data-birth-sky-focus-asc="true"
            aria-pressed={ascHighlighted && !settled}
            onClick={handleFocusEasternHorizon}
            className={cn(
              "inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium motion-safe:transition-colors",
              FOCUS_RING,
              ascHighlighted && !settled
                ? "border-[#e8c969] bg-[#e8c969]/20 text-[#fff4cc]"
                : "border-white/15 bg-white/[0.04] text-white/80 hover:border-white/35 hover:text-white",
            )}
          >
            <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t("birthSky.focusEasternHorizon")}</span>
          </button>

          {ascHighlighted && !settled && (
            <button
              type="button"
              data-birth-sky-overview="true"
              onClick={handleOverviewCamera}
              className={cn(
                "inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-white/80 motion-safe:transition-colors hover:border-white/35 hover:text-white",
                FOCUS_RING,
              )}
            >
              <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t("birthSky.overviewCamera")}</span>
            </button>
          )}
        </div>

        {/* Continuous native range slider for one-pointer & keyboard morphing */}
        <div className="mt-3 flex items-center gap-3">
          <span className="shrink-0 text-[11px] font-medium text-white/75">
            {t("birthSky.phaseSky")}
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={morphPercent}
            aria-label={t("birthSky.morphSliderLabel")}
            aria-valuetext={`${morphPercent}% (${settled ? t("birthSky.phaseWheel") : t("birthSky.phaseSky")})`}
            data-birth-sky-slider="true"
            onChange={(e) => handleSliderChange(Number(e.target.value))}
            className={cn(
              "h-8 w-full flex-1 cursor-pointer accent-[#e8c969]",
              FOCUS_RING,
            )}
          />
          <span className="shrink-0 text-[11px] font-medium text-white/75">
            {t("birthSky.phaseWheel")}
          </span>
        </div>

        {/* Gesture / wheel interaction hint */}
        <p className="mt-1.5 text-center text-[11px] text-white/60">
          {settled ? t("birthSky.wheelHint") : t("birthSky.gestureHint")}
        </p>
      </div>

      {/* Hemisphere Legend & Planet Count Summary */}
      <div
        data-birth-sky-legend="true"
        className="mx-auto mt-3 flex max-w-[600px] flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-white/75"
      >
        <span className="font-medium text-white/90">
          {t("birthSky.planetsSummary", { above: aboveCount, below: belowCount })}
        </span>
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-3 w-3 rounded-full border border-[#93c5fd] bg-[#101e44]"
            />
            <span>{t("birthSky.aboveHorizon")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-dashed border-[#a5b4fc] bg-[#0d1224] text-[9px] text-[#a5b4fc]"
            >
              ▾
            </span>
            <span>{t("birthSky.belowHorizon")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-4 rounded-full bg-[#e8c969]"
            />
            <span>{t("birthSky.horizonLegend")}</span>
          </span>
        </div>
      </div>

      {/* Tracked Planet Identity Bar & Quick Planet Chips */}
      <div
        data-birth-sky-planet-bar="true"
        className="mx-auto mt-3 max-w-[600px] rounded-2xl border border-white/12 bg-white/[0.03] p-3"
      >
        {trackedPoint ? (
          <div
            data-tracked-planet-card={trackedPoint.id}
            className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c969]/45 bg-[#e8c969]/10 px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                aria-hidden="true"
                className="font-serif text-lg leading-none text-[#fff4cc]"
              >
                {trackedPoint.glyph}
              </span>
              <span className="font-semibold text-white">
                {pointLabel(t, trackedPoint.id)}
              </span>
              <span className="text-white/80">
                {formatDegreeMinute(trackedPoint.lon)} {signLabel(t, trackedPoint.sign)}{" "}
                <span aria-hidden="true" style={{ color: ELEMENT_COLORS[SIGN_ELEMENTS[trackedPoint.sign]].text }}>
                  {signGlyph(trackedPoint.sign)}
                </span>
              </span>
              <span
                data-hemisphere={trackedPoint.belowHorizon ? "below" : "above"}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[11px]",
                  trackedPoint.belowHorizon
                    ? "border-dashed border-[#a5b4fc]/60 bg-[#0d1224]/70 text-[#c7d2fe]"
                    : "border-[#93c5fd]/50 bg-[#101e44]/70 text-[#bfdbfe]",
                )}
              >
                {Math.abs(trackedPoint.altitudeDeg) < 0.05
                  ? t("birthSky.onHorizon")
                  : trackedPoint.belowHorizon
                    ? t("birthSky.altitudeBelow", {
                        deg: Math.abs(trackedPoint.altitudeDeg).toFixed(1),
                      })
                    : t("birthSky.altitudeAbove", {
                        deg: Math.abs(trackedPoint.altitudeDeg).toFixed(1),
                      })}
              </span>
              {trackedPoint.house !== null && (
                <span className="rounded-full border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] text-white/80">
                  {t("birthSky.houseOnWheel", { house: trackedPoint.house })}
                </span>
              )}
            </div>
            <button
              type="button"
              data-clear-tracked-planet="true"
              aria-label={t("birthSky.clearSelection")}
              title={t("birthSky.clearSelection")}
              onClick={handleClearSelection}
              className={cn(
                "inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-black/30 text-white/75 motion-safe:transition-colors hover:border-white/40 hover:text-white",
                FOCUS_RING,
              )}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="mb-2 flex items-center gap-1.5 text-[11px] text-white/60">
            <Eye className="h-3.5 w-3.5 shrink-0 text-[#8fb6ff]" aria-hidden="true" />
            <span>{t("birthSky.selectedPlanetPrompt")}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {skyModel.skyPoints.map((pt) => {
            const isTracked = trackedPlanetId === pt.id;
            return (
              <button
                key={pt.id}
                type="button"
                data-planet-chip={pt.id}
                data-hemisphere={pt.belowHorizon ? "below" : "above"}
                aria-pressed={isTracked}
                onClick={() => handleToggleTrackedPlanet(pt.id)}
                className={cn(
                  "inline-flex min-h-[28px] items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium motion-safe:transition-colors",
                  FOCUS_RING,
                  isTracked
                    ? "border-[#e8c969] bg-[#e8c969]/20 text-[#fff4cc]"
                    : pt.belowHorizon
                      ? "border-dashed border-[#a5b4fc]/40 bg-[#0d1224]/60 text-[#c7d2fe]/85 hover:border-[#a5b4fc]/80 hover:text-white"
                      : "border-white/15 bg-white/[0.04] text-white/80 hover:border-[#93c5fd]/60 hover:text-white",
                )}
              >
                <span aria-hidden="true" className="font-serif text-sm leading-none">
                  {pt.glyph}
                </span>
                <span>{pointLabel(t, pt.id)}</span>
                {pt.belowHorizon && (
                  <span aria-hidden="true" className="text-[10px] text-[#a5b4fc]">
                    ▾
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
