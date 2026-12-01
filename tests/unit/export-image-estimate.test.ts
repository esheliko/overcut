/** W3-4: picture size estimates against the sizes the wave-3 audit measured (docs/m2.1/journeys-w3.md), within +-35%. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateImageBytes, imageBytesPerPixel, type ImageFormatId } from "../../packages/engine-client/src/export/image-formats";

// The audit's 2 s project at 1920x1080: what the dialog chose and what the export really wrote.
const RECORDED: Array<{ id: ImageFormatId; w: number; h: number; frames: number; real: number; old: number }> = [
  { id: "seq-png", w: 1920, h: 1080, frames: 60, real: 17.5e6, old: 199e6 },
  { id: "apng", w: 720, h: 406, frames: 60, real: 3.85e6, old: 28.1e6 },
  { id: "still-png", w: 1920, h: 1080, frames: 1, real: 280e3, old: 3.32e6 },
  { id: "gif", w: 480, h: 270, frames: 30, real: 0.54e6, old: 2.14e6 },
];
const within = (got: number, real: number) => Math.abs(got - real) / real <= 0.35;

test("W3-4: the default model is within 35% of the audit's real sizes (it was 4x to 12x too high)", () => {
  for (const r of RECORDED) {
    const got = estimateImageBytes(r.id, r.w, r.h, r.frames);
    assert.ok(within(got, r.real), `${r.id}: estimated ${got}, real ${r.real}`);
  }
});

test("W3-4: a measured sample of the same footage (480 wide) gives the same answers; a busier sample scales them", () => {
  // What the browser's PNG encoder gives for this footage at 480 wide, by the model's own scaling.
  const sample = { width: 480, png: 0.27 };
  for (const r of RECORDED) assert.ok(within(estimateImageBytes(r.id, r.w, r.h, r.frames, sample), r.real), r.id);
  const busy = { width: 480, png: 2.7 };
  const a = estimateImageBytes("seq-png", 1920, 1080, 60, sample);
  const b = estimateImageBytes("seq-png", 1920, 1080, 60, busy);
  assert.ok(Math.abs(b / a - 10) < 0.01, "ten times the detail, ten times the bytes");
});

test("W3-4: bytes per pixel fall as the picture grows; JPEG and WebP use their own measured figure", () => {
  assert.ok(imageBytesPerPixel("still-png", 720) > imageBytesPerPixel("still-png", 1920));
  assert.equal(imageBytesPerPixel("still-jpeg", 480, { width: 480, png: 0.3, jpeg: 0.1 }), 0.1);
  // No JPEG encoder in the sample: the default JPEG/PNG ratio on the sample's PNG figure.
  assert.ok(imageBytesPerPixel("still-jpeg", 480, { width: 480, png: 0.27 }) < 0.27);
});
