import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import {
  DEFAULT_ASPECT_TYPES,
  MUSIC_BACKGROUND_IDS,
  ZODIAC_GLYPHS,
  buildDuetScore,
  splitLongitude,
  suggestedBackground,
  wheelRotation,
} from "@astroweb/chart-core";
import {
  canStartDuet,
  compatiblePartnerProfiles,
  defaultDuetPair,
  eligibleSavedProfiles,
  isValidDuetPair,
  profileToPartnerFields,
  resolveDistinctPartnerSelection,
} from "@/components/chart/duetSelection";
import { ChartDuetSection } from "@/components/chart/ChartDuetSection";
import { RelationshipView } from "@/components/chart/RelationshipView";
import { RAW_KEY, charts, initI18n, tagsWith, textOf } from "./tablesTestSupport";
import type { Profile } from "@/types";

vi.mock("@/lib/firebase", () => ({
  app: {},
  db: {},
  functions: {},
  auth: { currentUser: null },
}));

vi.mock("firebase/auth", () => ({
  onAuthStateChanged: () => () => {},
}));

// Static renders never encode: the MP3 work is replaced, the file names stay the engine's own.
vi.mock("@/lib/chartAudioMp3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chartAudioMp3")>()),
  downloadChartMusic: vi.fn(),
  shareOrDownloadChartMusic: vi.fn(),
}));

// Pigeon Maps in PlaceSearch requires browser APIs; mock PlaceSearch cleanly for SSR markup checks.
vi.mock("@/components/PlaceSearch", () => ({
  default: ({ initialValue }: { initialValue?: string }) => (
    <input data-place-search value={initialValue ?? ""} readOnly />
  ),
}));

const DUET_RAW_KEY = /\b(chartMusic|ai\.chooseSavedProfile|signs)\.[A-Za-z0-9_.-]+/;

/** Any wording of the former 15-second preview or opening excerpt (DEC-005, superseded by DEC-009). */
const FIFTEEN_SECOND_TEXT = /\b15\s?s\b|15[-\s]sec|0:15|excerpt|preview/i;

/** The duet's attachment is an MP3 now (chart music DEC-005): no WAV wording may remain. */
const WAV_TEXT = /\bwav\b|\.wav|audio\/wav|DUET_AUDIO_FILENAME|shareOrDownloadDuetAudio/i;

