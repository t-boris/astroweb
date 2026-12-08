import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { constants } from "sweph";
import { createFakeFirestore, type FakeFirestore } from "./helpers/fakeFirestore";

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeFirestore,
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => h.fake.db,
  FieldValue: { serverTimestamp: () => "TS" },
}));

import { calcPlanetPosition, computeHouseCusps } from "../astro/ephemeris";
import {
  computeDestinationMapForBirth,
  computeSkySnapshot,
  dateTimeToJd,
  DestinationMapValidationError,
  findSolarReturnJd,
  jdToUtcIso,
} from "../astro/destinationMap";
import * as destinationMapApi from "../api/destinationMap";
import { getDestinationMap } from "../api/destinationMap";
import type { Profile } from "../types";
import {
  DESTINATION_GOALS,
  evaluateLocationForGoal,
  findWorldCityById,
  normalizeLongitudeDeg,
  shortestAngularSeparation,
  signedAngularDelta,
} from "../vendor/chart-core";
import { DateTime } from "luxon";

type Callable = { run: (req: unknown) => Promise<unknown> };
const callFn = (fn: unknown, data: Record<string, unknown>, uid: string | null = null) =>
  (fn as Callable).run({
    data,
    auth: uid ? { uid } : undefined,
    rawRequest: { headers: {} },
  });

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: "prof-1",
    ownerDeviceId: "dev-1",
    ownerUid: "uid-1",
    name: "Test User",
    birthDate: "1990-06-15",
    birthTime: "12:00",
    timeUnknown: false,
    birthPlace: "London, UK",
    lat: 51.5074,
    lng: -0.1278,
    timezone: "UTC",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  h.fake = createFakeFirestore();
});

// ---------------------------------------------------------------------------
// 1. Astronomy & Swiss Ephemeris Calculation Tests
// ---------------------------------------------------------------------------

