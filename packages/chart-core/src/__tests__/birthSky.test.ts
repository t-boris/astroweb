import { describe, expect, it } from "vitest";
import { loadFixtures, type FixtureName } from "./chartFixtures";
import { CHART_LAYOUT, POINT_LABEL_RADII, ZODIAC_SIGNS } from "../constants";
import { eclipticToSvgAngle, normalizeDegrees, polarToCartesian, signedAngleDelta } from "../chartMath";
import { wheelRotation } from "../positions";
import {
  BIRTH_SKY_RADIUS,
  EASTERN_HORIZON_PITCH_DEG,
  OVERVIEW_CAMERA,
  basisToQuaternion,
  buildBirthSkyModel,
  deriveRamcDeg,
  eclipticToHorizontal,
  formatCompassBearing,
  interpolateCameraAngles,
  interpolateCameraBasis,
  isBirthSkyAvailable,
  makeSkyCamera,
  meanObliquityDeg,
  projectBirthSkyFrame,
  quaternionToBasis,
  slerpQuaternion,
  utcToJulianDay,
  type CameraBasis,
  type Vec3,
} from "../birthSky";

const { charts } = loadFixtures();
const { cx, cy, outerRadius, signInner } = CHART_LAYOUT;
const SKY_FIXTURES: FixtureName[] = ["A", "B", "C", "D"];

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function norm(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function expectRightHandedOrthonormal(basis: CameraBasis, precision = 10): void {
  expect(norm(basis.right)).toBeCloseTo(1, precision);
  expect(norm(basis.up)).toBeCloseTo(1, precision);
  expect(norm(basis.front)).toBeCloseTo(1, precision);
  expect(dot(basis.right, basis.up)).toBeCloseTo(0, precision);
  expect(dot(basis.right, basis.front)).toBeCloseTo(0, precision);
  expect(dot(basis.up, basis.front)).toBeCloseTo(0, precision);

  const rCrossU = cross(basis.right, basis.up);
  expect(rCrossU.x).toBeCloseTo(basis.front.x, precision);
  expect(rCrossU.y).toBeCloseTo(basis.front.y, precision);
  expect(rCrossU.z).toBeCloseTo(basis.front.z, precision);
  expect(dot(rCrossU, basis.front)).toBeCloseTo(1, precision);
}

function pointToLineDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * (p.x - a.x) - dx * (p.y - a.y)) / len;
}

describe("isBirthSkyAvailable", () => {
  it("returns true for fixtures A, B, C, D and fallback", () => {
    for (const name of ["A", "B", "C", "D", "fallback"] as const) {
      expect(isBirthSkyAvailable(charts[name])).toBe(true);
    }
  });

  it("returns false for unknownTime, null, undefined, or charts with invalid context/angles", () => {
    expect(isBirthSkyAvailable(charts.unknownTime)).toBe(false);
    expect(isBirthSkyAvailable(null)).toBe(false);
    expect(isBirthSkyAvailable(undefined)).toBe(false);

    // Missing context
    const { context: _omitCtx, ...withoutContext } = charts.A;
    expect(isBirthSkyAvailable(withoutContext)).toBe(false);

    // Missing angles
    expect(isBirthSkyAvailable({ ...charts.A, angles: null })).toBe(false);

    // Out-of-range coordinates or NaN
    expect(
      isBirthSkyAvailable({
        ...charts.A,
        context: { ...charts.A.context!, lat: 95 },
      }),
    ).toBe(false);
    expect(
      isBirthSkyAvailable({
        ...charts.A,
        context: { ...charts.A.context!, lng: -181 },
      }),
    ).toBe(false);
    expect(
      isBirthSkyAvailable({
        ...charts.A,
        context: { ...charts.A.context!, lat: Number.NaN },
      }),
    ).toBe(false);

    // Unparseable UTC timestamp
    expect(
      isBirthSkyAvailable({
        ...charts.A,
        context: { ...charts.A.context!, utc: "not-a-date" },
      }),
    ).toBe(false);
  });

  it("buildBirthSkyModel returns null when unavailable", () => {
    expect(buildBirthSkyModel(charts.unknownTime)).toBeNull();
  });
});

