import { useMemo } from "react";
import {
  ASPECT_COLORS,
  CHART_LAYOUT,
  PLANET_TIMBRES,
  POINT_LABEL_RADII,
  describeSector,
  eclipticToSvgAngle,
  polarToCartesian,
  type PlacedPoint,
} from "@astroweb/chart-core";
import type { WheelMusicOverlayData } from "@/lib/chartAudioTypes";
import type { WheelModel } from "./wheelModel";

const DEFAULT_BEAM_COLOR = "#e8c969";
const SOLO_HALO_COLOR = "#e8c969";
const BEAM_TRAIL_DEG = 16;
const TRAIL_INNER_RADIUS = 8;
const ACTIVE_TICK_LENGTH = 12;
const MINOR_ASPECT_DASH = "6 4";

function isFiniteNumber(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

function isFinitePoint(point: { x: number; y: number }): boolean {
  return isFiniteNumber(point.x) && isFiniteNumber(point.y);
}

export interface WheelMusicOverlayProps {
  model: WheelModel;
  overlay: WheelMusicOverlayData;
}

/**
 * Pure SVG playback overlay rendered inside WheelSvg during single-chart or duet playback.
 * Draws the sweeping radial beam, active natal aspect chords, active planet halos, and solo halo.
 */
export default function WheelMusicOverlay({ model, overlay }: WheelMusicOverlayProps) {
  const { cx, cy, outerRadius, zodiacInner, aspectRadius } = CHART_LAYOUT;
  const rotation = isFiniteNumber(model.rotation) ? model.rotation : 0;
  const beamOffsetDeg = isFiniteNumber(overlay.beamOffsetDeg) ? overlay.beamOffsetDeg : 0;
  const beamAngle = 180 + beamOffsetDeg;
  const beamColor = overlay.beamColor ?? DEFAULT_BEAM_COLOR;

  const placedById = useMemo(
    () => new Map<string, PlacedPoint>(model.placed.map((point) => [point.id, point])),
    [model.placed],
  );

  const beamTip = polarToCartesian(cx, cy, outerRadius, beamAngle);
  const starlightDot = polarToCartesian(cx, cy, zodiacInner, beamAngle);
  const trailPath = describeSector(
    cx,
    cy,
    TRAIL_INNER_RADIUS,
    outerRadius,
    beamAngle - BEAM_TRAIL_DEG,
    beamAngle,
  );

  const activeChords = overlay.activeNatalAccents.flatMap((accent) => {
    const pointA = placedById.get(accent.aPlanet);
    const pointB = placedById.get(accent.bPlanet);
    if (!pointA || !pointB || !isFiniteNumber(pointA.lon) || !isFiniteNumber(pointB.lon)) {
      return [];
    }
    const from = polarToCartesian(cx, cy, aspectRadius, eclipticToSvgAngle(pointA.lon, rotation));
    const to = polarToCartesian(cx, cy, aspectRadius, eclipticToSvgAngle(pointB.lon, rotation));
    if (!isFinitePoint(from) || !isFinitePoint(to)) return [];
    return [
      {
        accent,
        from,
        to,
        color: ASPECT_COLORS[accent.aspectType] ?? "#ffffff",
      },
    ];
  });

  const activePlanets = Array.from(overlay.activePlanetIds).flatMap((planetId) => {
    const point = placedById.get(planetId);
    if (!point || !isFiniteNumber(point.lon) || !isFiniteNumber(point.displayLon)) {
      return [];
    }
    const glyphAngle = eclipticToSvgAngle(point.displayLon, rotation);
    const exactAngle = eclipticToSvgAngle(point.lon, rotation);
    const glyphPos = polarToCartesian(cx, cy, POINT_LABEL_RADII.glyph, glyphAngle);
    const tickOuter = polarToCartesian(cx, cy, zodiacInner, exactAngle);
    const tickInner = polarToCartesian(cx, cy, zodiacInner - ACTIVE_TICK_LENGTH, exactAngle);
    if (!isFinitePoint(glyphPos) || !isFinitePoint(tickOuter) || !isFinitePoint(tickInner)) {
      return [];
    }
    return [
      {
        planetId,
        color: PLANET_TIMBRES[planetId]?.color ?? beamColor,
        glyphPos,
        tickOuter,
        tickInner,
      },
    ];
  });

  const soloRing = (() => {
    const soloId = overlay.soloPlanetId ?? null;
    if (!soloId) return null;
    const point = placedById.get(soloId);
    if (!point || !isFiniteNumber(point.displayLon)) return null;
    const pos = polarToCartesian(
      cx,
      cy,
      POINT_LABEL_RADII.glyph,
      eclipticToSvgAngle(point.displayLon, rotation),
    );
    if (!isFinitePoint(pos)) return null;
    return { soloId, pos };
  })();

  const beamValid = isFinitePoint(beamTip) && isFinitePoint(starlightDot);

  return (
    <g
      className="wheel-music-overlay"
      data-layer="music-overlay"
      pointerEvents="none"
      aria-hidden="true"
    >
      {/* Active natal aspect chords flashing in sync with harmonic accents */}
      {activeChords.map(({ accent, from, to, color }) => (
        <g key={accent.key}>
          <line
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke={color}
            strokeWidth={6}
            strokeOpacity={0.32}
            strokeLinecap="round"
            filter="url(#glow)"
          />
          <line
            data-music-active-aspect={accent.aspectType}
            data-music-aspect-a={accent.aPlanet}
            data-music-aspect-b={accent.bPlanet}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke={color}
            strokeWidth={2.8}
            strokeOpacity={0.96}
            strokeDasharray={accent.major ? undefined : MINOR_ASPECT_DASH}
            strokeLinecap="round"
            filter="url(#line-glow)"
          />
        </g>
      ))}

      {/* Subtle dashed gold halo tracking the soloed planet */}
      {soloRing && (
        <circle
          data-music-solo-ring={soloRing.soloId}
          cx={soloRing.pos.x}
          cy={soloRing.pos.y}
          r={27}
          fill="none"
          stroke={SOLO_HALO_COLOR}
          strokeWidth={2}
          strokeDasharray="5 4"
          strokeOpacity={0.9}
          filter="url(#glow)"
        />
      )}

      {/* Active planet halos and exact-longitude highlights */}
      {activePlanets.map(({ planetId, color, glyphPos, tickOuter, tickInner }) => (
        <g key={`active-planet-${planetId}`} data-music-active-planet={planetId}>
          <circle
            cx={glyphPos.x}
            cy={glyphPos.y}
            r={25}
            fill={color}
            fillOpacity={0.18}
            filter="url(#glow)"
          />
          <circle
            cx={glyphPos.x}
            cy={glyphPos.y}
            r={21}
            fill="none"
            stroke={color}
            strokeWidth={2.5}
            strokeOpacity={0.95}
            filter="url(#glow-bright)"
            className="motion-safe:animate-pulse"
          />
          <line
            x1={tickOuter.x}
            y1={tickOuter.y}
            x2={tickInner.x}
            y2={tickInner.y}
            stroke={color}
            strokeWidth={3.2}
            strokeLinecap="round"
            filter="url(#glow)"
          />
          <circle cx={tickOuter.x} cy={tickOuter.y} r={3.2} fill={color} />
        </g>
      ))}

      {/* Sweeping radial beam + soft trailing wake + starlight scale dot */}
      {beamValid && (
        <g>
          {!trailPath.includes("NaN") && (
            <path
              data-music-beam-trail=""
              d={trailPath}
              fill={beamColor}
              fillOpacity={0.16}
            />
          )}
          <line
            x1={cx}
            y1={cy}
            x2={beamTip.x}
            y2={beamTip.y}
            stroke={beamColor}
            strokeWidth={5}
            strokeOpacity={0.22}
            strokeLinecap="round"
            filter="url(#glow)"
          />
          <line
            data-music-beam=""
            data-beam-offset={beamOffsetDeg.toFixed(2)}
            x1={cx}
            y1={cy}
            x2={beamTip.x}
            y2={beamTip.y}
            stroke={beamColor}
            strokeWidth={2.2}
            strokeOpacity={0.95}
            strokeLinecap="round"
            filter="url(#glow-bright)"
          />
          <circle cx={cx} cy={cy} r={3.5} fill={beamColor} fillOpacity={0.85} />
          <circle
            cx={starlightDot.x}
            cy={starlightDot.y}
            r={9}
            fill={beamColor}
            fillOpacity={0.28}
            filter="url(#glow)"
          />
          <circle
            data-music-beam-dot=""
            cx={starlightDot.x}
            cy={starlightDot.y}
            r={4.2}
            fill="#ffffff"
            stroke={beamColor}
            strokeWidth={1.6}
            filter="url(#glow-bright)"
          />
        </g>
      )}
    </g>
  );
}
