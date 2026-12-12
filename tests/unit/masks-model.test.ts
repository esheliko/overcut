import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clip, Mask } from "@app/engine-client";
import {
  MAX_POINTS, STAR, TRIANGLE, addMaskOp, clampNum, freehandMask, isAnimated, newMask, numberOf, pictureBox, shapeOf, toMaskLocal, toPicture, withCorner, withNumber,
  withPoint, withToggledKey, withoutCorner,
} from "../../apps/web/src/masks/maskModel";

const m = (shape = shapeOf("ellipse")): Mask => newMask("0000000000000000000000000000000a", shape);

test("a new mask writes nothing but its id and shape, and reads the defaults", () => {
  const a = m();
  assert.deepEqual(Object.keys(a).sort(), ["id", "shape"]);
  assert.equal(numberOf(a, "x", 0), 0.5);
  assert.equal(numberOf(a, "opacity", 0), 1);
  assert.deepEqual(addMaskOp("c", a), { op: "add_mask", clip: "c", at: 1_000_000, mask: a });
});

test("the star and triangle presets are polygons the engine accepts", () => {
  assert.equal(STAR.length, MAX_POINTS);
  assert.equal(TRIANGLE.length, 3);
  for (const p of ["star", "triangle"] as const) {
    const s = shapeOf(p);
    assert.equal(s.kind, "polygon");
    if (s.kind === "polygon") assert.ok(s.points.every((q) => q.length === 2 && q.every((v) => Math.abs(v) <= 0.5)));
  }
});

test("typing a number sets it, and on an animated one writes the key at the playhead", () => {
  let a = withNumber(m(), "feather", 0.1, 0, 5);
  assert.equal(a.feather?.value, 0.1);
  assert.ok(!isAnimated(a, "feather"));
  a = withToggledKey(a, "feather", 100, 5); // diamond: a key holding 0.1 at t=100
  assert.ok(isAnimated(a, "feather"));
  a = withNumber(a, "feather", 0.3, 100, 5);
  assert.equal(numberOf(a, "feather", 100), 0.3);
  a = withToggledKey(a, "feather", 100, 5); // diamond again removes it
  assert.ok(!isAnimated(a, "feather"));
});

test("numbers are clamped to their ranges", () => {
  assert.equal(clampNum("width", -3), 0.01);
  assert.equal(clampNum("opacity", 4), 1);
  assert.equal(clampNum("rotation", 500), 180);
});

test("corners are added halfway, removed down to three, and moved within the allowed box", () => {
  const tri = m(shapeOf("triangle"));
  const four = withCorner(tri, 0)!;
  assert.equal((four.shape as { points: number[][] }).points.length, 4);
  assert.deepEqual((four.shape as { points: number[][] }).points[1], [0.25, 0]);
  assert.equal(withoutCorner(tri, 0), null);
  assert.equal((withoutCorner(four, 1)!.shape as { points: number[][] }).points.length, 3);
  assert.equal(withCorner(m(shapeOf("star")), 0), null); // already ten
  assert.equal(withCorner(m(), 0), null); // not a polygon
  const moved = withPoint(tri, 0, [9, -9]);
  assert.deepEqual((moved.shape as { points: number[][] }).points[0], [4, -4]);
});

test("a freehand outline needs 3 to 10 clicked points and becomes a polygon over the whole picture", () => {
  assert.equal(freehandMask("a", [{ x: 0, y: 0 }, { x: 1, y: 1 }]), null);
  const f = freehandMask("a", [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.5, y: 0.9 }])!;
  assert.deepEqual(f.shape, { kind: "polygon", points: [[-0.4, -0.4], [0.4, -0.4], [0, 0.4]] });
  assert.equal(f.width?.value, 1);
});

test("the picture box and the point conversions are inverses, also turned", () => {
  const clip = { id: "c", media: "m", start: 0, duration: 10, transform: { rotation: { value: 30 } } } as unknown as Clip;
  const box = pictureBox(clip, 0, { width: 1920, height: 1080 }, { width: 1920, height: 1080 });
  assert.ok(Math.abs(box.cx - 960) < 1e-6 && Math.abs(box.cy - 540) < 1e-6);
  assert.ok(Math.abs(box.angle - Math.PI / 6) < 1e-9);
  // the picture's centre maps back to (0.5, 0.5); a point at its right edge (turned) maps to x = 1
  const c = toPicture(box, box.cx, box.cy);
  assert.ok(Math.abs(c.x - 0.5) < 1e-9 && Math.abs(c.y - 0.5) < 1e-9);
  const r = toPicture(box, box.cx + (box.w / 2) * Math.cos(box.angle), box.cy + (box.w / 2) * Math.sin(box.angle));
  assert.ok(Math.abs(r.x - 1) < 1e-9 && Math.abs(r.y - 0.5) < 1e-9);
  // a picture point in a turned, resized mask's own box and back
  const v = { x: 0.4, y: 0.6, width: 0.5, height: 0.25, rotation: 20 };
  const local = toMaskLocal(v, { w: 1000, h: 500 }, { x: 0.4, y: 0.6 });
  assert.ok(Math.abs(local[0]) < 1e-9 && Math.abs(local[1]) < 1e-9);
  const edge = toMaskLocal(v, { w: 1000, h: 500 }, { x: 0.4 + (0.25 * Math.cos((20 * Math.PI) / 180) * 1000) / 1000, y: 0.6 + (0.25 * Math.sin((20 * Math.PI) / 180) * 1000) / 500 });
  assert.ok(Math.abs(edge[0] - 0.5) < 1e-9 && Math.abs(edge[1]) < 1e-9);
});