function makeProfile(id: string, overrides: Partial<Profile> = {}): Profile {
  return {
    id,
    ownerDeviceId: "dev-1",
    name: `Profile ${id}`,
    birthDate: "1995-05-15",
    birthTime: "10:30",
    timeUnknown: false,
    birthPlace: "London, UK",
    lat: 51.5074,
    lng: -0.1278,
    timezone: "Europe/London",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const PROFILE_A = makeProfile("p-a", {
  name: "Alice",
  birthDate: "2002-03-30",
  birthTime: "03:30",
  birthPlace: "Cape Town, ZA",
  lat: -33.9249,
  lng: 18.4241,
  timezone: "Africa/Johannesburg",
});

const PROFILE_B = makeProfile("p-b", {
  name: "Bob",
  birthDate: "1999-09-25",
  birthTime: "07:24",
  birthPlace: "Riyadh, SA",
  lat: 24.7136,
  lng: 46.6753,
  timezone: "Asia/Riyadh",
});

const PROFILE_C = makeProfile("p-c", {
  name: "Clara",
  birthDate: "1990-06-15",
  birthTime: null,
  timeUnknown: true,
  birthPlace: "Paris, FR",
  lat: 48.8566,
  lng: 2.3522,
  timezone: "Europe/Paris",
});

const PROFILE_ARCHIVED = makeProfile("p-archived", {
  name: "Archived User",
  archived: true,
});

function renderInRouter(element: ReactElement): string {
  return renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);
}

function tagForAttr(html: string, element: string, attrName: string): string | null {
  const match = html.match(new RegExp(`<${element}\\b[^>]*\\b${attrName}(?:="[^"]*")?[^>]*>`));
  return match ? match[0] : null;
}

function isDisabledTag(tag: string): boolean {
  const withoutQuotedValues = tag.replace(/="[^"]*"/g, '=""');
  return /\sdisabled(?:="")?(?=[\s>])/.test(withoutQuotedValues);
}

beforeAll(async () => {
  await initI18n("en");
});

describe("duetSelection pure helpers (REQ-002, DEC-003, DEC-006)", () => {
  it("excludes archived profiles and deduplicates by id", () => {
    const result = eligibleSavedProfiles([PROFILE_A, PROFILE_ARCHIVED, PROFILE_B, PROFILE_A]);
    expect(result.map((p) => p.id)).toEqual(["p-a", "p-b"]);
  });

  it("canStartDuet requires at least two distinct non-archived saved profiles", () => {
    expect(canStartDuet([])).toBe(false);
    expect(canStartDuet([PROFILE_A])).toBe(false);
    expect(canStartDuet([PROFILE_A, PROFILE_ARCHIVED])).toBe(false);
    expect(canStartDuet([PROFILE_A, PROFILE_A])).toBe(false);
    expect(canStartDuet([PROFILE_A, PROFILE_B])).toBe(true);
    expect(canStartDuet([PROFILE_A, PROFILE_ARCHIVED, PROFILE_B, PROFILE_C])).toBe(true);
  });

  it("defaultDuetPair picks currentProfile as A and the first distinct eligible profile as B", () => {
    expect(defaultDuetPair([], "p-a")).toEqual({ profileAId: null, profileBId: null });
    expect(defaultDuetPair([PROFILE_A], "p-a")).toEqual({ profileAId: "p-a", profileBId: null });
    expect(defaultDuetPair([PROFILE_A, PROFILE_ARCHIVED], "p-a")).toEqual({
      profileAId: "p-a",
      profileBId: null,
    });
    expect(defaultDuetPair([PROFILE_A, PROFILE_B, PROFILE_C], "p-b")).toEqual({
      profileAId: "p-b",
      profileBId: "p-a",
    });
    // Falls back to first eligible profile if currentProfile is archived or missing.
    expect(defaultDuetPair([PROFILE_ARCHIVED, PROFILE_B, PROFILE_C], "p-archived")).toEqual({
      profileAId: "p-b",
      profileBId: "p-c",
    });
  });

  it("isValidDuetPair forbids duplicates, archived profiles, and inaccessible IDs", () => {
    const profiles = [PROFILE_A, PROFILE_B, PROFILE_ARCHIVED];
    expect(isValidDuetPair(profiles, "p-a", "p-b")).toBe(true);
    expect(isValidDuetPair(profiles, "p-b", "p-a")).toBe(true);
    expect(isValidDuetPair(profiles, "p-a", "p-a")).toBe(false);
    expect(isValidDuetPair(profiles, "p-a", "p-archived")).toBe(false);
    expect(isValidDuetPair(profiles, "p-a", "unknown-id")).toBe(false);
    expect(isValidDuetPair(profiles, "p-a", null)).toBe(false);
    expect(isValidDuetPair(profiles, null, "p-b")).toBe(false);
  });

  it("resolveDistinctPartnerSelection swaps cleanly when choosing the other slot's profile", () => {
    const profiles = [PROFILE_A, PROFILE_B, PROFILE_C, PROFILE_ARCHIVED];

    // Choosing B's profile in slot A swaps A and B cleanly.
    expect(resolveDistinctPartnerSelection(profiles, "A", "p-b", "p-a", "p-b")).toEqual({
      profileAId: "p-b",
      profileBId: "p-a",
    });

    // Choosing A's profile in slot B swaps A and B cleanly.
    expect(resolveDistinctPartnerSelection(profiles, "B", "p-a", "p-a", "p-b")).toEqual({
      profileAId: "p-b",
      profileBId: "p-a",
    });

    // Choosing a third distinct profile updates only the chosen slot.
    expect(resolveDistinctPartnerSelection(profiles, "B", "p-c", "p-a", "p-b")).toEqual({
      profileAId: "p-a",
      profileBId: "p-c",
    });

    // Rejects archived or unknown IDs without mutating a valid pair.
    expect(resolveDistinctPartnerSelection(profiles, "A", "p-archived", "p-a", "p-b")).toEqual({
      profileAId: "p-a",
      profileBId: "p-b",
    });
    expect(resolveDistinctPartnerSelection(profiles, "B", "not-found", "p-a", "p-b")).toEqual({
      profileAId: "p-a",
      profileBId: "p-b",
    });

    // Never duplicates when fewer than 2 eligible profiles exist.
    expect(resolveDistinctPartnerSelection([PROFILE_A], "B", "p-a", "p-a", null)).toEqual({
      profileAId: "p-a",
      profileBId: null,
    });
  });

  it("compatiblePartnerProfiles excludes archived profiles and currentProfileId (DEC-006)", () => {
    const partners = compatiblePartnerProfiles(
      [PROFILE_A, PROFILE_B, PROFILE_C, PROFILE_ARCHIVED],
      "p-a",
    );
    expect(partners.map((p) => p.id)).toEqual(["p-b", "p-c"]);
  });

  it("profileToPartnerFields maps known and unknown birth times cleanly (DEC-006)", () => {
    expect(profileToPartnerFields(PROFILE_B)).toEqual({
      name: "Bob",
      birthDate: "1999-09-25",
      birthTime: "07:24",
      timeUnknown: false,
      birthPlace: "Riyadh, SA",
      lat: 24.7136,
      lng: 46.6753,
    });

    expect(profileToPartnerFields(PROFILE_C)).toEqual({
      name: "Clara",
      birthDate: "1990-06-15",
      birthTime: "",
      timeUnknown: true,
      birthPlace: "Paris, FR",
      lat: 48.8566,
      lng: 2.3522,
    });

    // Handles a profile with birthTime: null even if timeUnknown flag were false.
    const nullTimeProfile = makeProfile("p-null", { birthTime: null, timeUnknown: false });
    expect(profileToPartnerFields(nullTimeProfile).timeUnknown).toBe(true);
    expect(profileToPartnerFields(nullTimeProfile).birthTime).toBe("");
  });
});

describe("ChartDuetSection SSR markup (REQ-002, DEC-002..DEC-005, DEC-008)", () => {
  it("prompts to create a second profile and disables duet actions when fewer than 2 eligible profiles exist", () => {
    const html = renderInRouter(
      <ChartDuetSection
        currentProfile={PROFILE_A}
        currentChart={charts.A}
        ownerDeviceId="dev-1"
        houseSystem="koch"
        initialProfiles={[PROFILE_A, PROFILE_ARCHIVED]}
      />,
    );

    expect(html).toContain("data-duet-need-second-profile");
    expect(html).toContain('href="/profile/new"');
    expect(html).toContain("data-duet-create-profile");
    expect(html).not.toContain('data-duet-ring="A"');
    expect(html).not.toContain('data-duet-ring="B"');

    // No manual birth-data entry form in Duet mode (DEC-003).
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('type="time"');

    // Play duet, Stop, and Share duet MP3 are all disabled until 2 distinct saved profiles exist.
    for (const attr of ["data-duet-play", "data-duet-stop", "data-duet-share"]) {
      const btn = tagForAttr(html, "button", attr);
      expect(btn, attr).not.toBeNull();
      expect(isDisabledTag(btn!), attr).toBe(true);
    }
    // No separate 15-second preview control and no excerpt mark on the timeline (DEC-009).
    expect(html).not.toContain("data-duet-preview");
    expect(html).not.toContain("data-duet-excerpt-region");

    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).not.toMatch(RAW_KEY);
    expect(html).not.toMatch(DUET_RAW_KEY);
  });

  it("renders both chart rings, saved-profile pickers, shared AspectFilters, and whole-duet controls when 2+ profiles exist", () => {
    const html = renderInRouter(
      <ChartDuetSection
        currentProfile={PROFILE_A}
        currentChart={charts.A}
        ownerDeviceId="dev-1"
        houseSystem="koch"
        initialProfiles={[PROFILE_A, PROFILE_B, PROFILE_ARCHIVED]}
        initialSecondChart={charts.B}
      />,
    );

    expect(html).not.toContain("data-duet-need-second-profile");

    // Both profile selectors exist with explicit labels and contain only eligible saved profiles.
    const selects = tagsWith(html, "select", "data-duet-select");
    expect(selects.map((s) => s["data-duet-select"])).toEqual(["A", "B"]);
    expect(html).toContain('for="duet-profile-a"');
    expect(html).toContain('for="duet-profile-b"');
    expect(html).toContain("Alice · 2002-03-30");
    expect(html).toContain("Bob · 1999-09-25");
    expect(html).not.toContain("Archived User");
    // No manual birth-data entry form in Duet mode (DEC-003).
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('type="time"');

    // Both chart rings render side by side with their own SVG wheels and distinct left-edge longitudes.
    expect(html).toContain('data-duet-ring="A"');
    expect(html).toContain('data-duet-ring="B"');
    const svgs = [...html.matchAll(/<svg\b[^>]*role="img"[^>]*>/g)];
    expect(svgs.length).toBe(2);

    const rotA = splitLongitude(wheelRotation(charts.A));
    const rotB = splitLongitude(wheelRotation(charts.B));
    const text = textOf(html);
    expect(text).toContain(`${ZODIAC_GLYPHS[rotA.sign]} ${rotA.degree}°${String(rotA.minute).padStart(2, "0")}′`);
    expect(text).toContain(`${ZODIAC_GLYPHS[rotB.sign]} ${rotB.degree}°${String(rotB.minute).padStart(2, "0")}′`);

    // Shared wheel aspect filters are present.
    const filterButtons = tagsWith(html, "button", "data-aspect-filter");
    expect(filterButtons.length).toBeGreaterThanOrEqual(DEFAULT_ASPECT_TYPES.length);

    // Transport controls: Play duet and Share duet MP3 are enabled; Stop starts disabled while idle.
    for (const attr of ["data-duet-play", "data-duet-share"]) {
      const btn = tagForAttr(html, "button", attr);
      expect(btn, attr).not.toBeNull();
      expect(isDisabledTag(btn!), attr).toBe(false);
    }
    const stopBtn = tagForAttr(html, "button", "data-duet-stop");
    expect(stopBtn).not.toBeNull();
    expect(isDisabledTag(stopBtn!)).toBe(true);
    expect(text).toContain("Play duet");
    expect(text).toContain("Share duet MP3");

    // No separate 15-second preview and no excerpt mark: playback and sharing both cover the whole
    // 0:00–0:24 cycle, which the clock and the progress bar show; no start-time control (DEC-009).
    expect(html).not.toContain("data-duet-preview");
    expect(html).not.toContain("data-duet-excerpt-region");
    expect(html).not.toContain('type="range"');
    const clock = html.match(/<span\b[^>]*data-duet-clock[^>]*>([\s\S]*?)<\/span>/);
    expect(clock).not.toBeNull();
    expect(textOf(clock![1])).toBe("0:00 / 0:24");
    const progress = tagForAttr(html, "div", 'role="progressbar"');
    expect(progress).not.toBeNull();
    expect(progress).toContain('aria-valuemax="24"');
    expect(text).not.toMatch(FIFTEEN_SECOND_TEXT);

    // Live accent counts match buildDuetScore for the default filters.
    const expectedScore = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    const natalA = expectedScore.accents.filter((a) => a.scope === "natal-A").length;
    const natalB = expectedScore.accents.filter((a) => a.scope === "natal-B").length;
    const cross = expectedScore.accents.filter((a) => a.scope === "cross-chart").length;
    expect(text).toContain(`Alice natal accents: ${natalA}`);
    expect(text).toContain(`Bob natal accents: ${natalB}`);
    expect(text).toContain(`Cross-chart accents: ${cross}`);

    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).not.toMatch(RAW_KEY);
    expect(html).not.toMatch(DUET_RAW_KEY);
  });

  it("keeps no 15-second preview, excerpt, or 15-second share wording in the duet section source (DEC-009)", () => {
    const source = readFileSync(join(__dirname, "..", "ChartDuetSection.tsx"), "utf-8");

    // The share title, text, success and error defaults and the attachment name only render on click,
    // so they are checked in the source: none of them mentions 15 seconds or an excerpt.
    expect(source).not.toMatch(FIFTEEN_SECOND_TEXT);
    expect(source).not.toMatch(/sliceScoreToExcerpt|DUET_EXCERPT|playbackMode/);
  });

  it("shares the duet as an MP3 of one cycle or the long version, built from the duet's own settings (chart music DEC-005)", () => {
    const sources = ["ChartDuetSection.tsx", "ChartMusicDownload.tsx", "chartMusicModel.ts"].map((file) =>
      readFileSync(join(__dirname, "..", file), "utf-8"),
    );
    const [duet, download, model] = sources;
    for (const source of sources) expect(source).not.toMatch(WAV_TEXT);
    expect(duet).toContain('kind="duet"');
    expect(duet).toContain("buildDuetScore(chartA, chartB, activeFilters, { settings: { scale, background }, form })");
    expect(download).toContain('helpKey="chartMusic.share"');
    expect(model).toContain("chartMusicFileName(kind, form)");
    expect(model).toContain("shareOrDownloadChartMusic(score, { ...request.share, fileName, onProgress, signal })");
  });

  it("gives the duet the same background chips, suggestion and repeat toggle as the single chart (chart music DEC-006)", () => {
    const html = renderInRouter(
      <ChartDuetSection
        currentProfile={PROFILE_A}
        currentChart={charts.A}
        ownerDeviceId="dev-1"
        houseSystem="koch"
        initialProfiles={[PROFILE_A, PROFILE_B]}
        initialSecondChart={charts.B}
      />,
    );
    const chips = tagsWith(html, "button", "data-music-background-option");
    expect(chips.map((c) => c["data-music-background-option"])).toEqual([...MUSIC_BACKGROUND_IDS]);
    expect(chips.filter((c) => c["aria-pressed"] === "true").map((c) => c["data-music-background-option"])).toEqual(["none"]);
    // The chips look like the duet's scale chips.
    expect(chips[0].class).toBe(tagsWith(html, "button", "data-duet-scale")[0].class);

    // The suggestion counts the planets of both charts: chart A ties fire and air, the pair leans to air.
    expect(suggestedBackground([charts.A])).toBeNull();
    expect(suggestedBackground([charts.A, charts.B])).toEqual({ background: "harp", element: "air" });
    expect(chips.filter((c) => "data-music-background-suggested" in c).map((c) => c["data-music-background-option"])).toEqual([
      "harp",
    ]);
    const suggestion = html.match(/<p\b[^>]*data-music-background-suggestion="harp"[^>]*>([\s\S]*?)<\/p>/);
    expect(suggestion).not.toBeNull();
    expect(textOf(suggestion![1])).toBe("✦ Suits these two charts · Most planets of the two charts are in Air signs");

    const repeat = tagsWith(html, "button", "data-music-repeat");
    expect(repeat).toHaveLength(1);
    expect(repeat[0]["aria-pressed"]).toBe("false");
    expect(html).not.toContain("data-music-endless");

    // The share control names the MP3 and nothing mentions a WAV file.
    const share = tagsWith(html, "button", "data-duet-share")[0];
    expect(share["data-music-download"]).toBe("duet");
    expect(share["aria-expanded"]).toBe("false");
    expect(textOf(html)).not.toMatch(WAV_TEXT);
    expect(html).not.toMatch(DUET_RAW_KEY);
  });
});

