import { describe, expect, it } from "vitest";
import {
  buildGoalRecommendations,
  classifyAngularBand,
  computeGoalSeparationAtSnapshot,
  computeGoalZoneOverlay,
  computeLocalAngles,
  evaluateCatalogForGoal,
  evaluateLocationForGoal,
  evaluateOneWayItineraries,
  formatLocalDateTime,
  getLocalAngleForGoal,
  getSnapshotPlanetLongitude,
  GOAL_RULES,
  INNER_BAND_THRESHOLD_DEG,
  longitudeForDsc,
  longitudeForIc,
  longitudeForMc,
  MAP_HEIGHT,
  MAP_WIDTH,
  normalizeLongitudeDeg,
  OUTER_BAND_THRESHOLD_DEG,
  projectLngLat,
  shortestAngularSeparation,
  signedAngularDelta,
  unprojectXY,
  wrapLongitude180,
  type CandidateOneWayItinerary,
  type CatalogCityRef,
  type DestinationGoal,
  type SkySnapshot,
  type TripEvaluationResult,
} from "../destinationMap";

// Exact Swiss Ephemeris (Moshier, mean obliquity) snapshots for the
// illustrative REQ-003 demo profile: June 15, 1990 at 12:00 UTC.
const DEMO_BIRTH_SNAPSHOT: SkySnapshot = {
  utc: "1990-06-15T12:00:00.000Z",
  jd: 2448058.0,
  gmstDeg: 83.51153419775275,
  meanObliquityDeg: 23.440521513251255,
  sunLon: 84.12956685670764,
  venusLon: 48.777612211223996,
  moonLon: 345.35793997376004,
};

const DEMO_SR_2027_SNAPSHOT: SkySnapshot = {
  utc: "2027-06-15T10:33:35.712Z",
  jd: 2461571.9399966635,
  gmstDeg: 61.88942237206018,
  meanObliquityDeg: 23.435707853480103,
  sunLon: 84.12956685687834,
  venusLon: 68.43592531904567,
  moonLon: 223.00649866045546,
};

function makeCity(
  overrides: Partial<CatalogCityRef> & { id: string; lat: number; lng: number },
): CatalogCityRef {
  return {
    nameEn: overrides.id,
    nameRu: overrides.id,
    countryEn: "Testland",
    countryRu: "Тестландия",
    region: "Europe",
    timezone: "UTC",
    iata: "TST",
    ...overrides,
  };
}

/** Shift a snapshot by `minutes` along Earth's sidereal rotation (~0.25068447°/min). */
function shiftSnapshotByMinutes(base: SkySnapshot, minutes: number): SkySnapshot {
  const days = minutes / 1440;
  const siderealDegPerMin = 360.98564736629 / 1440;
  const sunDegPerMin = 0.9856 / 1440;
  const venusDegPerMin = 1.2 / 1440;
  const moonDegPerMin = 13.176 / 1440;
  const ms = Date.parse(base.utc) + minutes * 60_000;
  return {
    utc: new Date(ms).toISOString(),
    jd: base.jd + days,
    gmstDeg: normalizeLongitudeDeg(base.gmstDeg + minutes * siderealDegPerMin),
    meanObliquityDeg: base.meanObliquityDeg,
    sunLon: normalizeLongitudeDeg(base.sunLon + minutes * sunDegPerMin),
    venusLon: normalizeLongitudeDeg(base.venusLon + minutes * venusDegPerMin),
    moonLon: normalizeLongitudeDeg(base.moonLon + minutes * moonDegPerMin),
  };
}

/** Parse SVG path `M x y L x y ... [Z]` into coordinate pairs for geometry assertions. */
function parsePathPoints(d: string): Array<{ x: number; y: number }> {
  const tokens = d.trim().split(/\s+/);
  const pts: Array<{ x: number; y: number }> = [];
  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i];
    if (cmd === "M" || cmd === "L") {
      const x = Number(tokens[i + 1]);
      const y = Number(tokens[i + 2]);
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      pts.push({ x, y });
      i += 3;
    } else if (cmd === "Z") {
      i += 1;
    } else {
      throw new Error(`Unexpected SVG path token: ${cmd} in "${d}"`);
    }
  }
  return pts;
}

describe("goal rules & inclusive angular band thresholds (REQ-001, REQ-003, DEC-004)", () => {
  it("defines the three goals with exact planet/angle pairings and common 1°/3° thresholds", () => {
    expect(INNER_BAND_THRESHOLD_DEG).toBe(1);
    expect(OUTER_BAND_THRESHOLD_DEG).toBe(3);

    expect(GOAL_RULES["public-role"]).toEqual({
      goal: "public-role",
      planet: "Sun",
      angle: "MC",
      innerThresholdDeg: 1,
      outerThresholdDeg: 3,
    });
    expect(GOAL_RULES.partnership).toEqual({
      goal: "partnership",
      planet: "Venus",
      angle: "DSC",
      innerThresholdDeg: 1,
      outerThresholdDeg: 3,
    });
    expect(GOAL_RULES["home-family"]).toEqual({
      goal: "home-family",
      planet: "Moon",
      angle: "IC",
      innerThresholdDeg: 1,
      outerThresholdDeg: 3,
    });
  });

  it("classifies exact boundary values inclusively (<=1° inner, >1°..<=3° outer, >3° outside)", () => {
    expect(classifyAngularBand(0)).toBe("inner");
    expect(classifyAngularBand(0.9999)).toBe("inner");
    expect(classifyAngularBand(1.0)).toBe("inner");
    expect(classifyAngularBand(1.0001)).toBe("outer");
    expect(classifyAngularBand(2.9999)).toBe("outer");
    expect(classifyAngularBand(3.0)).toBe("outer");
    expect(classifyAngularBand(3.0001)).toBe("outside");
    expect(classifyAngularBand(180)).toBe("outside");
  });

  it("uses unrounded values so display-rounding traps (1.004° -> 1.00°, 3.004° -> 3.00°) stay strictly in their true band", () => {
    expect((1.004).toFixed(2)).toBe("1.00");
    expect(classifyAngularBand(1.004)).toBe("outer");

    expect((3.004).toFixed(2)).toBe("3.00");
    expect(classifyAngularBand(3.004)).toBe("outside");

    expect((0.996).toFixed(2)).toBe("1.00");
    expect(classifyAngularBand(0.996)).toBe("inner");

    expect((2.996).toFixed(2)).toBe("3.00");
    expect(classifyAngularBand(2.996)).toBe("outer");
  });
});

