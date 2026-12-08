import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { MemoryRouter } from "react-router";
import { BigThree, BigThreePicker } from "@/components/chart/BigThree";
import { buildBigThree } from "@/components/chart/bigThreeModel";
import { hexToRgba } from "@/components/chart/utils/elementColors";
import { charts, initI18n, textOf } from "./tablesTestSupport";

/** The Big Three strip: the model behind it and the first paint of the card (the page owns the pick and the tab). */

beforeAll(async () => {
  await initI18n("en");
});

const noop = () => {};
function render(chart = charts.A, index = 0) {
  const items = buildBigThree(chart);
  const picked = items[index];
  return renderToStaticMarkup(<MemoryRouter>
    <BigThreePicker items={items} selectedId={picked.id} onSelect={noop} />
    <BigThree item={picked} onOpenReading={noop} editHref="/profile/x/edit" />
  </MemoryRouter>);
}

describe("buildBigThree", () => {
  it("returns the Sun, the Moon and the Rising sign in this order with sign, degree, element, modality and house", () => {
    const [sun, moon, rising] = buildBigThree(charts.A);
    expect(buildBigThree(charts.A).map((i) => i.id)).toEqual(["sun", "moon", "rising"]);
    expect(sun).toMatchObject({ sign: "Aries", element: "fire", modality: "cardinal", house: 3, textKey: "interpretation.sun.aries" });
    expect(sun.degree).toMatch(/^\d{1,2}°\d{2}′$/);
    expect(moon).toMatchObject({ sign: "Libra", element: "air", modality: "cardinal", house: 9, textKey: "interpretation.moon.libra" });
    // The ascendant of the fixture is 324.98°: Aquarius, and the Rising sign is the first house by definition.
    expect(rising).toMatchObject({ sign: "Aquarius", element: "air", modality: "fixed", house: 1, textKey: "interpretation.ascendant.aquarius" });
  });

  it("gives the Rising sign no sign for a chart calculated for local noon", () => {
    const [sun, moon, rising] = buildBigThree(charts.unknownTime);
    expect(sun.sign).toBe("Gemini");
    expect(moon.sign).toBe("Pisces");
    expect(sun.house).toBeNull();
    expect(rising).toMatchObject({ sign: null, element: null, modality: null, degree: null, house: null, textKey: null });
  });

  it("points every text key at an existing English and Russian reading", async () => {
    for (const lng of ["en", "ru"] as const) {
      await initI18n(lng);
      for (const name of ["A", "B", "C", "D", "unknownTime"] as const) {
        for (const item of buildBigThree(charts[name])) {
          if (!item.textKey) continue;
          expect(i18next.exists(`${item.textKey}.text`), `${lng} ${item.textKey}`).toBe(true);
        }
      }
    }
    await initI18n("en");
  });
});

describe("BigThree on the page", () => {
  it("links the selected point to its reading, precise position and house", () => {
    const html = render(charts.A, 1);
    expect(html.match(/<button[^>]*aria-pressed/g)).toHaveLength(3);
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Moon/s);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/id="point-reading"[^>]*hidden/);
    const text = textOf(html);
    expect(text).toContain(i18next.t("interpretation.moon.libra.title"));
    expect(text).toContain(i18next.t("interpretation.moon.libra.text"));
    expect(text).toContain("Libra · 27°35′");
    expect(text).toContain("House 9");
  });

  it("offers the edit link instead of a fabricated ascendant for unknown birth time", () => {
    const html = render(charts.unknownTime, 2);
    expect(html).toContain('href="/profile/x/edit"');
    expect(textOf(html)).toContain(i18next.t("bigThree.rising.unknownText"));
    expect(html).not.toContain('id="point-reading"');
  });

  it("renders the selected position and its full interpretation in Russian", async () => {
    await initI18n("ru");
    const text = textOf(render(charts.A));
    expect(text).toContain(i18next.t("interpretation.sun.aries.title"));
    expect(text).toContain(i18next.t("interpretation.sun.aries.text"));
    expect(text).toContain("Прочитать трактовку");
    expect(text).not.toMatch(/\b(atlas|bigThree|interpretation|natalChart)\.[A-Za-z]+/);
    await initI18n("en");
  });

  it("has the same texts in both languages", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const load = (lng: string) =>
      JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "..", "public", "locales", lng, "translation.json"), "utf-8")).bigThree;
    const keys = (o: Record<string, unknown>, prefix = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && v !== null ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
    expect(keys(load("ru")).sort()).toEqual(keys(load("en")).sort());
  });
});

describe("hexToRgba", () => {
  it("converts long and short hex colours", () => {
    expect(hexToRgba("#ef4444", 0.3)).toBe("rgba(239, 68, 68, 0.3)");
    expect(hexToRgba("#fff", 1)).toBe("rgba(255, 255, 255, 1)");
  });
});