describe("RelationshipView saved-profile picker alongside manual entry (DEC-006)", () => {
  const source = readFileSync(
    join(__dirname, "..", "RelationshipView.tsx"),
    "utf-8",
  );

  it("renders the saved-profile picker alongside all manual partner fields when another saved profile exists", () => {
    const html = renderInRouter(
      <RelationshipView
        profileId={PROFILE_A.id}
        profileName={PROFILE_A.name}
        ownerDeviceId="dev-1"
        initialPartnerProfiles={[PROFILE_A, PROFILE_B, PROFILE_C, PROFILE_ARCHIVED]}
      />,
    );

    // Saved-profile picker is shown with default manual option and only eligible distinct partners.
    expect(html).toContain("data-compatibility-profile-picker");
    expect(html).toContain('id="relationship-saved-profile"');
    expect(html).toContain('for="relationship-saved-profile"');
    expect(html).toContain("Enter partner details manually");
    expect(html).toContain("Bob · 1999-09-25");
    expect(html).toContain("Clara · 1990-06-15");
    // Excludes the currently open profile and archived profiles.
    expect(html).not.toContain("Alice · 2002-03-30");
    expect(html).not.toContain("Archived User");

    // Existing manual partner inputs and generate CTA remain completely intact.
    expect(html).toContain('id="relationship-name"');
    expect(html).toContain('id="relationship-date"');
    expect(html).toContain('id="relationship-time-unknown"');
    expect(html).toContain('id="relationship-time"');
    expect(html).toContain("data-place-search");
    expect(html).toContain('data-testid="relationship-generate"');

    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).not.toMatch(RAW_KEY);
    expect(html).not.toMatch(DUET_RAW_KEY);
  });

  it("hides the saved-profile picker cleanly when no other eligible saved profile exists while keeping manual entry", () => {
    const html = renderInRouter(
      <RelationshipView
        profileId={PROFILE_A.id}
        profileName={PROFILE_A.name}
        ownerDeviceId="dev-1"
        initialPartnerProfiles={[PROFILE_A, PROFILE_ARCHIVED]}
      />,
    );

    expect(html).not.toContain("data-compatibility-profile-picker");
    expect(html).toContain('id="relationship-name"');
    expect(html).toContain('id="relationship-date"');
    expect(html).toContain('data-testid="relationship-generate"');
  });

  it("wires listProfiles, astroweb:signed-in refresh, PlaceSearch remount key, and manual-edit reset", () => {
    expect(source).toContain("listProfiles(ownerDeviceId)");
    expect(source).toContain('window.addEventListener("astroweb:signed-in"');
    expect(source).toContain("compatiblePartnerProfiles(");
    expect(source).toContain("profileToPartnerFields(");
    expect(source).toContain("key={placePickerVersion}");
    expect(source).toContain("selectedLat={lat}");
    expect(source).toContain("selectedLng={lng}");
    expect(source).toContain('setSelectedProfileId("")');
  });
});