describe("angular math & projection utilities", () => {
  it("normalizes longitudes to [0, 360) and wraps to (-180, 180]", () => {
    expect(normalizeLongitudeDeg(0)).toBe(0);
    expect(Object.is(normalizeLongitudeDeg(-0), 0)).toBe(true);
    expect(normalizeLongitudeDeg(360)).toBe(0);
    expect(normalizeLongitudeDeg(-10)).toBe(350);
    expect(normalizeLongitudeDeg(725.5)).toBe(5.5);

    expect(wrapLongitude180(0)).toBe(0);
    expect(Object.is(wrapLongitude180(-0), 0)).toBe(true);
    expect(wrapLongitude180(180)).toBe(180);
    expect(wrapLongitude180(-180)).toBe(180);
    expect(wrapLongitude180(181)).toBe(-179);
    expect(wrapLongitude180(-181)).toBe(179);
  });

  it("computes shortest signed delta and unsigned separation across 0°/360°", () => {
    expect(signedAngularDelta(10, 350)).toBeCloseTo(20, 12);
    expect(signedAngularDelta(350, 10)).toBeCloseTo(-20, 12);
    expect(signedAngularDelta(0.1, 359.9)).toBeCloseTo(0.2, 12);
    expect(signedAngularDelta(180, 0)).toBe(180);
    expect(signedAngularDelta(0, 180)).toBe(180);

    expect(shortestAngularSeparation(0.1, 359.9)).toBeCloseTo(0.2, 12);
    expect(shortestAngularSeparation(359.9, 0.1)).toBeCloseTo(0.2, 12);
    expect(shortestAngularSeparation(45, 225)).toBe(180);
  });

  it("projects and unprojects equirectangular 720×360 coordinates cleanly", () => {
    expect(MAP_WIDTH).toBe(720);
    expect(MAP_HEIGHT).toBe(360);
    expect(projectLngLat(-180, 90)).toEqual({ x: 0, y: 0 });
    expect(projectLngLat(0, 0)).toEqual({ x: 360, y: 180 });
    expect(projectLngLat(180, -90)).toEqual({ x: 720, y: 360 });

    for (const [lng, lat] of [
      [-122.4194, 37.7749],
      [-0.12574, 51.5085],
      [21.01178, 52.22977],
      [151.2093, -33.8688],
    ]) {
      const pt = projectLngLat(lng, lat);
      const back = unprojectXY(pt.x, pt.y);
      expect(back.lng).toBeCloseTo(lng, 12);
      expect(back.lat).toBeCloseTo(lat, 12);
    }
  });
});

describe("exact local angles, closed-form inverses & REQ-003 illustrative demo", () => {
  it("reproduces the illustrative REQ-003 Public Role demo values for London (Relocation ~0.20°) and Warsaw (2027 Birthday ~0.65°)", () => {
    // Prototype coordinates from work/visualizations/global-location-zones.html
    const london = computeGoalSeparationAtSnapshot(
      DEMO_BIRTH_SNAPSHOT,
      "public-role",
      51.5085,
      -0.12574,
    );
    expect(london.separationDeg).toBeCloseTo(0.202185, 4);
    expect(classifyAngularBand(london.separationDeg)).toBe("inner");

    const paris = computeGoalSeparationAtSnapshot(
      DEMO_BIRTH_SNAPSHOT,
      "public-role",
      48.8535,
      2.349,
    );
    expect(paris.separationDeg).toBeCloseTo(2.071354, 3);
    expect(classifyAngularBand(paris.separationDeg)).toBe("outer");

    const warsaw = computeGoalSeparationAtSnapshot(
      DEMO_SR_2027_SNAPSHOT,
      "public-role",
      52.22977,
      21.01178,
    );
    expect(warsaw.separationDeg).toBeCloseTo(0.648026, 4);
    expect(classifyAngularBand(warsaw.separationDeg)).toBe("inner");

    const athens = computeGoalSeparationAtSnapshot(
      DEMO_SR_2027_SNAPSHOT,
      "public-role",
      37.984,
      23.728,
    );
    expect(athens.separationDeg).toBeCloseTo(1.848001, 3);
    expect(classifyAngularBand(athens.separationDeg)).toBe("outer");

    // Verify exact band edges match global-location-zones.html x coordinates
    const birthEdgesX = [-3, -1, 0, 1, 3].map((d) =>
      projectLngLat(
        longitudeForMc(
          DEMO_BIRTH_SNAPSHOT.gmstDeg,
          DEMO_BIRTH_SNAPSHOT.meanObliquityDeg,
          DEMO_BIRTH_SNAPSHOT.sunLon + d,
        ),
        0,
      ).x,
    );
    const expectedBirthX = [353.6691, 358.0135, 360.1884, 362.3647, 366.7207];
    birthEdgesX.forEach((x, idx) => expect(x).toBeCloseTo(expectedBirthX[idx], 3));
  });

  it("round-trips closed-form inverses for all 3 goals (MC, IC, DSC) with |sep| < 1e-9°", () => {
    const snapshots = [DEMO_BIRTH_SNAPSHOT, DEMO_SR_2027_SNAPSHOT];

    for (const snap of snapshots) {
      // MC (public-role) across diverse latitudes
      const mcLng = longitudeForMc(
        snap.gmstDeg,
        snap.meanObliquityDeg,
        snap.sunLon,
      );
      for (const lat of [-60, -33.86, 0, 35.68, 64.15]) {
        const m = computeGoalSeparationAtSnapshot(snap, "public-role", lat, mcLng);
        expect(m.separationDeg).toBeLessThan(1e-9);
        expect(getSnapshotPlanetLongitude(snap, "public-role")).toBeCloseTo(
          snap.sunLon,
          12,
        );
      }

      // IC (home-family) across diverse latitudes
      const icLng = longitudeForIc(
        snap.gmstDeg,
        snap.meanObliquityDeg,
        snap.moonLon,
      );
      for (const lat of [-55, -23.5, 0, 40.7, 65]) {
        const m = computeGoalSeparationAtSnapshot(snap, "home-family", lat, icLng);
        expect(m.separationDeg).toBeLessThan(1e-9);
      }

      // DSC (partnership) across latitudes including southern, equatorial, northern, and high polar latitudes
      for (const lat of [-70, -60, -33.86, -15, 0, 15, 37.77, 51.5, 64.15, 70]) {
        const dscLng = longitudeForDsc(
          snap.gmstDeg,
          snap.meanObliquityDeg,
          lat,
          snap.venusLon,
        );
        if (dscLng === null) continue;
        const m = computeGoalSeparationAtSnapshot(
          snap,
          "partnership",
          lat,
          dscLng,
        );
        expect(m.separationDeg).toBeLessThan(1e-9);
      }
    }
  });

  it("returns null from longitudeForDsc when a solstice point is circumpolar inside the polar circle", () => {
    // At 90° Cancer/solstice (declination = +eps ~ 23.44°), above lat = 90 - 23.44 = 66.56° it never sets.
    expect(
      longitudeForDsc(DEMO_BIRTH_SNAPSHOT.gmstDeg, 23.4405, 70, 90),
    ).toBeNull();
    expect(
      longitudeForDsc(DEMO_BIRTH_SNAPSHOT.gmstDeg, 23.4405, -70, 90),
    ).toBeNull();
    expect(
      longitudeForDsc(DEMO_BIRTH_SNAPSHOT.gmstDeg, 23.4405, 90, 0),
    ).toBeNull();
    // At 66°, it still sets cleanly.
    const lng66 = longitudeForDsc(DEMO_BIRTH_SNAPSHOT.gmstDeg, 23.4405, 66, 90);
    expect(lng66).not.toBeNull();
    const angles = computeLocalAngles(
      DEMO_BIRTH_SNAPSHOT.gmstDeg,
      23.4405,
      66,
      lng66!,
    );
    expect(shortestAngularSeparation(getLocalAngleForGoal(angles, "partnership"), 90)).toBeLessThan(1e-9);
  });
});

