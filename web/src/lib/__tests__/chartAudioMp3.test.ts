import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ASPECT_TYPES,
  FULL_CYCLE_DURATION_SEC,
  buildDuetScore,
  buildPlanetSampleScore,
} from "@astroweb/chart-core";
import { loadFixtures } from "@astroweb/chart-core/test-fixtures";
import {
  AUDIO_BLOB_URL_LIFETIME_MS,
  MP3_BITRATE_KBPS,
  MP3_MIME_TYPE,
  chartMusicFileName,
  downloadChartMusic,
  encodeMp3,
  shareOrDownloadChartMusic,
  type ChartMusicFileDeps,
} from "@/lib/chartAudioMp3";
import type { RenderedPcm } from "@/lib/chartAudioTypes";

const { charts } = loadFixtures();
const LIB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

const MPEG1_LAYER3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000];

interface Mp3Summary {
  readonly frames: number;
  readonly sampleRate: number;
  readonly bitrateKbps: number;
  readonly stereo: boolean;
  /** Seconds of audio the frames hold (1152 samples per frame). */
  readonly durationSec: number;
}

/** Walk every MPEG-1 Layer III frame of `bytes` (after an optional ID3v2 tag); throws on anything else. */
function parseMp3(bytes: Uint8Array): Mp3Summary {
  let offset = 0;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    offset = 10 + size;
  }
  let frames = 0;
  const sampleRates = new Set<number>();
  const bitrates = new Set<number>();
  const modes = new Set<number>();
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xfe) !== 0xfa) {
      throw new Error(`No MPEG-1 Layer III frame sync at byte ${offset}`);
    }
    const bitrate = MPEG1_LAYER3_KBPS[bytes[offset + 2] >> 4];
    const sampleRate = MPEG1_SAMPLE_RATES[(bytes[offset + 2] >> 2) & 0x03];
    const padding = (bytes[offset + 2] >> 1) & 0x01;
    if (!bitrate || !sampleRate) throw new Error(`Bad frame header at byte ${offset}`);
    sampleRates.add(sampleRate);
    bitrates.add(bitrate);
    modes.add(bytes[offset + 3] >> 6);
    offset += Math.floor((144 * bitrate * 1000) / sampleRate) + padding;
    frames += 1;
  }
  if (offset !== bytes.length) throw new Error("The last frame runs past the end of the file");
  expect(sampleRates.size).toBe(1);
  expect(bitrates.size).toBe(1);
  const sampleRate = [...sampleRates][0];
  return {
    frames,
    sampleRate,
    bitrateKbps: [...bitrates][0],
    stereo: !modes.has(3),
    durationSec: (frames * 1152) / sampleRate,
  };
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

/** Two different sine tones, left and right. */
function toneStereo(seconds: number, sampleRate = 44100): RenderedPcm {
  const n = Math.round(seconds * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    left[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / sampleRate);
    right[i] = 0.3 * Math.sin((2 * Math.PI * 660 * i) / sampleRate);
  }
  return { sampleRate, left, right, durationSec: n / sampleRate };
}

function expectProgressFromZeroToOne(progress: number[]): void {
  expect(progress[0]).toBe(0);
  expect(progress.at(-1)).toBe(1);
  for (let i = 1; i < progress.length; i += 1) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
  expect(progress.every((p) => p >= 0 && p <= 1)).toBe(true);
}