describe("3D camera basis & quaternion SLERP", () => {
  it("makeSkyCamera produces a right-handed orthonormal basis across all azimuths and pitches", () => {
    for (const az of [0, 45, 90, 135, 180, 225, 270, 315, -30, 420]) {
      for (const pitch of [-45, 0, 10, 18, 45, 89]) {
        expectRightHandedOrthonormal(makeSkyCamera(az, pitch));
      }
    }

    // At az = 0, pitch = 0: North is front, Zenith is up, East is LEFT (right = -East = West)
    const north = makeSkyCamera(0, 0);
    expect(north.front.x).toBeCloseTo(0, 12);
    expect(north.front.y).toBeCloseTo(1, 12);
    expect(north.front.z).toBeCloseTo(0, 12);
    expect(north.up.x).toBeCloseTo(0, 12);
    expect(north.up.y).toBeCloseTo(0, 12);
    expect(north.up.z).toBeCloseTo(1, 12);
    expect(north.right.x).toBeCloseTo(-1, 12);
    expect(north.right.y).toBeCloseTo(0, 12);
    expect(north.right.z).toBeCloseTo(0, 12);
  });

  it("basisToQuaternion and quaternionToBasis round-trip across all four Shepperd branches", () => {
    const testBases: CameraBasis[] = [
      // trace > 0 (identity)
      { right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, front: { x: 0, y: 0, z: 1 } },
      // 180 deg around X (m00 largest)
      { right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: -1, z: 0 }, front: { x: 0, y: 0, z: -1 } },
      // 180 deg around Y (m11 largest)
      { right: { x: -1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, front: { x: 0, y: 0, z: -1 } },
      // 180 deg around Z (m22 largest)
      { right: { x: -1, y: 0, z: 0 }, up: { x: 0, y: -1, z: 0 }, front: { x: 0, y: 0, z: 1 } },
      makeSkyCamera(0, 18),
      makeSkyCamera(105, 10),
      makeSkyCamera(240, -25),
    ];

    for (const basis of testBases) {
      expectRightHandedOrthonormal(basis);
      const q = basisToQuaternion(basis);
      expect(Math.hypot(q.w, q.x, q.y, q.z)).toBeCloseTo(1, 12);
      const rebuilt = quaternionToBasis(q);
      expectRightHandedOrthonormal(rebuilt);
      expect(rebuilt.right.x).toBeCloseTo(basis.right.x, 10);
      expect(rebuilt.right.y).toBeCloseTo(basis.right.y, 10);
      expect(rebuilt.right.z).toBeCloseTo(basis.right.z, 10);
      expect(rebuilt.up.x).toBeCloseTo(basis.up.x, 10);
      expect(rebuilt.up.y).toBeCloseTo(basis.up.y, 10);
      expect(rebuilt.up.z).toBeCloseTo(basis.up.z, 10);
      expect(rebuilt.front.x).toBeCloseTo(basis.front.x, 10);
      expect(rebuilt.front.y).toBeCloseTo(basis.front.y, 10);
      expect(rebuilt.front.z).toBeCloseTo(basis.front.z, 10);
    }
  });

  it("slerpQuaternion takes shortest path, avoids NaN for near-identical quaternions, and stays orthonormal", () => {
    const a = basisToQuaternion(makeSkyCamera(0, 18));
    const negatedA = { w: -a.w, x: -a.x, y: -a.y, z: -a.z };

    // Identical orientation with opposite sign (dot = -1) must stay constant with no NaN
    const midSame = slerpQuaternion(a, negatedA, 0.5);
    expect(Number.isFinite(midSame.w)).toBe(true);
    const rebuiltSame = quaternionToBasis(midSame);
    expectRightHandedOrthonormal(rebuiltSame);
    expect(rebuiltSame.front.y).toBeCloseTo(makeSkyCamera(0, 18).front.y, 10);

    // Nearly identical quaternions (dot ~ 1)
    const almostA = basisToQuaternion(makeSkyCamera(0.0001, 18.0001));
    const midTiny = slerpQuaternion(a, almostA, 0.5);
    expect(Number.isFinite(midTiny.w)).toBe(true);
    expectRightHandedOrthonormal(quaternionToBasis(midTiny));

    // General interpolation across every fixture's sky -> wheel basis
    for (const name of SKY_FIXTURES) {
      const model = buildBirthSkyModel(charts[name])!;
      const sky = makeSkyCamera(OVERVIEW_CAMERA.azimuthDeg, OVERVIEW_CAMERA.pitchDeg);
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const interp = interpolateCameraBasis(sky, model.wheelCamera, t);
        expectRightHandedOrthonormal(interp);
      }
    }
  });
});

