import assert from "node:assert/strict";
import { test } from "node:test";
import { MediaCache, MemoryStore, fingerprint } from "../../apps/web/src/media/cache";
import type { MediaHost } from "../../apps/web/src/media/host";
import { TICKS, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { INTERVALS, THUMB_H, THUMB_W, intervalFor } from "../../apps/web/src/media/thumbs";
import { BODY_H, MediaLayer, SLOW_PAINT_MS, drawFilmstrip } from "../../apps/web/src/timeline/media-layer";
import { buildScene } from "../../apps/web/src/timeline/scene";
import type { View } from "../../apps/web/src/timeline/view";
import { newProject } from "../../packages/engine-client/src/project";
import type { Palette } from "../../apps/web/src/timeline/draw";

// Lane AH (Eshel on the S24, APK 3): "sometimes while I'm scrubbing through the timeline, the thumbnails of the videos seem to refresh or flicker or hidden".
// Cause: while the view moved and two frames were more than 28 ms apart (a finger that paused for a moment counts), the filmstrip drew placeholders
// instead of the thumbnails it already had, until 120 ms after the motion stopped. Pixel check on the built app (360x640 touch scrub): 95 % blank frames before, 0 after.

// beginFrame arms a settle timer through window.setTimeout; pace() listens for pointers on window.
(globalThis as { window?: unknown }).window ??= { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: number) => clearTimeout(t), addEventListener() {}, removeEventListener() {} };

type Bmp = { width: number; height: number; close(): void; closed?: boolean; tag: string };
const bitmap = (tag: string): Bmp => ({ width: THUMB_W, height: THUMB_H, tag, close() { this.closed = true; } });
const host = { thumbnail: async (_m: unknown, sec: number) => bitmap(`t${sec}`) } as unknown as MediaHost;
const engine = { peaks: async () => { throw new Error("no audio here"); } } as never;

function setup() {
  const video: Probed = { kind: "video", durationTicks: 60 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: false, hasVideo: true };
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "file:///v.mp4", video, null));
  const v1 = p.sequences[0]!.tracks.find((t) => t.kind === "video")!;
  v1.clips.push({ id: "c".padStart(32, "0"), media: "m1", start: 0, source_in: 0, duration: 60 * TICKS, speed: { num: 1, den: 1 } } as typeof v1.clips[0]);
  const scene = buildScene(p);
  const clip = scene.id.indexOf("c".padStart(32, "0"));
  const layer = new MediaLayer(engine, host, new MediaCache(new MemoryStore()));
  const media = scene.mediaById.get("m1")!;
  return { scene, clip, layer, media, fp: fingerprint(media) };
}

/** A 2D context that records which bitmaps were drawn and how many placeholder rectangles. */
function recorder() {
  const drawn: string[] = []; let placeholders = 0;
  const ctx = { globalAlpha: 1, fillStyle: "", imageSmoothingEnabled: true, drawImage: (b: Bmp) => { drawn.push(b.tag); }, fillRect: () => { placeholders++; }, beginPath() {}, rect() {}, fill() {} };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn, placeholders: () => placeholders };
}
const pal = { tilePh: "rgba(255,255,255,0.1)" } as Palette;
const settle = async (layer: MediaLayer) => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 15)); void layer; };

/** Paint the clip's filmstrip at zoom `pps` and scroll `sx`; returns what was drawn. */
function paint(s: ReturnType<typeof setup>, pps: number, sx: number, now: number) {
  const v: View = { pps, scrollX: sx, scrollY: 0, width: 360, height: 200, gutter: 0 };
  const r = recorder();
  s.layer.beginFrame(v, now);
  drawFilmstrip(r.ctx, s.layer, s.scene, s.clip, -sx, 0, 360, 0, v, pal);
  s.layer.endFrame(now + 2); // a fast paint
  return r;
}