describe("geographic zone overlays & antimeridian splitting (REQ-003, REQ-004)", () => {
  function assertValidOverlayPaths(paths: readonly string[]) {
    for (const d of paths) {
      const pts = parsePathPoints(d);
      expect(pts.length).toBeGreaterThanOrEqual(2);
      for (const p of pts) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(MAP_WIDTH);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(MAP_HEIGHT);
      }
      // Verify NO horizontal wrap-around streak jumps across the full map width
      for (let i = 1; i < pts.length; i++) {
        expect(Math.abs(pts[i].x - pts[i - 1].x)).toBeLessThan(MAP_WIDTH * 0.5);
      }
    }
  }

  it("generates exact, inner, and outer paths for all 3 goals when birth time is known", () => {
    const goals: DestinationGoal[] = [
      "public-role",
      "partnership",
      "home-family",
    ];
    for (const goal of goals) {
      const overlay = computeGoalZoneOverlay(
        DEMO_BIRTH_SNAPSHOT,
        [DEMO_BIRTH_SNAPSHOT],
        goal,
      );
      expect(overlay.goal).toBe(goal);
      expect(overlay.isUncertain).toBe(false);
      expect(overlay.exactPaths.length).toBeGreaterThanOrEqual(1);
      expect(overlay.innerBandPaths.length).toBeGreaterThanOrEqual(1);
      expect(overlay.outerBandPaths.length).toBeGreaterThanOrEqual(1);
      expect(overlay.stableZonePaths).toEqual([]);
      expect(overlay.partialZonePaths).toEqual([]);
      expect(overlay.stableInnerPaths).toEqual([]);
      expect(overlay.partialInnerPaths).toEqual([]);
      expect(overlay.nominalCenterLng).toBeGreaterThan(-180);
      expect(overlay.nominalCenterLng).toBeLessThanOrEqual(180);

      assertValidOverlayPaths(overlay.exactPaths);
      assertValidOverlayPaths(overlay.innerBandPaths);
      assertValidOverlayPaths(overlay.outerBandPaths);

      // Every vertex on the exact path maps back to near-0° separation
      for (const d of overlay.exactPaths) {
        for (const pt of parsePathPoints(d)) {
          const { lng, lat } = unprojectXY(pt.x, pt.y);
          if (Math.abs(lat) >= 89) continue;
          const m = computeGoalSeparationAtSnapshot(
            DEMO_BIRTH_SNAPSHOT,
            goal,
            lat,
            lng,
          );
          expect(m.separationDeg).toBeLessThan(0.05);
        }
      }
    }
  });

  it("cleanly splits overlays crossing the ±180° antimeridian for MC, IC, and DSC without horizontal streaks", () => {
    // Construct a snapshot whose Sun MC sits at lng ≈ 179.5°, Moon IC at lng ≈ -179.5°,
    // and Venus DSC sweeps right across ±180°.
    const antimeridianSnap: SkySnapshot = {
      utc: "2027-06-15T12:00:00.000Z",
      jd: 2461572.0,
      gmstDeg: 180.5, // alpha(sun=0°) = 0 -> lng = -180.5 -> +179.5°!
      meanObliquityDeg: 23.436,
      sunLon: 0, // MC at lng = 179.5° -> ±1° and ±3° cross +180°!
      moonLon: 180, // IC at lng = 179.5° -> ±1° and ±3° cross +180°!
      venusLon: 90, // At lat=0: alpha=90, H=90 -> ramc=180 -> lng=-0.5; shift gmst below for DSC!
    };

    for (const goal of ["public-role", "home-family"] as const) {
      const overlay = computeGoalZoneOverlay(
        antimeridianSnap,
        [antimeridianSnap],
        goal,
      );
      expect(overlay.nominalCenterLng).toBeCloseTo(179.5, 4);
      // Both inner (±1°) and outer (±3°) bands cross ±180° -> 2 split rectangles!
      expect(overlay.innerBandPaths.length).toBe(2);
      expect(overlay.outerBandPaths.length).toBe(2);
      assertValidOverlayPaths(overlay.exactPaths);
      assertValidOverlayPaths(overlay.innerBandPaths);
      assertValidOverlayPaths(overlay.outerBandPaths);

      // One polygon touches x = 0 and the other touches x = 720
      const outerXs = overlay.outerBandPaths.flatMap((d) =>
        parsePathPoints(d).map((p) => p.x),
      );
      expect(Math.min(...outerXs)).toBe(0);
      expect(Math.max(...outerXs)).toBe(MAP_WIDTH);
    }

    // Now place Venus DSC right across the antimeridian (at lat=0, ramc = 90 + 90 = 180 -> gmst=0 puts DSC at lng=180°!)
    const dscAntimeridianSnap: SkySnapshot = {
      ...antimeridianSnap,
      gmstDeg: 0,
      venusLon: 90, // At lat=0: lng = 180°, sweeps diagonally across ±180°!
    };
    const dscOverlay = computeGoalZoneOverlay(
      dscAntimeridianSnap,
      [dscAntimeridianSnap],
      "partnership",
    );
    expect(dscOverlay.exactPaths.length).toBeGreaterThanOrEqual(2);
    expect(dscOverlay.innerBandPaths.length).toBeGreaterThanOrEqual(2);
    expect(dscOverlay.outerBandPaths.length).toBeGreaterThanOrEqual(2);
    assertValidOverlayPaths(dscOverlay.exactPaths);
    assertValidOverlayPaths(dscOverlay.innerBandPaths);
    assertValidOverlayPaths(dscOverlay.outerBandPaths);
  });

  it("produces stable (intersection) and partial (union) overlay zones for uncertain intervals", () => {
    // ±6 minutes = ±1.5° shift: <=3° band (width 6°) still has a non-empty stable core,
    // while <=1° band (width 2°) has NO stable intersection (1.5°*2 = 3° > 2°)!
    const samples6m = [-6, -3, 0, 3, 6].map((m) =>
      shiftSnapshotByMinutes(DEMO_BIRTH_SNAPSHOT, m),
    );
    const mcOverlay = computeGoalZoneOverlay(
      DEMO_BIRTH_SNAPSHOT,
      samples6m,
      "public-role",
    );
    expect(mcOverlay.isUncertain).toBe(true);
    expect(mcOverlay.stableZonePaths.length).toBe(1);
    expect(mcOverlay.partialZonePaths.length).toBe(1);
    expect(mcOverlay.stableInnerPaths.length).toBe(0);
    expect(mcOverlay.partialInnerPaths.length).toBe(1);
    assertValidOverlayPaths(mcOverlay.stableZonePaths);
    assertValidOverlayPaths(mcOverlay.partialZonePaths);
    assertValidOverlayPaths(mcOverlay.partialInnerPaths);

    // Partial outer must be strictly wider than stable outer
    const widthOf = (d: string) => {
      const xs = parsePathPoints(d).map((p) => p.x);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(widthOf(mcOverlay.partialZonePaths[0])).toBeGreaterThan(
      widthOf(mcOverlay.stableZonePaths[0]),
    );

    // Same for partnership (DSC) with ±2 minutes (~±0.5° shift -> both stable outer and stable inner exist)
    const samples2m = [-2, 0, 2].map((m) =>
      shiftSnapshotByMinutes(DEMO_BIRTH_SNAPSHOT, m),
    );
    const dscOverlay = computeGoalZoneOverlay(
      DEMO_BIRTH_SNAPSHOT,
      samples2m,
      "partnership",
    );
    expect(dscOverlay.isUncertain).toBe(true);
    expect(dscOverlay.stableZonePaths.length).toBeGreaterThanOrEqual(1);
    expect(dscOverlay.partialZonePaths.length).toBeGreaterThanOrEqual(1);
    expect(dscOverlay.stableInnerPaths.length).toBeGreaterThanOrEqual(1);
    expect(dscOverlay.partialInnerPaths.length).toBeGreaterThanOrEqual(1);
    assertValidOverlayPaths(dscOverlay.stableZonePaths);
    assertValidOverlayPaths(dscOverlay.partialZonePaths);
    assertValidOverlayPaths(dscOverlay.stableInnerPaths);
    assertValidOverlayPaths(dscOverlay.partialInnerPaths);

    // Unsorted sample snapshots without nominal produce identical overlays
    const shuffledWithoutNominal = [samples2m[2], samples2m[0]];
    const dscShuffled = computeGoalZoneOverlay(
      DEMO_BIRTH_SNAPSHOT,
      shuffledWithoutNominal,
      "partnership",
    );
    expect(dscShuffled).toEqual(dscOverlay);
  });

  it("handles uncertain overlays crossing ±180° and full-day ±12h sweeps cleanly for all 3 goals", () => {
    const antiSnap: SkySnapshot = {
      utc: "2027-06-15T12:00:00.000Z",
      jd: 2461572.0,
      gmstDeg: 180.2,
      meanObliquityDeg: 23.436,
      sunLon: 0,
      moonLon: 180,
      venusLon: 90,
    };
    const antiSamples4m = [-4, 0, 4].map((m) =>
      shiftSnapshotByMinutes(antiSnap, m),
    );

    for (const goal of ["public-role", "home-family"] as const) {
      const overlay = computeGoalZoneOverlay(antiSnap, antiSamples4m, goal);
      expect(overlay.isUncertain).toBe(true);
      expect(overlay.stableZonePaths.length).toBe(2);
      expect(overlay.partialZonePaths.length).toBe(2);
      assertValidOverlayPaths(overlay.stableZonePaths);
      assertValidOverlayPaths(overlay.partialZonePaths);
      assertValidOverlayPaths(overlay.partialInnerPaths);
    }

    const dscAntiSnap: SkySnapshot = { ...antiSnap, gmstDeg: 0, venusLon: 90 };
    const dscAntiSamples4m = [-4, 0, 4].map((m) =>
      shiftSnapshotByMinutes(dscAntiSnap, m),
    );
    const dscAntiOverlay = computeGoalZoneOverlay(
      dscAntiSnap,
      dscAntiSamples4m,
      "partnership",
    );
    expect(dscAntiOverlay.isUncertain).toBe(true);
    expect(dscAntiOverlay.stableZonePaths.length).toBeGreaterThanOrEqual(2);
    expect(dscAntiOverlay.partialZonePaths.length).toBeGreaterThanOrEqual(2);
    assertValidOverlayPaths(dscAntiOverlay.stableZonePaths);
    assertValidOverlayPaths(dscAntiOverlay.partialZonePaths);
    assertValidOverlayPaths(dscAntiOverlay.partialInnerPaths);

    // Full ±12 hour uncertainty sweep (every hour): no stable intersection, partial covers globe cleanly
    const fullDaySamples = Array.from({ length: 25 }, (_, i) =>
      shiftSnapshotByMinutes(DEMO_BIRTH_SNAPSHOT, (i - 12) * 60),
    );
    for (const goal of ["public-role", "home-family", "partnership"] as const) {
      const sweep = computeGoalZoneOverlay(
        DEMO_BIRTH_SNAPSHOT,
        fullDaySamples,
        goal,
      );
      expect(sweep.isUncertain).toBe(true);
      expect(sweep.stableZonePaths).toEqual([]);
      expect(sweep.stableInnerPaths).toEqual([]);
      expect(sweep.partialZonePaths.length).toBeGreaterThanOrEqual(1);
      for (const d of sweep.partialZonePaths) {
        const pts = parsePathPoints(d);
        for (const p of pts) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThanOrEqual(MAP_WIDTH);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeLessThanOrEqual(MAP_HEIGHT);
        }
      }
    }
  });
});