describe("astronomical accuracy across hemispheres and house systems", () => {
  it("computes J2000 Julian Day and IAU 1976 mean obliquity accurately", () => {
    const jdJ2000 = utcToJulianDay("2000-01-01T12:00:00.000Z");
    expect(jdJ2000).toBeCloseTo(2451545.0, 9);
    expect(meanObliquityDeg(jdJ2000)).toBeCloseTo(23 + 26 / 60 + 21.448 / 3600, 9);
  });

  it.each(SKY_FIXTURES)(
    "verifies ASC, DSC, MC, IC, planet horizon status, and rising tangent for fixture %s",
    (name) => {
      const chart = charts[name];
      const model = buildBirthSkyModel(chart)!;
      expect(model).not.toBeNull();
      expect(model.ramcDeg).toBeCloseTo(
        deriveRamcDeg(model.angles.mc, model.obliquityDeg),
        10,
      );

      // ASC on eastern horizon
      expect(Math.abs(model.ascHorizon.altitudeDeg)).toBeLessThan(1e-4);
      expect(model.ascHorizon.vec.x).toBeGreaterThan(0);
      expect(model.ascHorizon.belowHorizon).toBe(false);

      // DSC on western horizon, 180 deg opposite ASC
      expect(Math.abs(model.dscHorizon.altitudeDeg)).toBeLessThan(1e-4);
      expect(model.dscHorizon.vec.x).toBeLessThan(0);
      expect(model.dscHorizon.belowHorizon).toBe(false);
      expect(Math.abs(signedAngleDelta(model.ascHorizon.azimuthDeg + 180, model.dscHorizon.azimuthDeg))).toBeLessThan(
        1e-4,
      );
      expect(dot(model.ascHorizon.vec, model.dscHorizon.vec)).toBeCloseTo(-1, 6);

      // MC on local meridian above horizon; IC on local meridian below horizon
      const mc = model.skyAngles.find((a) => a.id === "MC")!;
      const ic = model.skyAngles.find((a) => a.id === "IC")!;
      expect(Math.abs(mc.vec.x)).toBeLessThan(1e-5);
      expect(mc.altitudeDeg).toBeGreaterThan(0);
      expect(mc.belowHorizon).toBe(false);
      expect(Math.abs(ic.vec.x)).toBeLessThan(1e-5);
      expect(ic.altitudeDeg).toBeLessThan(0);
      expect(ic.belowHorizon).toBe(true);

      // Planet belowHorizon matches Part-of-Fortune / houses 1..6 convention
      let aboveCount = 0;
      let belowCount = 0;
      for (const p of model.skyPoints) {
        const rel = normalizeDegrees(p.lon - model.angles.asc);
        const expectedBelow = rel > 0 && rel < 180;
        expect(p.belowHorizon).toBe(expectedBelow);
        if (p.belowHorizon) belowCount++;
        else aboveCount++;
      }
      expect(aboveCount).toBeGreaterThan(0);
      expect(belowCount).toBeGreaterThan(0);

      // Rising ecliptic tangent at ASC: asc + 10° is below horizon (z < 0), asc - 10° is above (z > 0)
      const belowSide = eclipticToHorizontal(
        model.angles.asc + 10,
        model.ramcDeg,
        model.obliquityDeg,
        model.lat,
      );
      const aboveSide = eclipticToHorizontal(
        model.angles.asc - 10,
        model.ramcDeg,
        model.obliquityDeg,
        model.lat,
      );
      expect(belowSide.vec.z).toBeLessThan(0);
      expect(aboveSide.vec.z).toBeGreaterThan(0);

      // wheelCamera maps every ecliptic longitude to eclipticToSvgAngle(lon, rotation)
      expectRightHandedOrthonormal(model.wheelCamera);
      for (let lon = 0; lon < 360; lon += 10) {
        const v = eclipticToHorizontal(lon, model.ramcDeg, model.obliquityDeg, model.lat).vec;
        const angleDeg = normalizeDegrees(
          (Math.atan2(dot(v, model.wheelCamera.up), dot(v, model.wheelCamera.right)) * 180) / Math.PI,
        );
        const expectedSvgAngle = normalizeDegrees(eclipticToSvgAngle(lon, model.rotation));
        expect(Math.abs(signedAngleDelta(angleDeg, expectedSvgAngle))).toBeLessThan(1e-9);
      }
    },
  );
});