describe("chartMusic translations (EN/RU parity) and ProfileDetail wiring", () => {
  type Tree = { [key: string]: string | Tree };
  const WEB = join(__dirname, "..", "..", "..", "..");
  const readLocale = (lang: "en" | "ru") =>
    JSON.parse(readFileSync(join(WEB, "public", "locales", lang, "translation.json"), "utf-8")) as {
      chartMusic: Tree;
      ai: Record<string, string>;
    };
  function leaves(tree: Tree, prefix = ""): Array<[string, string]> {
    return Object.entries(tree).flatMap(([k, v]): Array<[string, string]> =>
      typeof v === "string" ? [[`${prefix}${k}`, v]] : leaves(v, `${prefix}${k}.`),
    );
  }

  it("defines identical non-empty chartMusic and compatibility saved-profile keys in EN and RU", () => {
    const en = readLocale("en");
    const ru = readLocale("ru");
    const enLeaves = leaves(en.chartMusic);
    const ruLeaves = leaves(ru.chartMusic);
    expect(enLeaves.length).toBeGreaterThan(30);
    expect(ruLeaves.map(([k]) => k).sort()).toEqual(enLeaves.map(([k]) => k).sort());
    for (const [k, v] of [...enLeaves, ...ruLeaves]) {
      expect(v.trim().length, k).toBeGreaterThan(0);
    }
    for (const key of ["chooseSavedProfileLabel", "chooseSavedProfileManual"]) {
      expect(en.ai[key]?.trim().length, `en.ai.${key}`).toBeGreaterThan(0);
      expect(ru.ai[key]?.trim().length, `ru.ai.${key}`).toBeGreaterThan(0);
    }
  });

  it("renders ChartDuetSection cleanly in Russian without raw translation keys", async () => {
    await initI18n("ru");
    try {
      const single = renderInRouter(
        <ChartDuetSection
          currentProfile={PROFILE_A}
          currentChart={charts.A}
          ownerDeviceId="dev-1"
          houseSystem="koch"
          initialProfiles={[PROFILE_A]}
        />,
      );
      const duet = renderInRouter(
        <ChartDuetSection
          currentProfile={PROFILE_A}
          currentChart={charts.A}
          ownerDeviceId="dev-1"
          houseSystem="koch"
          initialProfiles={[PROFILE_A, PROFILE_B]}
          initialSecondChart={charts.B}
        />,
      );
      expect(textOf(single)).toContain("Создайте второй профиль для дуэта");
      expect(textOf(single)).toContain("отправку дуэта файлом MP3");
      expect(textOf(duet)).toContain("Дуэт двух карт");
      expect(textOf(duet)).toContain("Играть дуэт");

      // The share button names the whole duet, in both the one-profile and the two-profile screen (DEC-009).
      for (const html of [single, duet]) {
        const shareButton = html.match(/<button\b[^>]*data-duet-share[^>]*>([\s\S]*?)<\/button>/);
        expect(shareButton).not.toBeNull();
        expect(textOf(shareButton![1])).toBe("Поделиться MP3 дуэта");
      }

      // No 15-second preview, excerpt mark, or 15-second wording in Russian either (DEC-009).
      expect(textOf(single)).not.toContain("15");
      for (const html of [single, duet]) {
        expect(html).not.toContain("data-duet-preview");
        expect(html).not.toContain("data-duet-excerpt-region");
        expect(textOf(html)).not.toMatch(/15 сек|15-секунд|предпрослуш|фрагмент/i);
      }
      // The same background and endless play controls in Russian.
      expect(textOf(duet)).toContain("Фон");
      expect(textOf(duet)).toContain("Без фона");
      expect(textOf(duet)).toContain("Без остановки");
      expect(textOf(duet)).toContain("✦ Подходит этим двум картам · Больше всего планет обеих карт в знаках Воздуха");
      expect(single + duet).not.toMatch(DUET_RAW_KEY);
      expect(single + duet).not.toMatch(RAW_KEY);
    } finally {
      await initI18n("en");
    }
  });

  it("wires ChartDuetSection into ProfileDetail on the chart tab", () => {
    const detailSource = readFileSync(join(WEB, "src", "pages", "ProfileDetail.tsx"), "utf-8");
    expect(detailSource).toContain('import ChartDuetSection from "@/components/chart/ChartDuetSection"');
    expect(detailSource).toContain("<ChartDuetSection");
    expect(detailSource).toContain("currentProfile={profile}");
    expect(detailSource).toContain("currentChart={chartData}");
    expect(detailSource).toContain("ownerDeviceId={deviceId}");
    expect(detailSource).toContain("houseSystem={houseSystem}");
  });
});