describe("destinationMap astronomy engine (sweph)", () => {
  it("matches REQ-003 AC6 demo values: Relocation London ~0.20° and Birthday 2027 Warsaw ~0.65°", () => {
    const london = findWorldCityById("london-gb")!;
    const warsaw = findWorldCityById("warsaw-pl")!;
    expect(london).not.toBeNull();
    expect(warsaw).not.toBeNull();

    // Relocation mode demo
    const reloc = computeDestinationMapForBirth({
      demo: true,
      mode: "relocation",
    });
    expect(reloc.isDemo).toBe(true);
    expect(reloc.mode).toBe("relocation");
    expect(reloc.year).toBeNull();
    expect(reloc.unavailableReason).toBeNull();
    expect(reloc.nominalBirthUtc).toBe("1990-06-15T12:00:00.000Z");
    expect(reloc.nominalCalculationUtc).toBe("1990-06-15T12:00:00.000Z");
    expect(reloc.solarReturnWindowStartUtc).toBeNull();
    expect(reloc.solarReturnWindowEndUtc).toBeNull();
    expect(reloc.isBirthTimeUncertain).toBe(false);
    expect(reloc.currentCity).toBeNull();
    expect(reloc.nominalSnapshot).not.toBeNull();
    expect(reloc.sampleSnapshots).toHaveLength(1);

    const londonEval = evaluateLocationForGoal(
      reloc.nominalSnapshot!,
      reloc.sampleSnapshots,
      "public-role",
      london,
    );
    expect(londonEval.band).toBe("inner");
    expect(londonEval.nominalSeparationDeg).toBeLessThan(0.25);
    expect(londonEval.nominalSeparationDeg).toBeGreaterThan(0.15);

    // Birthday mode demo (defaults to year 2027)
    const bday = computeDestinationMapForBirth({
      demo: true,
      mode: "birthday",
    });
    expect(bday.isDemo).toBe(true);
    expect(bday.mode).toBe("birthday");
    expect(bday.year).toBe(2027);
    expect(bday.unavailableReason).toBeNull();
    expect(bday.nominalBirthUtc).toBe("1990-06-15T12:00:00.000Z");
    expect(bday.nominalCalculationUtc).toMatch(/^2027-06-1[456]T/);
    expect(bday.solarReturnWindowStartUtc).toBeNull();
    expect(bday.solarReturnWindowEndUtc).toBeNull();
    expect(bday.nominalSnapshot).not.toBeNull();

    // Natal Sun longitude must match Solar Return Sun longitude to < 1e-8°
    expect(
      Math.abs(
        signedAngularDelta(reloc.nominalSnapshot!.sunLon, bday.nominalSnapshot!.sunLon),
      ),
    ).toBeLessThan(1e-8);

    const warsawEval = evaluateLocationForGoal(
      bday.nominalSnapshot!,
      bday.sampleSnapshots,
      "public-role",
      warsaw,
    );
    expect(warsawEval.band).toBe("inner");
    expect(warsawEval.nominalSeparationDeg).toBeGreaterThanOrEqual(0.6);
    expect(warsawEval.nominalSeparationDeg).toBeLessThanOrEqual(0.7);
  });

  it("cross-checks evaluateLocationForGoal against direct sweph computeHouseCusps (< 1e-9°) across cities and all 3 goals", () => {
    const cityIds = [
      "london-gb",
      "warsaw-pl",
      "tokyo-jp",
      "new-york-us",
      "sydney-au",
      "buenos-aires-ar",
      "reykjavik-is",
      "cape-town-za",
      "honolulu-us",
    ];
    const cities = cityIds.map((id) => findWorldCityById(id)!);

    for (const mode of ["relocation", "birthday"] as const) {
      const resp = computeDestinationMapForBirth({
        demo: true,
        mode,
        year: mode === "birthday" ? 2027 : undefined,
      });
      const snapshot = resp.nominalSnapshot!;
      const jd = snapshot.jd;

      const swephSun = calcPlanetPosition(jd, constants.SE_SUN).longitude;
      const swephVenus = calcPlanetPosition(jd, constants.SE_VENUS).longitude;
      const swephMoon = calcPlanetPosition(jd, constants.SE_MOON).longitude;

      for (const city of cities) {
        const directHouses = computeHouseCusps(jd, city.lat, city.lng, "W");
        const directMc = normalizeLongitudeDeg(directHouses.mc);
        const directIc = normalizeLongitudeDeg(directHouses.mc + 180);
        const directDsc = normalizeLongitudeDeg(directHouses.ascendant + 180);

        for (const goal of DESTINATION_GOALS) {
          const evaluated = evaluateLocationForGoal(snapshot, resp.sampleSnapshots, goal, city);
          const expectedPlanet =
            goal === "public-role"
              ? swephSun
              : goal === "partnership"
                ? swephVenus
                : swephMoon;
          const expectedAngle =
            goal === "public-role"
              ? directMc
              : goal === "partnership"
                ? directDsc
                : directIc;
          const expectedSep = shortestAngularSeparation(expectedPlanet, expectedAngle);

          expect(Math.abs(evaluated.nominalSeparationDeg - expectedSep)).toBeLessThan(1e-9);
          expect(
            Math.abs(signedAngularDelta(evaluated.localAngleLon, expectedAngle)),
          ).toBeLessThan(1e-9);
        }
      }
    }
  });

  it("solves solar return accurately for Feb 29, vernal equinox 0° wrap, and Jan 1 / Dec 31 boundaries", () => {
    const cases: Array<{ iso: string; targetYear: number; month: number; day: number }> = [
      { iso: "1992-02-29T12:00:00Z", targetYear: 2027, month: 2, day: 29 },
      { iso: "1992-02-29T12:00:00Z", targetYear: 2028, month: 2, day: 29 },
      { iso: "1990-03-21T00:05:00Z", targetYear: 2027, month: 3, day: 21 },
      { iso: "1990-01-01T12:00:00Z", targetYear: 2027, month: 1, day: 1 },
      { iso: "1990-12-31T12:00:00Z", targetYear: 2027, month: 12, day: 31 },
    ];

    for (const c of cases) {
      const birthJd = dateTimeToJd(DateTime.fromISO(c.iso, { zone: "utc" }));
      const natalSunLon = calcPlanetPosition(birthJd, constants.SE_SUN).longitude;
      const srJd = findSolarReturnJd(natalSunLon, c.targetYear, c.month, c.day);
      const srSunLon = calcPlanetPosition(srJd, constants.SE_SUN).longitude;
      const srIso = jdToUtcIso(srJd);

      expect(Math.abs(signedAngularDelta(natalSunLon, srSunLon))).toBeLessThan(1e-8);
      expect(srIso.startsWith(`${c.targetYear}-`)).toBe(true);
    }
  });

  it("keeps nominalCalculationUtc fixed across cities while updating when Birthday year changes", () => {
    const profile = makeProfile({
      birthDate: "1988-09-22",
      birthTime: "15:30",
      timezone: "Europe/Berlin",
    });

    const bday2026 = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2026,
      birthTimeInterval: { kind: "symmetric", halfWidthMinutes: 20 },
    });
    const bday2027 = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2027,
      birthTimeInterval: { kind: "symmetric", halfWidthMinutes: 20 },
    });

    // Evaluating different cities uses the same fixed calculation instant
    const london = findWorldCityById("london-gb")!;
    const tokyo = findWorldCityById("tokyo-jp")!;
    const rLondon = evaluateLocationForGoal(
      bday2027.nominalSnapshot!,
      bday2027.sampleSnapshots,
      "public-role",
      london,
    );
    const rTokyo = evaluateLocationForGoal(
      bday2027.nominalSnapshot!,
      bday2027.sampleSnapshots,
      "public-role",
      tokyo,
    );
    expect(rLondon.planetLon).toBe(rTokyo.planetLon);
    expect(bday2027.nominalCalculationUtc).toBe(bday2027.nominalSnapshot!.utc);

    // Changing year changes nominalCalculationUtc, window bounds, and sky snapshots
    expect(bday2026.nominalCalculationUtc).not.toBe(bday2027.nominalCalculationUtc);
    expect(bday2026.solarReturnWindowStartUtc).not.toBe(bday2027.solarReturnWindowStartUtc);
    expect(bday2026.solarReturnWindowEndUtc).not.toBe(bday2027.solarReturnWindowEndUtc);
    expect(bday2026.nominalSnapshot!.jd).not.toBe(bday2027.nominalSnapshot!.jd);
    expect(bday2026.nominalCalculationUtc).toMatch(/^2026-09-/);
    expect(bday2027.nominalCalculationUtc).toMatch(/^2027-09-/);
  });

  it("handles unknown birth time without interval vs with custom 10:00-12:00 interval (DEC-009)", () => {
    const profile = makeProfile({
      birthDate: "1990-06-15",
      birthTime: null,
      timeUnknown: true,
      timezone: "Europe/Berlin",
      currentPlace: "Warsaw, Poland",
      currentLat: 52.2297,
      currentLng: 21.0122,
    });

    // Without interval -> unavailable
    const unavailable = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2027,
    });
    expect(unavailable.unavailableReason).toBe("unknown_birth_time_no_interval");
    expect(unavailable.nominalSnapshot).toBeNull();
    expect(unavailable.sampleSnapshots).toEqual([]);
    expect(unavailable.nominalBirthUtc).toBeNull();
    expect(unavailable.nominalCalculationUtc).toBeNull();
    expect(unavailable.solarReturnWindowStartUtc).toBeNull();
    expect(unavailable.solarReturnWindowEndUtc).toBeNull();
    expect(unavailable.birthDate).toBe("1990-06-15");
    expect(unavailable.birthTimezone).toBe("Europe/Berlin");
    expect(unavailable.profileTimeUnknown).toBe(true);
    expect(unavailable.currentCity).toEqual({
      name: "Warsaw, Poland",
      lat: 52.2297,
      lng: 21.0122,
      timezone: "Europe/Warsaw",
      iata: "WAW",
      matchedCatalogCityId: "warsaw-pl",
    });

    // With custom interval 10:00–12:00 -> midpoint 11:00, 13 sample snapshots, non-empty SR window
    const withCustom = computeDestinationMapForBirth({
      profile,
      mode: "birthday",
      year: 2027,
      birthTimeInterval: { kind: "custom", startTime: "10:00", endTime: "12:00" },
    });
    expect(withCustom.unavailableReason).toBeNull();
    expect(withCustom.profileTimeUnknown).toBe(true);
    expect(withCustom.isBirthTimeUncertain).toBe(true);
    expect(withCustom.nominalBirthLocalTime).toBe("11:00");
    expect(withCustom.birthIntervalStartLocal).toBe("10:00");
    expect(withCustom.birthIntervalEndLocal).toBe("12:00");
    expect(withCustom.uncertaintyHalfMinutes).toBe(60);
    // Europe/Berlin in June is CEST (UTC+2), so 11:00 local = 09:00 UTC
    expect(withCustom.nominalBirthUtc).toBe("1990-06-15T09:00:00.000Z");
    expect(withCustom.birthIntervalStartUtc).toBe("1990-06-15T08:00:00.000Z");
    expect(withCustom.birthIntervalEndUtc).toBe("1990-06-15T10:00:00.000Z");
    expect(withCustom.sampleSnapshots).toHaveLength(13);
    expect(withCustom.nominalSnapshot).not.toBeNull();
    expect(withCustom.solarReturnWindowStartUtc).not.toBeNull();
    expect(withCustom.solarReturnWindowEndUtc).not.toBeNull();
    expect(Date.parse(withCustom.solarReturnWindowStartUtc!)).toBeLessThan(
      Date.parse(withCustom.nominalCalculationUtc!),
    );
    expect(Date.parse(withCustom.nominalCalculationUtc!)).toBeLessThan(
      Date.parse(withCustom.solarReturnWindowEndUtc!),
    );

    // Samples strictly sorted ascending
    for (let i = 1; i < withCustom.sampleSnapshots.length; i++) {
      expect(withCustom.sampleSnapshots[i].jd).toBeGreaterThan(
        withCustom.sampleSnapshots[i - 1].jd,
      );
    }

    // Degenerate custom interval start === end treated as exact
    const exactCustom = computeDestinationMapForBirth({
      profile,
      mode: "relocation",
      birthTimeInterval: { kind: "custom", startTime: "11:00", endTime: "11:00" },
    });
    expect(exactCustom.isBirthTimeUncertain).toBe(false);
    expect(exactCustom.sampleSnapshots).toHaveLength(1);
    expect(exactCustom.nominalBirthLocalTime).toBe("11:00");
  });

  it("defaults to ±birthEstimate.timeAccuracyMinutes when omitted and resolves currentCity", () => {
    const profile = makeProfile({
      birthDate: "1990-06-15",
      birthTime: "12:00",
      timezone: "UTC",
      birthEstimate: { source: "chart_image", timeAccuracyMinutes: 12 },
      currentPlace: "London",
      currentLat: 51.51,
      currentLng: -0.13,
    });

    const resp = computeDestinationMapForBirth({
      profile,
      mode: "relocation",
    });

    expect(resp.isBirthTimeUncertain).toBe(true);
    expect(resp.uncertaintyHalfMinutes).toBe(12);
    expect(resp.profileEstimatedHalfMinutes).toBe(12);
    expect(resp.birthIntervalStartUtc).toBe("1990-06-15T11:48:00.000Z");
    expect(resp.birthIntervalEndUtc).toBe("1990-06-15T12:12:00.000Z");
    expect(resp.sampleSnapshots).toHaveLength(13);
    expect(resp.currentCity).toEqual({
      name: "London",
      lat: 51.51,
      lng: -0.13,
      timezone: "Europe/London",
      iata: "LON",
      matchedCatalogCityId: "london-gb",
    });

    // Explicit exact override clears uncertainty
    const exactOverride = computeDestinationMapForBirth({
      profile,
      mode: "relocation",
      birthTimeInterval: { kind: "exact" },
    });
    expect(exactOverride.isBirthTimeUncertain).toBe(false);
    expect(exactOverride.uncertaintyHalfMinutes).toBe(0);
    expect(exactOverride.profileEstimatedHalfMinutes).toBe(12);
    expect(exactOverride.sampleSnapshots).toHaveLength(1);

    // Remote currentPlace (> 80 km from any catalog city) still resolves timezone, with null iata/catalog match
    const remoteResp = computeDestinationMapForBirth({
      profile: makeProfile({
        currentPlace: "Bozeman, MT",
        currentLat: 45.677,
        currentLng: -111.0429,
      }),
      mode: "relocation",
    });
    expect(remoteResp.currentCity).toEqual({
      name: "Bozeman, MT",
      lat: 45.677,
      lng: -111.0429,
      timezone: "America/Denver",
      iata: null,
      matchedCatalogCityId: null,
    });
  });

  it("rejects invalid mode, year, and birthTimeInterval values", () => {
    const profile = makeProfile();

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "birthday",
        year: 1850,
      }),
    ).toThrow(DestinationMapValidationError);

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "relocation",
        birthTimeInterval: { kind: "symmetric", halfWidthMinutes: 800 },
      }),
    ).toThrow(DestinationMapValidationError);

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "relocation",
        birthTimeInterval: { kind: "custom", startTime: "15:00", endTime: "10:00" },
      }),
    ).toThrow(DestinationMapValidationError);

    expect(() =>
      computeDestinationMapForBirth({
        profile,
        mode: "relocation",
        birthTimeInterval: { kind: "custom", startTime: "25:00", endTime: "25:30" },
      }),
    ).toThrow(DestinationMapValidationError);

    // Sanity check computeSkySnapshot UTC conversion round-trip
    const snap = computeSkySnapshot(dateTimeToJd(DateTime.fromISO("1990-06-15T12:00:00Z")));
    expect(snap.utc).toBe("1990-06-15T12:00:00.000Z");
  });
});