test("AH-1: thumbnails already drawn stay drawn while the view moves, even when frames come far apart (a paused finger)", async () => {
  const s = setup();
  (s.layer as { fadeMs: number }).fadeMs = 0;
  paint(s, 40, 0, 1000); // asks for the visible slots
  await settle(s.layer);
  const rest = paint(s, 40, 0, 1100);
  assert.ok(rest.drawn.length >= 3, `thumbnails at rest, got ${rest.drawn.length}`);
  assert.equal(rest.placeholders(), 0);
  // Scrub: the view moves by a few px per frame, with 40-60 ms gaps between frames (the finger pauses, or a preview decode holds the thread).
  let t = 1200;
  for (let i = 1; i <= 12; i++) {
    t += i % 3 === 0 ? 60 : 40;
    const f = paint(s, 40, i * 2, t);
    assert.ok(f.drawn.length >= 3, `frame ${i}: the filmstrip kept its pictures (drew ${f.drawn.length}, ${f.placeholders()} placeholders)`);
    assert.equal(s.layer.lean, false, `frame ${i}: a gap between frames is not a slow device`);
  }
});

test("AH-2: a slow paint while moving stops new requests but still draws what is in memory", async () => {
  const s = setup();
  (s.layer as { fadeMs: number }).fadeMs = 0;
  paint(s, 40, 0, 1000);
  await settle(s.layer);
  const v: View = { pps: 40, scrollX: 0, scrollY: 0, width: 360, height: 200, gutter: 0 };
  s.layer.beginFrame(v, 1100); s.layer.endFrame(1100 + SLOW_PAINT_MS + 10); // a slow paint
  const moved = paint(s, 40, 300, 1200); // far enough that new slots come into view
  assert.equal(s.layer.lean, true);
  assert.ok(moved.drawn.length > 0, "slots that are in memory still draw");
  const before = s.layer.thumbs.stats.generated;
  await settle(s.layer);
  assert.equal(s.layer.thumbs.stats.generated, before, "no new thumbnails were asked for while lean");
});

test("AH-3: after a zoom, a slot whose bitmap is not in memory yet shows the nearest cached frame instead of a blank tile", async () => {
  const s = setup();
  (s.layer as { fadeMs: number }).fadeMs = 0;
  paint(s, 40, 0, 1000);
  await settle(s.layer);
  const thumbW = (BODY_H * THUMB_W) / THUMB_H;
  assert.notEqual(intervalFor(40, thumbW), intervalFor(80, thumbW), "the zoom changes the slot grid");
  const zoomed = paint(s, 80, 0, 1100); // new interval: its bitmaps are only requested now
  assert.equal(zoomed.placeholders(), 0, "every slot has a stand-in from the old zoom");
  assert.ok(zoomed.drawn.length >= 3);
  await settle(s.layer);
  const iv = intervalFor(80, thumbW);
  assert.ok(s.layer.thumbs.peek(s.fp, iv, 1), "the new zoom's own bitmaps then arrive");
  assert.ok(INTERVALS[iv]! < INTERVALS[intervalFor(40, thumbW)]!);
});

test("AH-4: a full thumbnail cache lets go of the least recently drawn bitmaps, never the ones on screen", async () => {
  const s = setup();
  const t = s.layer.thumbs as unknown as { maxBitmaps: number };
  t.maxBitmaps = 4;
  (s.layer as { fadeMs: number }).fadeMs = 0;
  paint(s, 40, 0, 1000); await settle(s.layer); // slots 0-3 (3 s each, 120 px)
  paint(s, 40, 200, 1100); await settle(s.layer); // slots 1-4 on screen: slot 4 arrives and the cache passes its cap
  const r = paint(s, 40, 200, 1200);
  assert.equal(r.placeholders(), 0, "the slots on screen kept their bitmaps (slot 1 was the oldest loaded and used to go first)");
  assert.equal(s.layer.thumbs.peek(s.fp, intervalFor(40, (BODY_H * THUMB_W) / THUMB_H), 0), null, "slot 0, off screen, went instead");
});