describe("chartAudioMp3: names and the encoder (REQ-005, DEC-005)", () => {
  it("names the files generically by kind and length", () => {
    expect(chartMusicFileName("chart", "once")).toBe("natal-chart-music.mp3");
    expect(chartMusicFileName("chart", "long")).toBe("natal-chart-music-long.mp3");
    expect(chartMusicFileName("duet", "once")).toBe("natal-duet.mp3");
    expect(chartMusicFileName("duet", "long")).toBe("natal-duet-long.mp3");
    expect(MP3_BITRATE_KBPS).toBe(192);
    expect(MP3_MIME_TYPE).toBe("audio/mpeg");
  });

  it("encodes stereo PCM to a valid 192 kbps 44.1 kHz stereo MP3 of the same length, reporting progress", async () => {
    const pcm = toneStereo(1.5);
    const progress: number[] = [];
    const blob = await encodeMp3(pcm, { onProgress: (p) => progress.push(p) });

    expect(blob.type).toBe("audio/mpeg");
    const bytes = await bytesOf(blob);
    expect(bytes[0] === 0xff || String.fromCharCode(bytes[0], bytes[1], bytes[2]) === "ID3").toBe(true);
    const mp3 = parseMp3(bytes);
    expect(mp3.sampleRate).toBe(44100);
    expect(mp3.bitrateKbps).toBe(192);
    expect(mp3.stereo).toBe(true);
    // The frames cover the audio plus the encoder's delay and padding (well under 0.1 s).
    expect(mp3.durationSec).toBeGreaterThanOrEqual(1.5);
    expect(mp3.durationSec).toBeLessThan(1.6);
    // 192 kbps is 24 000 bytes a second.
    expect(bytes.length).toBeGreaterThan(1.5 * 24000 * 0.95);
    expect(bytes.length).toBeLessThan(1.6 * 24000 * 1.05);
    expect(progress.length).toBeGreaterThan(3);
    expectProgressFromZeroToOne(progress);
  });

  it("rejects with an AbortError when aborted before or while encoding", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const early: number[] = [];
    await expect(encodeMp3(toneStereo(0.5), { signal: aborted.signal, onProgress: (p) => early.push(p) })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(early).toEqual([]);

    const controller = new AbortController();
    const progress: number[] = [];
    const pending = encodeMp3(toneStereo(2), {
      signal: controller.signal,
      onProgress: (p) => {
        progress.push(p);
        if (p > 0) controller.abort();
      },
    });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(progress.at(-1)).toBeLessThan(1);
    expect(progress.filter((p) => p > 0)).toHaveLength(1);
  });

  it("loads the encoder only on demand, so it is not part of the main bundle", () => {
    const source = readFileSync(join(LIB_DIR, "chartAudioMp3.ts"), "utf-8");
    expect(source).toContain('await import("@breezystack/lamejs")');
    const staticImports: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /^\s*import[^(]*["']@breezystack\/lamejs["']/m.test(readFileSync(path, "utf-8"))) {
          staticImports.push(path);
        }
      }
    };
    walk(join(LIB_DIR, ".."));
    expect(staticImports).toEqual([]);
  });
});

