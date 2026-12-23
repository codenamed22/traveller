import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReelWorld } from "./reel-draw";
import { reelTimeline } from "./reel-timeline";

const encoder = vi.hoisted(() => ({
  codec: "avc" as string | null,
  asked: [] as string[][],
  config: null as null | { codec: string },
  format: null as unknown,
  added: [] as [number, number][],
  finalized: false,
  cancelled: false,
}));

vi.mock("./reel-draw", () => ({ drawFrame: vi.fn() }));
vi.mock("mediabunny", () => ({
  Quality: class { constructor(readonly options: unknown) {} },
  getFirstEncodableVideoCodec: async (codecs: string[]) => { encoder.asked.push(codecs); return encoder.codec; },
  Mp4OutputFormat: class { constructor(options: unknown) { encoder.format = options; } },
  BufferTarget: class { buffer: ArrayBuffer | null = null; },
  CanvasSource: class {
    constructor(_canvas: unknown, config: { codec: string }) { encoder.config = config; }
    async add(time: number, duration: number) { encoder.added.push([time, duration]); }
  },
  Output: class {
    state = "pending";
    target: { buffer: ArrayBuffer | null };
    constructor({ target }: { target: { buffer: ArrayBuffer | null } }) { this.target = target; }
    addVideoTrack() {}
    async start() { this.state = "started"; }
    async finalize() { this.target.buffer = new TextEncoder().encode("\0\0\0\x18ftypisom").buffer as ArrayBuffer; this.state = "finalized"; encoder.finalized = true; }
    async cancel() { this.state = "canceled"; encoder.cancelled = true; }
  },
}));

const { drawFrame } = await import("./reel-draw");
const { frameTimes, makeReelVideo, VideoUnsupportedError } = await import("./reel-video");

const world = {} as ReelWorld;
const canvas = { getContext: () => ({}) } as unknown as HTMLCanvasElement;
const timeline = reelTimeline("2026 in travel", []);

describe("frameTimes", () => {
  it("gives a frame every thirtieth of a second, the last within the reel", () => {
    const times = frameTimes(1);
    expect(times).toHaveLength(30);
    expect(times[0]).toBe(0);
    expect(times.at(-1)).toBeCloseTo(29 / 30);
    expect(frameTimes(5.3)).toHaveLength(159);
    expect(frameTimes(0)).toEqual([0]);
  });
});

describe("makeReelVideo", () => {
  beforeEach(() => {
    Object.assign(encoder, { codec: "avc", asked: [], config: null, format: null, added: [], finalized: false, cancelled: false });
    vi.mocked(drawFrame).mockClear();
    vi.stubGlobal("VideoEncoder", class {});
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws every frame of the reel into an MP4, H.264 first", async () => {
    const progress: number[] = [];
    const blob = await makeReelVideo(world, timeline, { canvas, onProgress: (share) => progress.push(share) });
    const count = frameTimes(timeline.duration).length;
    expect(encoder.asked).toEqual([["avc", "vp9"]]);
    expect(encoder.config?.codec).toBe("avc");
    expect(encoder.format).toEqual({ fastStart: "in-memory" });
    expect(drawFrame).toHaveBeenCalledTimes(count);
    expect(encoder.added).toHaveLength(count);
    expect(encoder.added.every(([time, duration], index) => time === index / 30 && duration === 1 / 30)).toBe(true);
    expect(progress.at(-1)).toBe(1);
    expect(encoder.finalized).toBe(true);
    expect(blob.type).toBe("video/mp4");
    expect(new TextDecoder().decode((await blob.arrayBuffer()).slice(4, 8))).toBe("ftyp");
  });

  it("uses VP9 where the browser can't encode H.264", async () => {
    encoder.codec = "vp9";
    await makeReelVideo(world, timeline, { canvas });
    expect(encoder.config?.codec).toBe("vp9");
  });

  it("says when the browser can't make a video", async () => {
    encoder.codec = null;
    await expect(makeReelVideo(world, timeline, { canvas })).rejects.toBeInstanceOf(VideoUnsupportedError);
    vi.unstubAllGlobals();
    await expect(makeReelVideo(world, timeline, { canvas })).rejects.toBeInstanceOf(VideoUnsupportedError);
  });

  it("stops and lets go of the encoder when cancelled", async () => {
    const controller = new AbortController();
    const making = makeReelVideo(world, timeline, { canvas, signal: controller.signal, onProgress: (share) => { if (share >= 0.5) controller.abort(); } });
    await expect(making).rejects.toMatchObject({ name: "AbortError" });
    expect(encoder.cancelled).toBe(true);
    expect(encoder.finalized).toBe(false);
    expect(encoder.added.length).toBeLessThan(frameTimes(timeline.duration).length);
  });
});