describe("city evaluation, interval stability & goal recommendations (REQ-001, REQ-004, DEC-005, DEC-010)", () => {
  it("keeps min === max === nominal when sampleSnapshots is empty or single-element", () => {
    const london = makeCity({
      id: "london",
      nameEn: "London",
      lat: 51.5085,
      lng: -0.12574,
    });

    const fromEmpty = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      [],
      "public-role",
      london,
      true,
    );
    const fromSingle = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      [DEMO_BIRTH_SNAPSHOT],
      "public-role",
      london,
      false,
    );

    expect(fromEmpty.isCurrentCity).toBe(true);
    expect(fromSingle.isCurrentCity).toBe(false);
    expect(fromEmpty.minSeparationDeg).toBe(fromEmpty.nominalSeparationDeg);
    expect(fromEmpty.maxSeparationDeg).toBe(fromEmpty.nominalSeparationDeg);
    expect(fromEmpty.band).toBe("inner");
    expect(fromEmpty.innerBandStability).toBe("all");
    expect(fromEmpty.matchingZoneStability).toBe("all");
    expect(fromEmpty.nominalBandStability).toBe("all");
    expect(fromSingle.nominalSeparationDeg).toBe(fromEmpty.nominalSeparationDeg);
  });

  it("classifies all, partial, and none stability across an uncertain birth-time interval", () => {
    // ±8 minutes ≈ ±2.0° shift in GMST / MC longitude.
    const samples = [-8, -4, 0, 4, 8].map((m) =>
      shiftSnapshotByMinutes(DEMO_BIRTH_SNAPSHOT, m),
    );
    const exactLng = longitudeForMc(
      DEMO_BIRTH_SNAPSHOT.gmstDeg,
      DEMO_BIRTH_SNAPSHOT.meanObliquityDeg,
      DEMO_BIRTH_SNAPSHOT.sunLon,
    );

    // 1. Right on the nominal exact line: stays <= 3° across all ±8 min (~0..2°),
    //    leaves inner band (<=1°) at the edges -> matchingZoneStability="all", innerBandStability="partial".
    const centerCity = makeCity({ id: "center", lat: 45, lng: exactLng });
    const centerRes = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      samples,
      "public-role",
      centerCity,
    );
    expect(centerRes.band).toBe("inner");
    expect(centerRes.matchingZoneStability).toBe("all");
    expect(centerRes.innerBandStability).toBe("partial");
    expect(centerRes.nominalBandStability).toBe("partial");

    // 2. Offset by 2.5° east: nominal in outer (~2.3°), crosses > 3° on one side
    //    and enters <= 1° on the other side -> matchingZoneStability="partial", innerBandStability="partial".
    const edgeCity = makeCity({ id: "edge", lat: 45, lng: exactLng + 2.5 });
    const edgeRes = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      samples,
      "public-role",
      edgeCity,
    );
    expect(edgeRes.band).toBe("outer");
    expect(edgeRes.matchingZoneStability).toBe("partial");
    expect(edgeRes.nominalBandStability).toBe("partial");

    // 3. Slightly outside nominal (>3°), e.g., +4.0°: nominal is "outside",
    //    but enters <= 3° during one end of the ±8 min interval -> matchingZoneStability="partial".
    const barelyOutsideCity = makeCity({
      id: "barely-outside",
      lat: 45,
      lng: exactLng + 4.0,
    });
    const barelyOutsideRes = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      samples,
      "public-role",
      barelyOutsideCity,
    );
    expect(barelyOutsideRes.band).toBe("outside");
    expect(barelyOutsideRes.matchingZoneStability).toBe("partial");
    expect(barelyOutsideRes.innerBandStability).toBe("none");
    expect(barelyOutsideRes.nominalBandStability).toBe("partial");

    // 4. Far away (+20°): outside across the entire interval -> matchingZoneStability="none".
    const farCity = makeCity({ id: "far", lat: 45, lng: exactLng + 20 });
    const farRes = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      samples,
      "public-role",
      farCity,
    );
    expect(farRes.band).toBe("outside");
    expect(farRes.matchingZoneStability).toBe("none");
    expect(farRes.innerBandStability).toBe("none");
    expect(farRes.nominalBandStability).toBe("all");

    // 5. Small ±1 min interval (~±0.25°): center city stays inside <= 1° throughout ("all").
    const tightSamples = [-1, 0, 1].map((m) =>
      shiftSnapshotByMinutes(DEMO_BIRTH_SNAPSHOT, m),
    );
    const tightCenter = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      tightSamples,
      "public-role",
      centerCity,
    );
    expect(tightCenter.innerBandStability).toBe("all");
    expect(tightCenter.matchingZoneStability).toBe("all");
    expect(tightCenter.nominalBandStability).toBe("all");

    // Outer-only stable city in tight ±1 min interval (+2.0° offset -> stays strictly in (1°, 3°])
    const outerStableCity = makeCity({
      id: "outer-stable",
      lat: 45,
      lng: exactLng + 2.0,
    });
    const outerStable = evaluateLocationForGoal(
      DEMO_BIRTH_SNAPSHOT,
      tightSamples,
      "public-role",
      outerStableCity,
    );
    expect(outerStable.band).toBe("outer");
    expect(outerStable.innerBandStability).toBe("none");
    expect(outerStable.matchingZoneStability).toBe("all");
    expect(outerStable.nominalBandStability).toBe("all");
  });

  it("filters out-of-zone cities, applies region/stableOnly/tripFilter, and ranks stable matches first", () => {
    const samples = [-8, -4, 0, 4, 8].map((m) =>
      shiftSnapshotByMinutes(DEMO_BIRTH_SNAPSHOT, m),
    );
    const exactLng = longitudeForMc(
      DEMO_BIRTH_SNAPSHOT.gmstDeg,
      DEMO_BIRTH_SNAPSHOT.meanObliquityDeg,
      DEMO_BIRTH_SNAPSHOT.sunLon,
    );

    const catalog: CatalogCityRef[] = [
      makeCity({ id: "far-eu", nameEn: "Athens", region: "Europe", lat: 38, lng: exactLng + 24 }),
      makeCity({ id: "partial-outside-eu", nameEn: "Lyon", region: "Europe", lat: 45.7, lng: exactLng + 4.0 }),
      makeCity({ id: "partial-outer-eu", nameEn: "Paris", region: "Europe", lat: 48.8, lng: exactLng + 2.4 }),
      makeCity({ id: "stable-center-af", nameEn: "Accra", region: "Africa", lat: 5.5, lng: exactLng + 0.1 }),
      makeCity({ id: "stable-center-eu", nameEn: "London", region: "Europe", lat: 51.5, lng: exactLng - 0.2 }),
    ];

    const evaluated = evaluateCatalogForGoal(
      DEMO_BIRTH_SNAPSHOT,
      samples,
      "public-role",
      catalog,
    );

    // Default recommendations exclude "far-eu" (matchingZoneStability === "none"),
    // sort stable ("all") before partial, then inner/outer/outside, then nominalSeparationDeg.
    const allRecs = buildGoalRecommendations(evaluated);
    expect(allRecs.map((c) => c.cityId)).toEqual([
      "stable-center-af",
      "stable-center-eu",
      "partial-outer-eu",
      "partial-outside-eu",
    ]);

    // Region filter
    const europeOnly = buildGoalRecommendations(evaluated, { region: "Europe" });
    expect(europeOnly.map((c) => c.cityId)).toEqual([
      "stable-center-eu",
      "partial-outer-eu",
      "partial-outside-eu",
    ]);

    // stableOnly toggle (DEC-010)
    const stableOnly = buildGoalRecommendations(evaluated, { stableOnly: true });
    expect(stableOnly.map((c) => c.cityId)).toEqual([
      "stable-center-af",
      "stable-center-eu",
    ]);

    // Trip filter prioritizes confirmed over conditional and drops ineligible/unverified
    const makeTrip = (
      status: TripEvaluationResult["status"],
      qualifies: boolean,
    ): TripEvaluationResult => ({
      status,
      qualifies,
      bestItinerary: null,
      missingData: status === "unverified" ? ["provider"] : [],
      reason: qualifies
        ? status === "confirmed"
          ? "qualifying_confirmed"
          : "qualifying_conditional"
        : "no_itineraries_found",
      checkedAtUtc: "2027-01-01T00:00:00Z",
    });

    const tripFiltered = buildGoalRecommendations(evaluated, {
      tripFilterActive: true,
      tripResultsByCityId: {
        "stable-center-af": makeTrip("conditional", true),
        "stable-center-eu": makeTrip("unverified", false),
        "partial-outer-eu": makeTrip("confirmed", true),
        "partial-outside-eu": makeTrip("ineligible", false),
      },
    });
    expect(tripFiltered.map((c) => c.cityId)).toEqual([
      "partial-outer-eu", // confirmed comes ahead of conditional
      "stable-center-af",
    ]);

    // region: "all" behaves identically to no region filter, and input array is never mutated
    const snapshotIds = evaluated.map((c) => c.cityId);
    const regionAll = buildGoalRecommendations(evaluated, { region: "all" });
    expect(regionAll.map((c) => c.cityId)).toEqual(allRecs.map((c) => c.cityId));
    expect(evaluated.map((c) => c.cityId)).toEqual(snapshotIds);
  });
});

