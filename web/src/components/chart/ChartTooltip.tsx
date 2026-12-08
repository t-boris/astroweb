import { useEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Compass } from "lucide-react";
import { cn } from "@/lib/utils";
import { signLabel } from "@/lib/signs";
import {
  CHART_LAYOUT,
  ASPECT_GLYPHS,
  formatDegreeMinute,
  splitLongitude,
  formatSignedOrb,
  type Point2D,
  pointGlyph,
} from "@astroweb/chart-core";
import { pointLabel } from "./utils/labels";
import type { SharedAspect } from "@/types";

export interface TooltipTarget {
  /** A position id, or one of ASC, DSC, MC, IC. */
  id: string;
  lon: number;
  /** Null for the angles and when the birth time is unknown. */
  house: number | null;
  retrograde: boolean;
}

export interface ChartTooltipContentProps {
  target: TooltipTarget;
  aspects: SharedAspect[];
  /** When provided and target is ASC, renders the "Show in sky" button (DEC-002, REQ-001). */
  onShowInSky?: () => void;
}

export interface ChartTooltipProps {
  target: TooltipTarget;
  /** The aspects of the target that are drawn on the wheel (the filters apply). */
  aspects: SharedAspect[];
  /** Where the target is drawn, in SVG coordinates. */
  anchor: Point2D;
  svgRef: RefObject<SVGSVGElement | null>;
  /** When provided and target is ASC, renders the "Show in sky" button (DEC-002, REQ-001). */
  onShowInSky?: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

/** The longest aspect list the tooltip shows; the rest is summarised. */
const MAX_ASPECT_ROWS = 12;

/** What the tooltip says about a point or angle: position, house, retrograde and its drawn aspects. */
export function ChartTooltipContent({ target, aspects, onShowInSky }: ChartTooltipContentProps) {
  const { t } = useTranslation();
  const { sign } = splitLongitude(target.lon);
  const shown = [...aspects].sort((a, b) => a.orb - b.orb).slice(0, MAX_ASPECT_ROWS);
  const hidden = aspects.length - shown.length;

  return (
    <>
      {/* Name and glyph */}
      <div className="mb-1 font-semibold">
        {pointGlyph(target.id)} {pointLabel(t, target.id)}
        {target.retrograde && (
          <span className="ml-2 text-xs font-normal text-red-300">
            {t("natalChart.positions.retrograde")}
          </span>
        )}
      </div>

      {/* Degree, minute and sign */}
      <div className="text-white/70">
        {formatDegreeMinute(target.lon)} {signLabel(t, sign)}
      </div>

      {/* House */}
      {target.house !== null && (
        <div className="text-white/70">
          {t("tables.planets.house")} {target.house}
        </div>
      )}

      {/* Aspects of this point: orb, and applying or separating where the shared set says so */}
      {shown.length > 0 && (
        <div className="mt-2 space-y-0.5 border-t border-white/10 pt-2">
          {shown.map((asp) => {
            const other = asp.a === target.id ? asp.b : asp.a;
            const motion =
              asp.applying === null
                ? null
                : asp.applying
                  ? t("natalChart.aspects.applying").toLowerCase()
                  : t("natalChart.aspects.separating").toLowerCase();
            return (
              <div key={`${asp.a}-${asp.b}-${asp.type}`} className="text-white/60">
                {ASPECT_GLYPHS[asp.type] ?? ""} {t(`chart.aspects.${asp.type}`, asp.type)} {pointLabel(t, other)} (
                {formatSignedOrb(asp)}
                {motion ? `, ${motion}` : ""})
              </div>
            );
          })}
          {hidden > 0 && (
            <div className="text-white/40">{t("natalWheel.tooltip.more", { count: hidden })}</div>
          )}
        </div>
      )}

      {/* Direct ASC -> Birth sky launch action (DEC-002, REQ-001) */}
      {target.id === "ASC" && onShowInSky && (
        <div className="mt-2.5 border-t border-white/10 pt-2">
          <button
            type="button"
            data-show-in-sky="true"
            onClick={(event) => {
              event.stopPropagation();
              onShowInSky();
            }}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-300/35 bg-amber-400/15 px-2.5 py-1.5 text-xs font-medium text-amber-100 transition-colors hover:border-amber-200/60 hover:bg-amber-400/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]"
          >
            <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t("natalWheel.tooltip.showInSky")}</span>
          </button>
        </div>
      )}
    </>
  );
}

export default function ChartTooltip({
  target,
  aspects,
  anchor,
  svgRef,
  onShowInSky,
  onPointerEnter,
  onPointerLeave,
}: ChartTooltipProps) {
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    alignRight: boolean;
  } | null>(null);

  const interactive = target.id === "ASC" && Boolean(onShowInSky);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;

      // Convert SVG coordinates to screen coordinates
      const pt = svg.createSVGPoint();
      pt.x = anchor.x;
      pt.y = anchor.y;
      const screenPt = pt.matrixTransform(ctm);

      // Get SVG bounding rect for relative positioning
      const svgRect = svg.getBoundingClientRect();

      const rawLeft = screenPt.x - svgRect.left;
      const rawTop = screenPt.y - svgRect.top;
      const left = svgRect.width > 0 ? Math.min(Math.max(rawLeft, 0), svgRect.width) : rawLeft;
      const topMargin = Math.min(48, svgRect.height / 2);
      const top =
        svgRect.height > 0
          ? Math.min(Math.max(rawTop, topMargin), Math.max(topMargin, svgRect.height - topMargin))
          : rawTop;

      setPosition({
        left,
        top,
        // Right half of the chart: open the tooltip towards the left (left-side ASC opens to the right)
        alignRight: anchor.x > CHART_LAYOUT.cx,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [anchor, svgRef]);

  if (!position) return null;

  return (
    <div
      data-chart-tooltip="true"
      data-tooltip-target={target.id}
      onPointerEnter={interactive ? onPointerEnter : undefined}
      onPointerLeave={interactive ? onPointerLeave : undefined}
      className={cn(
        "absolute z-10 max-w-[240px] rounded-lg border border-white/10 bg-black/80 p-3 text-sm text-white backdrop-blur-sm",
        interactive ? "pointer-events-auto shadow-lg" : "pointer-events-none",
      )}
      style={{
        left: position.left,
        top: position.top,
        transform: position.alignRight
          ? "translate(-100%, -50%) translate(-12px, 0)"
          : "translate(12px, -50%)",
      }}
    >
      <ChartTooltipContent
        target={target}
        aspects={aspects}
        onShowInSky={interactive ? onShowInSky : undefined}
      />
    </div>
  );
}
