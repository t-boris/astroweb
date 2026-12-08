import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  WORLD_LAND_PATHS,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_VIEWBOX,
  WORLD_MAP_WIDTH,
} from "@/components/map/worldLandPaths";

const SOURCE_HTML = resolve(
  __dirname,
  "../../../../../work/visualizations/global-location-zones.html",
);

const VALID_SVG_PATH_RE =
  /^(?:M\d+(?:\.\d+)?,\d+(?:\.\d+)?(?:L\d+(?:\.\d+)?,\d+(?:\.\d+)?)+Z)+$/;

function extractSourceCountryPaths(): string[] {
  const html = readFileSync(SOURCE_HTML, "utf-8");
  const groupMatch = html.match(/<g class="countries">([\s\S]*?)<\/g>/);
  if (!groupMatch) {
    throw new Error('Could not locate <g class="countries"> in global-location-zones.html');
  }
  return [...groupMatch[1].matchAll(/<path\s+d="([^"]+)"\s*\/>/g)].map(
    (match) => match[1],
  );
}

describe("worldLandPaths", () => {
  it("exports the 720x360 equirectangular map dimensions and viewBox", () => {
    expect(WORLD_MAP_WIDTH).toBe(720);
    expect(WORLD_MAP_HEIGHT).toBe(360);
    expect(WORLD_MAP_VIEWBOX).toBe(`0 0 ${WORLD_MAP_WIDTH} ${WORLD_MAP_HEIGHT}`);
  });

  it("matches the exact country paths from work/visualizations/global-location-zones.html", () => {
    const sourcePaths = extractSourceCountryPaths();
    expect(WORLD_LAND_PATHS.length).toBeGreaterThan(150);
    expect(WORLD_LAND_PATHS.length).toBe(sourcePaths.length);
    expect(WORLD_LAND_PATHS).toEqual(sourcePaths);
  });

  it("contains only valid M-prefixed SVG paths bounded within 0..720 x 0..360", () => {
    for (const [index, d] of WORLD_LAND_PATHS.entries()) {
      expect(d.startsWith("M"), `path[${index}] should start with M`).toBe(true);
      expect(d, `path[${index}] should contain only valid SVG M/L/Z commands`).toMatch(
        VALID_SVG_PATH_RE,
      );

      const coords = d.match(/\d+(?:\.\d+)?,\d+(?:\.\d+)?/g) ?? [];
      expect(coords.length, `path[${index}] should have coordinate pairs`).toBeGreaterThan(0);

      for (const pair of coords) {
        const [xStr, yStr] = pair.split(",");
        const x = Number(xStr);
        const y = Number(yStr);
        if (!Number.isFinite(x) || x < 0 || x > WORLD_MAP_WIDTH) {
          throw new Error(`path[${index}] has out-of-bounds x=${xStr}`);
        }
        if (!Number.isFinite(y) || y < 0 || y > WORLD_MAP_HEIGHT) {
          throw new Error(`path[${index}] has out-of-bounds y=${yStr}`);
        }
      }
    }
  });
});