describe("Birthday one-way trip verification rules (REQ-005, DEC-003, DEC-006, DEC-007, DEC-008)", () => {
  const NOMINAL_RETURN = "2027-06-15T10:33:35.000Z";
  const WINDOW_START = "2027-06-15T06:00:00.000Z";
  const CHECKED_AT = "2027-05-01T12:00:00.000Z";

  function makeItinerary(
    overrides: Partial<CandidateOneWayItinerary> = {},
  ): CandidateOneWayItinerary {
    return {
      id: "it-1",
      originAirport: "JFK",
      destinationAirport: "WAW",
      departureDate: "2027-06-14",
      departureLocal: "2027-06-14T14:00:00",
      departureUtc: "2027-06-14T18:00:00.000Z",
      arrivalLocal: "2027-06-15T07:00:00",
      arrivalUtc: "2027-06-15T05:00:00.000Z",
      fareAmount: 420,
      fareCurrency: "USD",
      available: true,
      carrierCode: "LO",
      stops: 0,
      ...overrides,
    };
  }

  it("marks a qualifying one-way itinerary confirmed when birth time is known (AC4, AC7)", () => {
    const res = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [
        makeItinerary({
          arrivalUtc: "2027-06-15T10:33:34.000Z", // 1 second before nominal return
          fareAmount: 500, // exact inclusive budget boundary
        }),
      ],
      checkedAtUtc: CHECKED_AT,
    });

    expect(res.status).toBe("confirmed");
    expect(res.qualifies).toBe(true);
    expect(res.bestItinerary?.id).toBe("it-1");
    expect(res.missingData).toEqual([]);
    expect(res.reason).toBe("qualifying_confirmed");
    expect(res.checkedAtUtc).toBe(CHECKED_AT);
  });

  it("classifies uncertain-birth-time arrivals strictly before window start as confirmed (AC8, DEC-007)", () => {
    const res = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: true,
      solarReturnWindowStartUtc: WINDOW_START,
      itineraries: [
        makeItinerary({ arrivalUtc: "2027-06-15T05:59:59.000Z" }),
      ],
      checkedAtUtc: CHECKED_AT,
    });

    expect(res.status).toBe("confirmed");
    expect(res.qualifies).toBe(true);
    expect(res.reason).toBe("qualifying_confirmed");
  });

  it("classifies uncertain-birth-time arrival EXACTLY AT window start as conditional (AC9, DEC-007)", () => {
    const res = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: true,
      solarReturnWindowStartUtc: WINDOW_START,
      itineraries: [makeItinerary({ arrivalUtc: WINDOW_START })],
      checkedAtUtc: CHECKED_AT,
    });

    expect(res.status).toBe("conditional");
    expect(res.qualifies).toBe(true);
    expect(res.reason).toBe("qualifying_conditional");
  });

  it("classifies uncertain-birth-time arrival inside window before nominal return as conditional (AC9, DEC-007)", () => {
    const res = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: true,
      solarReturnWindowStartUtc: WINDOW_START,
      itineraries: [
        makeItinerary({ arrivalUtc: "2027-06-15T09:15:00.000Z" }),
      ],
      checkedAtUtc: CHECKED_AT,
    });

    expect(res.status).toBe("conditional");
    expect(res.qualifies).toBe(true);
    expect(res.reason).toBe("qualifying_conditional");
  });

  it("rejects itineraries arriving EXACTLY AT or AFTER the nominal solar return (AC6, DEC-007)", () => {
    const atReturn = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [makeItinerary({ arrivalUtc: NOMINAL_RETURN })],
      checkedAtUtc: CHECKED_AT,
    });
    expect(atReturn.status).toBe("ineligible");
    expect(atReturn.qualifies).toBe(false);
    expect(atReturn.reason).toBe("arrives_at_or_after_return");

    const afterReturn = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: true,
      solarReturnWindowStartUtc: WINDOW_START,
      itineraries: [
        makeItinerary({ arrivalUtc: "2027-06-15T10:33:36.000Z" }),
      ],
      checkedAtUtc: CHECKED_AT,
    });
    expect(afterReturn.status).toBe("ineligible");
    expect(afterReturn.qualifies).toBe(false);
    expect(afterReturn.reason).toBe("arrives_at_or_after_return");
  });

  it("rejects over-budget, wrong-currency, and out-of-date-range itineraries", () => {
    const overBudget = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 400,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [makeItinerary({ fareAmount: 400.01 })],
      checkedAtUtc: CHECKED_AT,
    });
    expect(overBudget.status).toBe("ineligible");
    expect(overBudget.qualifies).toBe(false);
    expect(overBudget.reason).toBe("over_budget");

    const outsideDates = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-14",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [
        makeItinerary({
          departureDate: "2027-06-12",
          departureLocal: "2027-06-12T10:00:00",
        }),
      ],
      checkedAtUtc: CHECKED_AT,
    });
    expect(outsideDates.status).toBe("ineligible");
    expect(outsideDates.qualifies).toBe(false);
    expect(outsideDates.reason).toBe("outside_departure_range");

    const wrongCurrency = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "EUR",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [makeItinerary({ fareCurrency: "USD", fareAmount: 200 })],
      checkedAtUtc: CHECKED_AT,
    });
    expect(wrongCurrency.status).toBe("ineligible");
    expect(wrongCurrency.reason).toBe("currency_mismatch");
  });

  it("accepts a qualifying one-way itinerary even if a return leg would push total cost over budget (AC10, DEC-006)", () => {
    const res = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [
        makeItinerary({
          fareAmount: 450,
          returnLegFareAmount: 600, // 450 + 600 = 1050 > 500, ignored!
        }),
      ],
      checkedAtUtc: CHECKED_AT,
    });

    expect(res.status).toBe("confirmed");
    expect(res.qualifies).toBe(true);
    expect(res.bestItinerary?.fareAmount).toBe(450);
  });

  it("prefers a confirmed itinerary over a cheaper conditional itinerary, then lowest fare, then earliest arrival", () => {
    const cheapConditional = makeItinerary({
      id: "cheap-cond",
      fareAmount: 200,
      arrivalUtc: "2027-06-15T08:00:00.000Z", // inside window -> conditional
    });
    const pricierConfirmed = makeItinerary({
      id: "confirmed-late",
      fareAmount: 450,
      arrivalUtc: "2027-06-15T05:30:00.000Z", // before window start -> confirmed
    });
    const samePriceEarlierConfirmed = makeItinerary({
      id: "confirmed-early",
      fareAmount: 450,
      arrivalUtc: "2027-06-15T04:00:00.000Z", // same price, earlier arrival
    });

    const res = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: true,
      solarReturnWindowStartUtc: WINDOW_START,
      itineraries: [
        cheapConditional,
        pricierConfirmed,
        samePriceEarlierConfirmed,
      ],
      checkedAtUtc: CHECKED_AT,
    });

    expect(res.status).toBe("confirmed");
    expect(res.bestItinerary?.id).toBe("confirmed-early");
  });

  it("reports unverified and identifies missing provider, airport, schedule, or fare data (AC5, AC12, DEC-003, DEC-008)", () => {
    // Missing flight provider credentials (DEC-008)
    const noProvider = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [],
      providerMissingData: ["provider", "provider"],
      checkedAtUtc: CHECKED_AT,
    });
    expect(noProvider.status).toBe("unverified");
    expect(noProvider.qualifies).toBe(false);
    expect(noProvider.missingData).toEqual(["provider"]);
    expect(noProvider.reason).toBe("missing_provider");

    // Missing origin/destination airports
    const noAirport = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [],
      providerMissingData: ["destination_airport"],
      checkedAtUtc: CHECKED_AT,
    });
    expect(noAirport.status).toBe("unverified");
    expect(noAirport.missingData).toEqual(["destination_airport"]);
    expect(noAirport.reason).toBe("missing_destination_airport");

    // Missing schedule on candidate itinerary
    const noSchedule = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [
        makeItinerary({ arrivalUtc: null, departureDate: null, departureLocal: null, departureUtc: null }),
      ],
      checkedAtUtc: CHECKED_AT,
    });
    expect(noSchedule.status).toBe("unverified");
    expect(noSchedule.missingData).toEqual(["schedule"]);
    expect(noSchedule.reason).toBe("incomplete_itinerary_data");

    // Missing / unavailable fare on candidate itinerary
    const noFare = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [
        makeItinerary({ available: false, fareAmount: null }),
      ],
      checkedAtUtc: CHECKED_AT,
    });
    expect(noFare.status).toBe("unverified");
    expect(noFare.missingData).toEqual(["fare"]);
    expect(noFare.reason).toBe("incomplete_itinerary_data");

    // Split evidence across two different itineraries MUST NOT combine (DEC-003 / AC5)
    const splitEvidence = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [
        makeItinerary({ id: "sched-only", fareAmount: null, available: false }),
        makeItinerary({ id: "fare-only", arrivalUtc: null, fareAmount: 199, available: true }),
      ],
      checkedAtUtc: CHECKED_AT,
    });
    expect(splitEvidence.status).toBe("unverified");
    expect(splitEvidence.qualifies).toBe(false);
    expect(splitEvidence.missingData).toEqual(["schedule", "fare"]);

    // Missing origin airport
    const noOrigin = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [],
      providerMissingData: ["origin_airport"],
      checkedAtUtc: CHECKED_AT,
    });
    expect(noOrigin.status).toBe("unverified");
    expect(noOrigin.reason).toBe("missing_origin_airport");
  });

  it("handles empty itineraries, inclusive date edges, departureLocal/Utc fallback, and mixed complete+incomplete candidates", () => {
    const empty = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [],
      checkedAtUtc: CHECKED_AT,
    });
    expect(empty.status).toBe("ineligible");
    expect(empty.reason).toBe("no_itineraries_found");

    // Derives departure date from departureLocal when departureDate is omitted, on inclusive edges
    const edgeFrom = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: false,
      itineraries: [
        makeItinerary({
          departureDate: null,
          departureLocal: "2027-06-13T00:05:00",
        }),
      ],
      checkedAtUtc: CHECKED_AT,
    });
    expect(edgeFrom.status).toBe("confirmed");

    // Derives departure date from departureUtc when both departureDate and departureLocal are omitted
    const edgeTo = evaluateOneWayItineraries({
      departureDateFrom: "2027-06-13",
      departureDateTo: "2027-06-15",
      maxBudget: 500,
      currency: "USD",
      nominalSolarReturnUtc: NOMINAL_RETURN,
      isBirthTimeUncertain: true,
      solarReturnWindowStartUtc: null, // uncertain without explicit window start -> conditional
      itineraries: [
        makeItinerary({
          id: "incomplete-first",
          fareAmount: null,
          available: false,
        }),
        makeItinerary({
          id: "valid-second",
          departureDate: null,
          departureLocal: null,
          departureUtc: "2027-06-15T01:00:00.000Z",
          arrivalUtc: "2027-06-15T05:00:00.000Z",
        }),
      ],
      checkedAtUtc: CHECKED_AT,
    });
    expect(edgeTo.status).toBe("conditional");
    expect(edgeTo.qualifies).toBe(true);
    expect(edgeTo.bestItinerary?.id).toBe("valid-second");
  });
});

