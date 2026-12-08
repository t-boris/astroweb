import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { DEFAULT_ASPECT_TYPES, LONG_VERSION_CYCLES, buildDuetScore, buildSingleChartScore } from "@astroweb/chart-core";
import { loadFixtures } from "@astroweb/chart-core/test-fixtures";
import { chartMusicFileName, downloadChartMusic, shareOrDownloadChartMusic } from "@/lib/chartAudioMp3";
import {
  MUSIC_DOWNLOAD_FORMS,
  downloadLengthSec,
  formatMusicTime,
  progressPercent,
  runMusicDownload,
  type MusicDownloadStatus,
} from "@/components/chart/chartMusicModel";

// The encoder is replaced: these tests check what the panel asks for and what it shows, not the MP3 itself.
vi.mock("@/lib/chartAudioMp3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chartAudioMp3")>()),
  downloadChartMusic: vi.fn(),
  shareOrDownloadChartMusic: vi.fn(),
}));

const download = vi.mocked(downloadChartMusic);
const shareOrDownload = vi.mocked(shareOrDownloadChartMusic);

const { charts } = loadFixtures();
const filters = new Set(DEFAULT_ASPECT_TYPES);

function collect(): { statuses: MusicDownloadStatus[]; onStatus: (s: MusicDownloadStatus) => void } {
  const statuses: MusicDownloadStatus[] = [];
  return { statuses, onStatus: (s) => statuses.push(s) };
}

let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  download.mockReset();
  shareOrDownload.mockReset();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
});

describe("chart music labels (chart music REQ-004, REQ-005)", () => {
  it("formats times as m:ss and reads anything unusable as 0:00", () => {
    expect(formatMusicTime(0)).toBe("0:00");
    expect(formatMusicTime(6.9)).toBe("0:06");
    expect(formatMusicTime(24)).toBe("0:24");
    expect(formatMusicTime(23.9999999)).toBe("0:24");
    expect(formatMusicTime(120)).toBe("2:00");
    expect(formatMusicTime(-3)).toBe("0:00");
    expect(formatMusicTime(Number.NaN)).toBe("0:00");
    expect(formatMusicTime(Number.POSITIVE_INFINITY)).toBe("0:00");
  });

  it("offers One cycle and the Long version of five cycles, sized from the cycle", () => {
    expect(MUSIC_DOWNLOAD_FORMS).toEqual(["once", "long"]);
    expect(LONG_VERSION_CYCLES).toBe(5);
    expect(downloadLengthSec(24, "once")).toBe(24);
    expect(downloadLengthSec(24, "long")).toBe(120);
    expect(downloadLengthSec(30, "long")).toBe(150);
  });

  it("turns the encoder's progress into a whole percentage between 0 and 100", () => {
    expect(progressPercent(0)).toBe(0);
    expect(progressPercent(0.454)).toBe(45);
    expect(progressPercent(1)).toBe(100);
    expect(progressPercent(1.7)).toBe(100);
    expect(progressPercent(-0.2)).toBe(0);
    expect(progressPercent(Number.NaN)).toBe(0);
  });
});