describe("chartAudioMp3: download and share the chart music (REQ-005, DEC-006)", () => {
  const sample = buildPlanetSampleScore("Venus");
  const shareOptions = { title: "Natal Duet", text: "Listen to our natal chart duet." };

  function makeDeps(overrides: Partial<ChartMusicFileDeps> = {}) {
    const calls = {
      shared: [] as Array<{ file: File; title: string; text: string }>,
      createdBlobs: [] as Blob[],
      downloaded: [] as Array<{ url: string; fileName: string }>,
      revoked: [] as string[],
      deferred: [] as Array<{ callback: () => void; ms: number }>,
    };
    const deps: ChartMusicFileDeps = {
      canShareFiles: () => false,
      shareFile: async (file, title, text) => {
        calls.shared.push({ file, title, text });
      },
      createObjectURL: (blob) => {
        calls.createdBlobs.push(blob);
        return "blob:chart-music-url";
      },
      revokeObjectURL: (url) => {
        calls.revoked.push(url);
      },
      defer: (callback, ms) => {
        calls.deferred.push({ callback, ms });
      },
      download: (url, fileName) => {
        calls.downloaded.push({ url, fileName });
      },
      ...overrides,
    };
    return { deps, calls };
  }

  it("downloads an MP3 of the score and revokes its blob URL after 60 seconds", async () => {
    const { deps, calls } = makeDeps();
    const progress: number[] = [];
    const result = await downloadChartMusic(
      sample,
      { fileName: "natal-chart-music.mp3", onProgress: (p) => progress.push(p) },
      deps,
    );

    expect(result).toEqual({ method: "download", fileName: "natal-chart-music.mp3" });
    expect(calls.createdBlobs).toHaveLength(1);
    expect(calls.createdBlobs[0].type).toBe("audio/mpeg");
    const mp3 = parseMp3(await bytesOf(calls.createdBlobs[0]));
    expect(mp3.sampleRate).toBe(44100);
    expect(mp3.stereo).toBe(true);
    expect(mp3.durationSec).toBeGreaterThanOrEqual(sample.durationSec);
    expect(mp3.durationSec).toBeLessThan(sample.durationSec + 0.1);
    expect(calls.downloaded).toEqual([{ url: "blob:chart-music-url", fileName: "natal-chart-music.mp3" }]);
    expect(calls.revoked).toEqual([]);
    expect(calls.deferred).toHaveLength(1);
    expect(calls.deferred[0].ms).toBe(AUDIO_BLOB_URL_LIFETIME_MS);
    calls.deferred[0].callback();
    expect(calls.revoked).toEqual(["blob:chart-music-url"]);
    expectProgressFromZeroToOne(progress);
  });

  it("holds the whole duet cycle when the device cannot share files, so it downloads", async () => {
    const duet = buildDuetScore(charts.A, charts.B, new Set(DEFAULT_ASPECT_TYPES));
    const { deps, calls } = makeDeps({ canShareFiles: () => false });
    const result = await shareOrDownloadChartMusic(duet, { ...shareOptions, fileName: "natal-duet.mp3" }, deps);

    expect(result).toEqual({ method: "download", fileName: "natal-duet.mp3" });
    expect(calls.shared).toEqual([]);
    const mp3 = parseMp3(await bytesOf(calls.createdBlobs[0]));
    expect(mp3.durationSec).toBeGreaterThanOrEqual(FULL_CYCLE_DURATION_SEC);
    expect(mp3.durationSec).toBeLessThan(FULL_CYCLE_DURATION_SEC + 0.1);
  });

  it("shares an audio/mpeg File through the share sheet when the device can share files", async () => {
    const { deps, calls } = makeDeps({ canShareFiles: (file) => file.type === "audio/mpeg" });
    const result = await shareOrDownloadChartMusic(sample, { ...shareOptions, fileName: "natal-duet.mp3" }, deps);

    expect(result).toEqual({ method: "share", fileName: "natal-duet.mp3" });
    expect(calls.downloaded).toEqual([]);
    expect(calls.shared).toHaveLength(1);
    const { file, title, text } = calls.shared[0];
    expect(file.name).toBe("natal-duet.mp3");
    expect(file.type).toBe("audio/mpeg");
    expect(title).toBe(shareOptions.title);
    expect(text).toBe(shareOptions.text);
    expect(parseMp3(await bytesOf(file)).sampleRate).toBe(44100);
  });

  it("returns canceled when the share sheet is closed, without downloading", async () => {
    const { deps, calls } = makeDeps({
      canShareFiles: () => true,
      shareFile: async () => {
        throw Object.assign(new Error("User canceled share"), { name: "AbortError" });
      },
    });
    const result = await shareOrDownloadChartMusic(sample, { ...shareOptions, fileName: "natal-duet.mp3" }, deps);
    expect(result).toEqual({ method: "canceled" });
    expect(calls.downloaded).toEqual([]);
    expect(calls.revoked).toEqual([]);
  });

  it("falls back to the download when sharing fails for another reason", async () => {
    const { deps, calls } = makeDeps({
      canShareFiles: () => true,
      shareFile: async () => {
        throw Object.assign(new Error("Share blocked by desktop browser"), { name: "NotAllowedError" });
      },
    });
    const result = await shareOrDownloadChartMusic(sample, { ...shareOptions, fileName: "natal-duet-long.mp3" }, deps);
    expect(result).toEqual({ method: "download", fileName: "natal-duet-long.mp3" });
    expect(calls.downloaded).toEqual([{ url: "blob:chart-music-url", fileName: "natal-duet-long.mp3" }]);
    expect(calls.deferred.map((d) => d.ms)).toEqual([AUDIO_BLOB_URL_LIFETIME_MS]);
  });

  it("revokes the blob URL at once when starting the download throws", async () => {
    const { deps, calls } = makeDeps({
      download: () => {
        throw new Error("download blocked");
      },
    });
    await expect(downloadChartMusic(sample, { fileName: "natal-chart-music.mp3" }, deps)).rejects.toThrow("download blocked");
    expect(calls.revoked).toEqual(["blob:chart-music-url"]);
    expect(calls.deferred).toEqual([]);
  });

  it("saves and shares nothing once its signal is aborted", async () => {
    const controller = new AbortController();
    const { deps, calls } = makeDeps({ canShareFiles: () => true });
    const pending = shareOrDownloadChartMusic(
      sample,
      {
        ...shareOptions,
        fileName: "natal-duet.mp3",
        signal: controller.signal,
        onProgress: (p) => {
          if (p >= 0.5) controller.abort();
        },
      },
      deps,
    );
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(calls.shared).toEqual([]);
    expect(calls.createdBlobs).toEqual([]);
    expect(calls.downloaded).toEqual([]);
  });

  it("names an unnamed file after the score", async () => {
    const { deps, calls } = makeDeps();
    const result = await downloadChartMusic(sample, { fileName: "  " }, deps);
    expect(result).toEqual({ method: "download", fileName: "natal-chart-music.mp3" });
    expect(calls.downloaded[0].fileName).toBe("natal-chart-music.mp3");
  });
});