describe("eastern horizon focus camera", () => {
  it.each(SKY_FIXTURES)(
    "centers ASC horizontally in front of the globe with rising tangent pointing upward for fixture %s",
    (name) => {
      const model = buildBirthSkyModel(charts[name])!;
      expect(model.easternHorizonCamera.azimuthDeg).toBeCloseTo(model.ascHorizon.azimuthDeg, 10);
      expect(model.easternHorizonCamera.pitchDeg).toBe(EASTERN_HORIZON_PITCH_DEG);

      const frame = projectBirthSkyFrame(model, {
        morph: 0,
        cameraAzimuthDeg: model.easternHorizonCamera.azimuthDeg,
        cameraPitchDeg: model.easternHorizonCamera.pitchDeg,
      });

      expect(Math.abs(frame.ascCrossing.point.x - cx)).toBeLessThan(1);
      expect(frame.ascCrossing.point.depth).toBeGreaterThan(0.9);
      // In SVG coordinates, y decreases upwards: tangentEnd (above horizon) must sit above tangentStart (below horizon)
      expect(frame.ascCrossing.tangentEnd.y).toBeLessThan(frame.ascCrossing.tangentStart.y);
    },
  );
});

describe("sky-to-wheel continuous morph", () => {
  it.each(SKY_FIXTURES)(
    "stays finite and smooth across morph 0 -> 1 without sudden jumps for fixture %s",
    (name) => {
      const model = buildBirthSkyModel(charts[name])!;
      const steps = Array.from({ length: 11 }, (_, i) => i / 10);
      const frames = steps.map((morph) => projectBirthSkyFrame(model, { morph }));

      for (const frame of frames) {
        expect(Number.isFinite(frame.skyGuideOpacity)).toBe(true);
        expect(Number.isFinite(frame.wheelOpacity)).toBe(true);
        expect(frame.horizonRing).toHaveLength(72);
        expect(frame.eclipticFull).toHaveLength(72);
        expect(frame.meridianArc).toHaveLength(72);
        expect(frame.zodiacMarkers).toHaveLength(12);
        expect(frame.altitudeRings).toHaveLength(4);
        expect(frame.cardinals).toHaveLength(6);
        expect(frame.angles).toHaveLength(4);
        expect(frame.eclipticAbove.length).toBeGreaterThanOrEqual(1);
        expect(frame.eclipticBelow.length).toBeGreaterThanOrEqual(1);

        for (const p of frame.points) {
          expect(Number.isFinite(p.x)).toBe(true);
          expect(Number.isFinite(p.y)).toBe(true);
          expect(Number.isFinite(p.depth)).toBe(true);
          expect(Number.isFinite(p.horizonFoot.x)).toBe(true);
          expect(Number.isFinite(p.horizonFoot.y)).toBe(true);
        }
        for (const h of frame.horizonRing) {
          expect(Number.isFinite(h.x)).toBe(true);
          expect(Number.isFinite(h.y)).toBe(true);
          expect(Number.isFinite(h.depth)).toBe(true);
        }
      }

      // Opacity endpoints
      expect(frames[0].skyGuideOpacity).toBe(1);
      expect(frames[0].wheelOpacity).toBe(0);
      expect(frames[4].wheelOpacity).toBe(0); // morph = 0.4 <= 0.45
      expect(frames[9].skyGuideOpacity).toBe(0); // morph = 0.9 >= 0.85
      expect(frames[10].skyGuideOpacity).toBe(0);
      expect(frames[10].wheelOpacity).toBe(1);

      // Smooth continuity across 0.1 steps (no sudden jump > 120 SVG units)
      for (let i = 1; i < frames.length; i++) {
        const prev = frames[i - 1];
        const curr = frames[i];
        for (let j = 0; j < curr.points.length; j++) {
          const stepDist = Math.hypot(
            curr.points[j].x - prev.points[j].x,
            curr.points[j].y - prev.points[j].y,
          );
          expect(stepDist).toBeLessThan(120);
        }
      }
    },
  );

  it.each(SKY_FIXTURES)(
    "locks horizon, ASC-DSC axis, zodiac markers and every planet to exact natal wheel geometry at morph = 1 for fixture %s",
    (name) => {
      const chart = charts[name];
      const model = buildBirthSkyModel(chart)!;
      const rotation = wheelRotation(chart);
      const frame = projectBirthSkyFrame(model, { morph: 1 });

      const expectedAsc = polarToCartesian(
        cx,
        cy,
        BIRTH_SKY_RADIUS,
        eclipticToSvgAngle(model.angles.asc, rotation),
      );
      const expectedDsc = polarToCartesian(
        cx,
        cy,
        BIRTH_SKY_RADIUS,
        eclipticToSvgAngle(model.angles.dsc, rotation),
      );

      expect(Math.hypot(frame.horizonAxisStart.x - expectedAsc.x, frame.horizonAxisStart.y - expectedAsc.y)).toBeLessThan(
        0.02,
      );
      expect(Math.hypot(frame.horizonAxisEnd.x - expectedDsc.x, frame.horizonAxisEnd.y - expectedDsc.y)).toBeLessThan(
        0.02,
      );

      // Every point in horizonRing collapses collinearly onto the exact ASC-DSC axis line
      for (const pt of frame.horizonRing) {
        expect(pointToLineDistance(pt, expectedAsc, expectedDsc)).toBeLessThan(1e-3);
      }

      // Every planet (including displaced crowded bodies and bodies that started below the horizon)
      // lands right on its natal wheel glyph position
      let hasDisplaced = false;
      let hasBelowHorizon = false;
      for (const p of frame.points) {
        if (p.point.displaced) hasDisplaced = true;
        if (p.point.belowHorizon) hasBelowHorizon = true;
        const expected = polarToCartesian(
          cx,
          cy,
          POINT_LABEL_RADII.glyph,
          eclipticToSvgAngle(p.point.displayLon, rotation),
        );
        expect(Math.hypot(p.x - expected.x, p.y - expected.y)).toBeLessThan(0.02);
        expect(Math.hypot(p.wheelTarget.x - expected.x, p.wheelTarget.y - expected.y)).toBeLessThan(1e-9);
        expect(pointToLineDistance(p.horizonFoot, expectedAsc, expectedDsc)).toBeLessThan(1e-3);
      }
      expect(hasBelowHorizon).toBe(true);
      // Fixtures A/B/C/D all have crowded planets in real charts; check at least one across suite
      if (name === "A" || name === "B") {
        expect(hasDisplaced).toBe(true);
      }

      // Zodiac sign markers land on the zodiac ring radius (402) at each sign midpoint
      const zodiacRadius = (signInner + outerRadius) / 2;
      for (let i = 0; i < ZODIAC_SIGNS.length; i++) {
        const marker = frame.zodiacMarkers[i];
        const expected = polarToCartesian(cx, cy, zodiacRadius, eclipticToSvgAngle(i * 30 + 15, rotation));
        expect(marker.sign).toBe(ZODIAC_SIGNS[i]);
        expect(marker.midLon).toBe(i * 30 + 15);
        expect(Math.hypot(marker.x - expected.x, marker.y - expected.y)).toBeLessThan(0.02);
      }
    },
  );

  it("maps Whole Sign fixtures A and B onto the tilted ASC-DSC axis rather than the horizontal House 1 cusp", () => {
    for (const name of ["A", "B"] as const) {
      const model = buildBirthSkyModel(charts[name])!;
      expect(model.houseSystem).toBe("whole-sign");
      const frame = projectBirthSkyFrame(model, { morph: 1 });
      // In Whole Sign, house 1 cusp is at 0° of the rising sign (y = cy), while ASC sits deep inside the sign
      expect(Math.abs(frame.horizonAxisStart.y - cy)).toBeGreaterThan(50);
    }
  });

  it("projects meridian arc through N -> Zenith -> S -> Nadir and includes all cardinals and altitude rings", () => {
    const model = buildBirthSkyModel(charts.C)!;
    const frame = projectBirthSkyFrame(model, { morph: 0, cameraAzimuthDeg: 0, cameraPitchDeg: 0 });

    const byId = Object.fromEntries(frame.cardinals.map((c) => [c.id, c]));
    // Meridian index 0 = N, 18 = Z, 36 = S, 54 = Nadir
    expect(frame.meridianArc[0].x).toBeCloseTo(byId.N.x, 8);
    expect(frame.meridianArc[0].y).toBeCloseTo(byId.N.y, 8);
    expect(frame.meridianArc[18].x).toBeCloseTo(byId.Z.x, 8);
    expect(frame.meridianArc[18].y).toBeCloseTo(byId.Z.y, 8);
    expect(frame.meridianArc[36].x).toBeCloseTo(byId.S.x, 8);
    expect(frame.meridianArc[36].y).toBeCloseTo(byId.S.y, 8);
    expect(frame.meridianArc[54].x).toBeCloseTo(byId.Nadir.x, 8);
    expect(frame.meridianArc[54].y).toBeCloseTo(byId.Nadir.y, 8);

    expect(frame.altitudeRings.map((r) => r.altitudeDeg)).toEqual([30, 60, -30, -60]);
    expect(frame.altitudeRings.map((r) => r.belowHorizon)).toEqual([false, false, true, true]);
  });
});

