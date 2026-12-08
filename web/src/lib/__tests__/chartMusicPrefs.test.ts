import { afterEach, describe, expect, it, vi } from "vitest";
import { MUSIC_BACKGROUND_IDS } from "@astroweb/chart-core";
import {
  CHART_MUSIC_PREFS_KEY,
  DEFAULT_CHART_MUSIC_PREFS,
  loadChartMusicPrefs,
  saveChartMusicPrefs,
} from "@/lib/chartMusicPrefs";

/** The chart music choices remembered in the browser (chart music REQ-003, REQ-004, DEC-006). */

function memoryStorage(initial: Record<string, string> = {}, broken = false) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      if (broken) throw new Error("SecurityError");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (broken) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("chart music prefs", () => {
  it("start with no background and endless play off", () => {
    expect(DEFAULT_CHART_MUSIC_PREFS).toEqual({ background: "none", loop: false });
    expect(loadChartMusicPrefs(memoryStorage())).toEqual({ background: "none", loop: false });
  });

  it("are remembered on the device under their versioned key", () => {
    const storage = memoryStorage();
    saveChartMusicPrefs({ background: "tide", loop: true }, storage);
    expect(CHART_MUSIC_PREFS_KEY).toBe("astroweb:chartMusic:prefs:v1");
    expect(JSON.parse(storage.data.get(CHART_MUSIC_PREFS_KEY)!)).toEqual({ background: "tide", loop: true });
    expect(loadChartMusicPrefs(storage)).toEqual({ background: "tide", loop: true });
    for (const background of MUSIC_BACKGROUND_IDS) {
      saveChartMusicPrefs({ background, loop: false }, storage);
      expect(loadChartMusicPrefs(storage)).toEqual({ background, loop: false });
    }
  });

  it("fall back to the defaults for missing, broken or foreign data, field by field, and never throw", () => {
    const load = (raw: string) => loadChartMusicPrefs(memoryStorage({ [CHART_MUSIC_PREFS_KEY]: raw }));
    expect(load("not json")).toEqual(DEFAULT_CHART_MUSIC_PREFS);
    expect(load("null")).toEqual(DEFAULT_CHART_MUSIC_PREFS);
    expect(load('["tide",true]')).toEqual(DEFAULT_CHART_MUSIC_PREFS);
    expect(load('"tide"')).toEqual(DEFAULT_CHART_MUSIC_PREFS);
    expect(load('{"background":"rain","loop":true}')).toEqual({ background: "none", loop: true });
    expect(load('{"background":"Cosmos","loop":true}')).toEqual({ background: "none", loop: true });
    expect(load('{"background":"pulse","loop":"yes"}')).toEqual({ background: "pulse", loop: false });
    expect(load('{"background":"harp"}')).toEqual({ background: "harp", loop: false });
    expect(loadChartMusicPrefs(memoryStorage({}, true))).toEqual(DEFAULT_CHART_MUSIC_PREFS);
    expect(loadChartMusicPrefs(null)).toEqual(DEFAULT_CHART_MUSIC_PREFS);
    // Outside a browser (a server render) there is no storage at all.
    expect(loadChartMusicPrefs()).toEqual(DEFAULT_CHART_MUSIC_PREFS);
    expect(() => saveChartMusicPrefs({ background: "cosmos", loop: true }, memoryStorage({}, true))).not.toThrow();
    expect(() => saveChartMusicPrefs({ background: "cosmos", loop: true })).not.toThrow();
  });

  it("are read from the device on first use, and a change is remembered and reaches every panel on the page", async () => {
    const storage = memoryStorage({ [CHART_MUSIC_PREFS_KEY]: '{"background":"pulse","loop":false}' });
    vi.stubGlobal("window", { localStorage: storage });
    const prefs = await import("@/lib/chartMusicPrefs");
    expect(prefs.getChartMusicPrefs()).toEqual({ background: "pulse", loop: false });

    // Two panels on one page (the single chart and the duet) follow the same record, as useChartMusicPrefs does.
    const seen: string[] = [];
    const panel = (name: string) =>
      prefs.subscribeChartMusicPrefs(() => {
        const { background, loop } = prefs.getChartMusicPrefs();
        seen.push(`${name}:${background}:${loop}`);
      });
    const stopSingle = panel("single");
    const stopDuet = panel("duet");

    prefs.updateChartMusicPrefs({ loop: true });
    prefs.updateChartMusicPrefs({ background: "tide" });
    expect(prefs.getChartMusicPrefs()).toEqual({ background: "tide", loop: true });
    expect(JSON.parse(storage.data.get(CHART_MUSIC_PREFS_KEY)!)).toEqual({ background: "tide", loop: true });
    expect(seen).toEqual(["single:pulse:true", "duet:pulse:true", "single:tide:true", "duet:tide:true"]);

    stopSingle();
    stopDuet();
    prefs.updateChartMusicPrefs({ loop: false });
    expect(seen).toHaveLength(4);
  });

  it("render the defaults on the server, whatever the device remembers", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const prefs = await import("@/lib/chartMusicPrefs");
    function Probe() {
      const [{ background, loop }] = prefs.useChartMusicPrefs();
      return createElement("span", null, `${background}:${loop}`);
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe("<span>none:false</span>");
  });
});