// ---------------------------------------------------------------------------
// 2. Cloud Function Callable & Ownership Tests
// ---------------------------------------------------------------------------

describe("getDestinationMap callable", () => {
  beforeEach(() => {
    h.fake.seed("profiles", "p-owned", {
      ownerUid: "u-owner",
      ownerDeviceId: "d-owner",
      name: "Owner Profile",
      birthDate: "1990-06-15",
      birthTime: "12:00",
      timeUnknown: false,
      birthPlace: "London",
      lat: 51.5074,
      lng: -0.1278,
      timezone: "UTC",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    h.fake.seed("profiles", "p-anon", {
      ownerDeviceId: "d-anon",
      name: "Anon Profile",
      birthDate: "1990-06-15",
      birthTime: "12:00",
      timeUnknown: false,
      birthPlace: "London",
      lat: 51.5074,
      lng: -0.1278,
      timezone: "UTC",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("allows demo=true without profileId or auth", async () => {
    const mapRes = (await callFn(getDestinationMap, {
      demo: true,
      mode: "relocation",
    })) as { isDemo: boolean; nominalCalculationUtc: string };
    expect(mapRes.isDemo).toBe(true);
    expect(mapRes.nominalCalculationUtc).toBe("1990-06-15T12:00:00.000Z");
  });

  it("enforces ownership and not-found checks on getDestinationMap", async () => {
    // Missing profile -> not-found
    await expect(
      callFn(getDestinationMap, { profileId: "does-not-exist", mode: "relocation" }, "u-owner"),
    ).rejects.toMatchObject({ code: "not-found" });

    // Wrong uid -> permission-denied
    await expect(
      callFn(getDestinationMap, { profileId: "p-owned", mode: "relocation" }, "u-other"),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Claimed profile accessed by deviceId only -> permission-denied
    await expect(
      callFn(
        getDestinationMap,
        { profileId: "p-owned", ownerDeviceId: "d-owner", mode: "relocation" },
        null,
      ),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Correct owner uid -> succeeds
    const ownedRes = (await callFn(
      getDestinationMap,
      { profileId: "p-owned", mode: "birthday", year: 2027 },
      "u-owner",
    )) as { isDemo: boolean; year: number; nominalSnapshot: unknown };
    expect(ownedRes.isDemo).toBe(false);
    expect(ownedRes.year).toBe(2027);
    expect(ownedRes.nominalSnapshot).not.toBeNull();

    // Unclaimed profile accessed by matching deviceId -> succeeds
    const anonRes = (await callFn(
      getDestinationMap,
      { profileId: "p-anon", ownerDeviceId: "d-anon", mode: "relocation" },
      null,
    )) as { isDemo: boolean; nominalSnapshot: unknown };
    expect(anonRes.isDemo).toBe(false);
    expect(anonRes.nominalSnapshot).not.toBeNull();

    // Invalid mode -> invalid-argument
    await expect(
      callFn(getDestinationMap, { profileId: "p-owned", mode: "bogus" }, "u-owner"),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // Missing profileId when not demo -> invalid-argument
    await expect(
      callFn(getDestinationMap, { mode: "relocation" }, "u-owner"),
    ).rejects.toMatchObject({ code: "invalid-argument" });
  });
});

// ---------------------------------------------------------------------------
// 3. No Ticket Search (remove-ticket-search REQ-006)
// ---------------------------------------------------------------------------

describe("no ticket search on the server (remove-ticket-search REQ-006)", () => {
  const SRC = resolve(__dirname, "..");

  /** Names exported by `functions/src/index.ts`, which is the list of deployed functions. */
  function indexExports(): string[] {
    const index = readFileSync(join(SRC, "index.ts"), "utf-8");
    return [...index.matchAll(/export\s*\{([^}]*)\}\s*from/g)].flatMap((m) =>
      m[1].split(",").map((name) => name.trim()).filter(Boolean),
    );
  }

  /** Every TypeScript source of the functions except the tests. */
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(full);
      return entry.name.endsWith(".ts") ? [full] : [];
    });
  }

  it("deploys getDestinationMap and no verifyDestinationTrips callable", () => {
    const exported = indexExports();
    expect(exported).toContain("getDestinationMap");
    expect(exported).toContain("getJournal");
    expect(exported).not.toContain("verifyDestinationTrips");
    expect(Object.keys(destinationMapApi)).toEqual(["getDestinationMap"]);
  });

  it("has no flight-provider client and binds no flight-provider secret", () => {
    expect(existsSync(join(SRC, "services", "amadeusTrips.ts"))).toBe(false);
    const offenders = sourceFiles(SRC).filter((file) =>
      /amadeus|verifyDestinationTrips|flight-offers/i.test(readFileSync(file, "utf-8")),
    );
    expect(offenders).toEqual([]);
  });
});
