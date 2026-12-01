/**
 * A synthetic test clip made on this device (the in-app E3 check on /diagnostics, docs/features/vfr-drift.md "Device run"): H.264 video with a
 * long GOP and moving detail so the decoder works, and a tone, muxed into an MP4 the app opens like any imported file. It replaces the ffmpeg
 * step of `tests/perf/e3.mjs`, so a phone or a laptop can run the check with nothing installed. Uses the platform encoder (hardware where the
 * browser has one), so it is quick on a device; in a container (software encode) a 4K clip takes about a minute.
 */
import { AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, canEncodeAudio, canEncodeVideo } from "mediabunny";

export interface TestClipOptions {
  width: number;
  height: number;
  fps: number;
  seconds: number;
  /** Seconds between keyframes (the E3 source: 2 s = GOP 60 at 30 fps). */
  keySeconds: number;
  /** Video bitrate (bits per second). */
  bitrate: number;
  /** Progress 0..1 (frames encoded). */
  progress?(f: number): void;
  /** Stop early (throws `cancelled`). */
  cancelled?(): boolean;
}

export const E3_CLIP: Omit<TestClipOptions, "progress" | "cancelled"> = { width: 3840, height: 2160, fps: 30, seconds: 10, keySeconds: 2, bitrate: 12_000_000 };

/** Encodes the clip and returns it as an MP4 `File`. Throws when this device has no H.264 encoder for that size. */
export async function makeTestClip(o: TestClipOptions): Promise<File> {
  if (!(await canEncodeVideo("avc", { width: o.width, height: o.height, bitrate: o.bitrate }))) throw new Error(`this device cannot encode ${o.width}x${o.height} H.264 (unsupported)`);
  const audioCodec = (await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48_000, bitrate: 96_000 })) ? "aac" : "opus";
  const canvas = new OffscreenCanvas(o.width, o.height);
  const g = canvas.getContext("2d", { alpha: false });
  if (!g) throw new Error("no 2D canvas (unsupported)");
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const video = new CanvasSource(canvas, { codec: "avc", bitrate: o.bitrate, keyFrameInterval: o.keySeconds, latencyMode: "quality" });
  const audio = new AudioSampleSource({ codec: audioCodec, bitrate: 96_000 });
  output.addVideoTrack(video, { frameRate: o.fps });
  output.addAudioTrack(audio);
  await output.start();
  try {
    const frames = Math.round(o.seconds * o.fps);
    // Audio first, one second per sample: a 330 Hz tone (the E3 source's sound).
    for (let s = 0; s < Math.ceil(o.seconds); s++) {
      const n = Math.min(48_000, Math.round((o.seconds - s) * 48_000));
      const data = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) data[i] = data[n + i] = 0.2 * Math.sin((2 * Math.PI * 330 * (s * 48_000 + i)) / 48_000);
      const sample = new AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate: 48_000, timestamp: s });
      await audio.add(sample);
      sample.close();
    }
    audio.close();
    for (let f = 0; f < frames; f++) {
      if (o.cancelled?.()) throw new Error("cancelled");
      paint(g, o.width, o.height, f, o.fps);
      await video.add(f / o.fps, 1 / o.fps);
      o.progress?.((f + 1) / frames);
    }
    video.close();
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => undefined);
    throw e;
  }
  return new File([target.buffer!], `e3-test-${o.width}x${o.height}.mp4`, { type: "video/mp4" });
}

/** A moving test picture: colour bars that slide, a grid of blocks whose shade changes per frame (motion everywhere), a frame counter. */
function paint(g: OffscreenCanvasRenderingContext2D, w: number, h: number, f: number, fps: number): void {
  const bars = ["#c0c0c0", "#c0c000", "#00c0c0", "#00c000", "#c000c0", "#c00000", "#0000c0"];
  const bw = w / bars.length;
  const shift = (f * w) / (fps * 8);
  for (let i = 0; i < bars.length + 1; i++) {
    g.fillStyle = bars[i % bars.length]!;
    g.fillRect(((i * bw + shift) % (w + bw)) - bw, 0, bw + 1, h * 0.6);
  }
  const cell = Math.max(8, Math.round(w / 48));
  for (let y = Math.round(h * 0.6); y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const v = (x * 7 + y * 13 + f * 29) % 255;
      g.fillStyle = `rgb(${v},${(v * 3) % 255},${255 - v})`;
      g.fillRect(x, y, cell, cell);
    }
  }
  g.fillStyle = "#000";
  g.fillRect(w * 0.04, h * 0.05, w * 0.3, h * 0.12);
  g.fillStyle = "#fff";
  g.font = `${Math.round(h * 0.09)}px sans-serif`;
  g.fillText(String(f), w * 0.05, h * 0.15);
}