describe("runMusicDownload (chart music REQ-005, DEC-005)", () => {
  it("downloads the chart's MP3 of the chosen length under its generic name, reporting progress then success", async () => {
    download.mockImplementation(async (_score, options) => {
      options.onProgress?.(0.45);
      options.onProgress?.(1);
      return { method: "download", fileName: options.fileName };
    });
    const built = buildSingleChartScore(charts.A, filters, { settings: { background: "harp" }, form: "long" });
    const { statuses, onStatus } = collect();
    const signal = new AbortController().signal;

    await runMusicDownload({ kind: "chart", form: "long", build: () => built, signal }, onStatus);

    expect(download).toHaveBeenCalledTimes(1);
    const [score, options] = download.mock.calls[0];
    expect(score).toBe(built);
    expect(options.fileName).toBe(chartMusicFileName("chart", "long"));
    expect(options.fileName).toBe("natal-chart-music-long.mp3");
    expect(options.signal).toBe(signal);
    expect(shareOrDownload).not.toHaveBeenCalled();
    expect(statuses).toEqual([
      { kind: "preparing", form: "long", percent: 0 },
      { kind: "preparing", form: "long", percent: 45 },
      { kind: "preparing", form: "long", percent: 100 },
      { kind: "done", method: "download", fileName: "natal-chart-music-long.mp3" },
    ]);
  });

  it("shares the duet's MP3 with its texts and keeps the shared, downloaded and canceled outcomes", async () => {
    const built = buildDuetScore(charts.A, charts.B, filters, { form: "once" });
    const share = { title: "Natal Duet: Alice & Bob", text: "The whole natal chart duet for Alice and Bob." };

    shareOrDownload.mockResolvedValueOnce({ method: "share", fileName: "natal-duet.mp3" });
    const shared = collect();
    await runMusicDownload(
      { kind: "duet", form: "once", build: () => built, share, signal: new AbortController().signal },
      shared.onStatus,
    );
    const [score, options] = shareOrDownload.mock.calls[0];
    expect(score).toBe(built);
    expect(options).toMatchObject({ ...share, fileName: "natal-duet.mp3" });
    expect(options.fileName).toBe(chartMusicFileName("duet", "once"));
    expect(download).not.toHaveBeenCalled();
    expect(shared.statuses.at(-1)).toEqual({ kind: "done", method: "share", fileName: "natal-duet.mp3" });

    shareOrDownload.mockResolvedValueOnce({ method: "download", fileName: "natal-duet-long.mp3" });
    const downloaded = collect();
    await runMusicDownload(
      { kind: "duet", form: "long", build: () => built, share, signal: new AbortController().signal },
      downloaded.onStatus,
    );
    expect(shareOrDownload.mock.calls[1][1].fileName).toBe("natal-duet-long.mp3");
    expect(downloaded.statuses.at(-1)).toEqual({ kind: "done", method: "download", fileName: "natal-duet-long.mp3" });

    // Closing the share sheet is not an error: the control goes back to rest.
    shareOrDownload.mockResolvedValueOnce({ method: "canceled" });
    const canceled = collect();
    await runMusicDownload(
      { kind: "duet", form: "once", build: () => built, share, signal: new AbortController().signal },
      canceled.onStatus,
    );
    expect(canceled.statuses.at(-1)).toEqual({ kind: "idle" });
  });

  it("reports a failure as an error and never throws", async () => {
    download.mockRejectedValueOnce(new Error("encoder chunk failed to load"));
    const failed = collect();
    await expect(
      runMusicDownload(
        { kind: "chart", form: "once", build: () => buildSingleChartScore(charts.A, filters), signal: new AbortController().signal },
        failed.onStatus,
      ),
    ).resolves.toBeUndefined();
    expect(failed.statuses).toEqual([{ kind: "preparing", form: "once", percent: 0 }, { kind: "error" }]);
    expect(consoleError).toHaveBeenCalledTimes(1);

    // A score that cannot be built fails the same way, before any encoding.
    const broken = collect();
    await runMusicDownload(
      {
        kind: "chart",
        form: "once",
        build: () => {
          throw new Error("no chart");
        },
        signal: new AbortController().signal,
      },
      broken.onStatus,
    );
    expect(download).toHaveBeenCalledTimes(1);
    expect(broken.statuses.at(-1)).toEqual({ kind: "error" });
  });

  it("reports nothing more once the panel is gone (aborted)", async () => {
    const controller = new AbortController();
    download.mockImplementation(async (_score, options) => {
      options.onProgress?.(0.2);
      controller.abort();
      options.onProgress?.(0.6);
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    const { statuses, onStatus } = collect();
    await runMusicDownload(
      { kind: "chart", form: "long", build: () => buildSingleChartScore(charts.A, filters), signal: controller.signal },
      onStatus,
    );
    expect(statuses).toEqual([
      { kind: "preparing", form: "long", percent: 0 },
      { kind: "preparing", form: "long", percent: 20 },
    ]);
    expect(consoleError).not.toHaveBeenCalled();
  });
});
