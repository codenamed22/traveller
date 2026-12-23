import { drawFrame, type ReelWorld } from "./reel-draw";
import { frameAt, reelSize, type ReelTimeline } from "./reel-timeline";

// Saving the reel as an MP4 in the browser: each frame drawn just as the preview draws it, 30 a second, and encoded
// with WebCodecs through Mediabunny (MPL-2.0), loaded only when a video is made. H.264 where the browser can encode it,
// otherwise VP9, at 3 Mbps: about 22 MB for a minute.
export const reelFps = 30;
const bitrate = 3_000_000;

export class VideoUnsupportedError extends Error {}

// The moments the frames show: every thirtieth of a second from the start, the last one within the reel.
export function frameTimes(duration: number, fps = reelFps) {
  return Array.from({ length: Math.max(1, Math.ceil(duration * fps - 1e-6)) }, (_, index) => index / fps);
}

// Lets the page repaint between frames, without the slowing a hidden tab puts on timers.
const breathe = () => new Promise<void>((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
  channel.port2.postMessage(null);
});

type Options = { onProgress?: (share: number) => void; signal?: AbortSignal; canvas?: HTMLCanvasElement };

export async function makeReelVideo(world: ReelWorld, timeline: ReelTimeline, { onProgress, signal, canvas }: Options = {}) {
  if (typeof VideoEncoder === "undefined") throw new VideoUnsupportedError();
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, getFirstEncodableVideoCodec } = await import("mediabunny");
  const { width, height } = reelSize;
  const quality = new Quality({ bitrate });
  const codec = await getFirstEncodableVideoCodec(["avc", "vp9"], { width, height, quality, frameRate: reelFps });
  if (!codec) throw new VideoUnsupportedError();
  const surface = canvas ?? Object.assign(document.createElement("canvas"), { width, height });
  const context = surface.getContext("2d");
  if (!context) throw new VideoUnsupportedError();

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const source = new CanvasSource(surface, { codec, quality });
  output.addVideoTrack(source, { frameRate: reelFps });
  const times = frameTimes(timeline.duration);
  try {
    await output.start();
    for (const [index, time] of times.entries()) {
      signal?.throwIfAborted();
      drawFrame(context, world, timeline, frameAt(timeline, time));
      await source.add(time, 1 / reelFps);
      onProgress?.((index + 1) / times.length);
      if (index % 4 === 3) await breathe();
    }
    signal?.throwIfAborted();
    await output.finalize();
  } catch (error) {
    if (output.state !== "finalized") await output.cancel().catch(() => undefined);
    throw error;
  }
  return new Blob([output.target.buffer!], { type: "video/mp4" });
}