describe("camera angle interpolation & compass bearing helpers", () => {
  it("interpolateCameraAngles wraps azimuth along the shortest arc and interpolates pitch linearly", () => {
    const acrossNorth = interpolateCameraAngles(
      { azimuthDeg: 350, pitchDeg: 18 },
      { azimuthDeg: 10, pitchDeg: 10 },
      0.5,
    );
    expect(acrossNorth.azimuthDeg).toBeCloseTo(0, 9);
    expect(acrossNorth.pitchDeg).toBeCloseTo(14, 9);

    const reverseAcrossNorth = interpolateCameraAngles(
      { azimuthDeg: 10, pitchDeg: 10 },
      { azimuthDeg: 350, pitchDeg: 30 },
      0.25,
    );
    expect(reverseAcrossNorth.azimuthDeg).toBeCloseTo(5, 9);
    expect(reverseAcrossNorth.pitchDeg).toBeCloseTo(15, 9);
  });

  it("formatCompassBearing maps every octant and wrapped angles cleanly", () => {
    expect(formatCompassBearing(0)).toBe("N");
    expect(formatCompassBearing(359)).toBe("N");
    expect(formatCompassBearing(45)).toBe("NE");
    expect(formatCompassBearing(90)).toBe("E");
    expect(formatCompassBearing(135)).toBe("SE");
    expect(formatCompassBearing(180)).toBe("S");
    expect(formatCompassBearing(225)).toBe("SW");
    expect(formatCompassBearing(270)).toBe("W");
    expect(formatCompassBearing(315)).toBe("NW");
    expect(formatCompassBearing(-90)).toBe("W");
    expect(formatCompassBearing(450)).toBe("E");
  });
});