describe("locale-aware local date/time formatting (REQ-002, REQ-005)", () => {
  it("formats UTC instants in the destination time zone for English and Russian", () => {
    const enWarsaw = formatLocalDateTime(
      "2027-06-15T10:33:35.000Z",
      "Europe/Warsaw",
      "en",
    );
    expect(enWarsaw).toContain("2027");
    expect(enWarsaw).toContain("12:33");

    const ruWarsaw = formatLocalDateTime(
      "2027-06-15T10:33:35.000Z",
      "Europe/Warsaw",
      "ru",
    );
    expect(ruWarsaw).toContain("2027");
    expect(ruWarsaw).toContain("12:33");

    const enTokyo = formatLocalDateTime(
      "2027-06-15T10:33:35.000Z",
      "Asia/Tokyo",
      "en",
    );
    expect(enTokyo).toContain("19:33");
  });

  it("falls back safely to UTC when an invalid IANA time zone is supplied", () => {
    const fallback = formatLocalDateTime(
      "2027-06-15T10:33:35.000Z",
      "Mars/Olympus_Mons",
      "en",
    );
    expect(fallback).toContain("10:33");
    expect(fallback).toContain("UTC");

    // Invalid date string returns original string safely
    expect(formatLocalDateTime("not-a-date", "UTC", "en")).toBe("not-a-date");
  });
});
