import assert from "node:assert/strict";
import { test } from "node:test";
import type { Keyframe } from "@app/engine-client";
import { asBezier, clampKeyTime, curvePath, curveRange, dragHandle, ease, fitView, fromX, fromY, handlesOf, hitTest, panTime, toX, toY, zoomTime } from "../../apps/web/src/keyframes/graphModel";
import { copyKeys, pasteKeyOps } from "../../apps/web/src/keyframes/clipboard";
import { evalAnimated, EASE_IN_OUT } from "../../apps/web/src/inspector/keyframeModel";

const lin = { kind: "linear" } as const;
const keys: Keyframe[] = [
  { t: 0, v: 0, easing: EASE_IN_OUT },
  { t: 1000, v: 1, easing: { kind: "hold" } },
  { t: 2000, v: 0.5, easing: lin },
  { t: 3000, v: 0.25 },
];
const view = fitView(keys, 3000, 0, 1, 320, 180, 14);

test("ease: linear is identity, hold steps, a bezier hits its ends and agrees with the inspector's evaluation", () => {
  assert.equal(ease(lin, 0.3), 0.3);
  assert.equal(ease(undefined, 0.7), 0.7);
  assert.equal(ease({ kind: "hold" }, 0.99), 0);
  assert.ok(Math.abs(ease(EASE_IN_OUT, 0)) < 1e-9);
  assert.ok(Math.abs(ease(EASE_IN_OUT, 1) - 1) < 1e-9);
  assert.ok(Math.abs(ease(EASE_IN_OUT, 0.5) - 0.5) < 1e-6); // symmetric curve
  for (const x of [0.1, 0.25, 0.6, 0.9]) assert.ok(Math.abs(ease(EASE_IN_OUT, x) - evalAnimated({ value: 0, keys }, 0, x * 1000)) < 1e-6);
});

test("view maps time and value to pixels and back; fit shows the whole clip and every value with a margin", () => {
  assert.equal(view.t0, 0);
  assert.equal(view.t1, 3000);
  assert.ok(view.v0 < 0 && view.v1 > 1);
  for (const [t, v] of [[0, 0], [1500, 0.5], [3000, 1]] as const) {
    assert.ok(Math.abs(fromX(view, toX(view, t)) - t) < 1e-9);
    assert.ok(Math.abs(fromY(view, toY(view, v)) - v) < 1e-9);
  }
  assert.equal(toX(view, 0), 14);
  assert.equal(toX(view, 3000), 320 - 14);
  assert.ok(toY(view, 1) < toY(view, 0)); // up is more
  // A flat curve (or no keys) still gets room to drag up and down.
  const flat = fitView([], 1000, 0.7, 1, 200, 100, 10);
  assert.ok(Math.abs(flat.v1 - flat.v0 - 1) < 1e-12);
  assert.ok(Math.abs((flat.v0 + flat.v1) / 2 - 0.7) < 1e-12);
});

test("curveRange includes bezier overshoot", () => {
  const over: Keyframe[] = [{ t: 0, v: 0, easing: { kind: "bezier", x1: 0.3, y1: 2, x2: 0.7, y2: 1 } }, { t: 10, v: 1 }];
  const [lo, hi] = curveRange(over)!;
  assert.equal(lo, 0);
  assert.ok(hi > 1.2);
  assert.equal(curveRange([]), null);
});

test("zoom and pan stay inside the clip and never closer than the minimum span", () => {
  const z = zoomTime(view, 2, 1500, 3000, 100);
  assert.equal(z.t1 - z.t0, 1500);
  assert.equal(z.t0, 750);
  const edge = zoomTime(view, 4, 0, 3000, 100);
  assert.equal(edge.t0, 0);
  const deep = zoomTime(view, 1000, 1500, 3000, 100);
  assert.equal(deep.t1 - deep.t0, 100);
  const out = zoomTime(z, 0.01, 1500, 3000, 100);
  assert.deepEqual([out.t0, out.t1], [0, 3000]);
  const p = panTime(z, 5000, 3000);
  assert.deepEqual([p.t0, p.t1], [1500, 3000]);
});

test("curvePath draws one exact piece per segment: C for a bezier, H+V for hold, L for linear, flat ends", () => {
  const d = curvePath(view, keys, 0);
  assert.match(d, /^M14 /);
  assert.equal((d.match(/C/g) ?? []).length, 1);
  assert.equal((d.match(/L/g) ?? []).length, 1);
  assert.match(d, /V/);
  assert.ok(d.endsWith(`H${306}`));
  assert.match(curvePath(view, [], 0.5), /^M14 [\d.]+H306$/);
});

test("handles: a key shows its outgoing and incoming handles; dragging one gives back the bezier, x clamped to [0, 1]", () => {
  const hs = handlesOf(view, keys, 0);
  assert.equal(hs.length, 1);
  assert.equal(hs[0]!.end, "out");
  assert.ok(Math.abs(hs[0]!.t - 420) < 1e-9); // x1 = .42 of the 1000-tick segment
  // Key 1: incoming from the bezier segment, outgoing is a hold (no handle).
  const h1 = handlesOf(view, keys, 1);
  assert.deepEqual(h1.map((h) => h.end), ["in"]);
  // Key 2: outgoing linear shows the straight-line handles (1/3), incoming hold none.
  const h2 = handlesOf(view, keys, 2);
  assert.deepEqual(h2.map((h) => h.end), ["out"]);
  assert.ok(Math.abs(h2[0]!.t - (2000 + 1000 / 3)) < 1e-6);
  // Round trip: dragging a handle to where it is changes nothing (to 4 decimals).
  const back = dragHandle(view, keys, 0, "out", hs[0]!.t, hs[0]!.v)!;
  assert.deepEqual(back, { kind: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 });
  const pulled = dragHandle(view, keys, 0, "out", -500, 0.5)!;
  assert.equal(pulled.kind, "bezier");
  if (pulled.kind === "bezier") { assert.equal(pulled.x1, 0); assert.equal(pulled.y1, 0.5); assert.equal(pulled.x2, 0.58); }
  const past = dragHandle(view, keys, 0, "in", 5000, 2)!;
  if (past.kind === "bezier") { assert.equal(past.x2, 1); assert.equal(past.y2, 2); assert.equal(past.x1, 0.42); }
  assert.equal(dragHandle(view, keys, 1, "out", 1500, 1), null); // hold
  assert.equal(dragHandle(view, keys, 3, "out", 1500, 1), null); // no segment after the last key
  assert.deepEqual(asBezier(lin), { x1: 1 / 3, y1: 1 / 3, x2: 2 / 3, y2: 2 / 3 });
  // A flat segment still has a visible handle (measured against a share of the view).
  const flat: Keyframe[] = [{ t: 0, v: 0.5, easing: lin }, { t: 100, v: 0.5 }];
  const fh = handlesOf(view, flat, 0)[0]!;
  assert.notEqual(toY(view, fh.v), toY(view, 0.5));
  const fb = dragHandle(view, flat, 0, "out", fh.t, fh.v)!;
  if (fb.kind === "bezier") assert.ok(Math.abs(fb.y1 - 1 / 3) < 1e-4);
});

test("hitTest: handles before keys, the nearest key within the 22 px radius, nothing outside", () => {
  const x1 = toX(view, 1000);
  const y1 = toY(view, 1);
  assert.deepEqual(hitTest(view, keys, [], x1 + 10, y1 - 10, 22), { kind: "key", i: 1 });
  assert.equal(hitTest(view, keys, [], x1 + 30, y1, 22), null);
  const hs = handlesOf(view, keys, 1);
  const hx = toX(view, hs[0]!.t);
  const hy = toY(view, hs[0]!.v);
  const hit = hitTest(view, keys, hs, hx, hy, 22);
  assert.equal(hit?.kind, "handle");
  // Two keys close together: the nearer one wins.
  const near: Keyframe[] = [{ t: 0, v: 0 }, { t: 30, v: 0 }];
  const v2 = fitView(near, 3000, 0, 1, 320, 180, 14);
  assert.deepEqual(hitTest(v2, near, [], toX(v2, 30) - 1, toY(v2, 0), 22), { kind: "key", i: 1 });
});

test("clampKeyTime snaps to frames and keeps a dragged key between its neighbours and inside the clip", () => {
  assert.equal(clampKeyTime(keys, 1, 1240, 100, 3000), 1200);
  assert.equal(clampKeyTime(keys, 1, -50, 100, 3000), 100); // one frame after key 0
  assert.equal(clampKeyTime(keys, 1, 2500, 100, 3000), 1900); // one frame before key 2
  assert.equal(clampKeyTime(keys, 3, 9000, 100, 3000), 3000);
  assert.equal(clampKeyTime(keys, 0, -400, 100, 3000), 0);
});

test("copy takes the selected keys (or all), re-based to 0; paste puts them at the playhead as one batch, clamped and inside the clip", () => {
  const tr = { opacity: { value: 1, keys: [{ t: 500, v: 0.2, easing: lin }, { t: 900, v: 0.8, easing: EASE_IN_OUT }, { t: 1500, v: 1 }] } };
  const all = copyKeys(tr, "opacity")!;
  assert.deepEqual(all.keys.map((k) => k.t), [0, 400, 1000]);
  assert.deepEqual(all.keys[2]!.easing, lin); // a missing easing is linear, made explicit
  const two = copyKeys(tr, "opacity", new Set([900, 1500]))!;
  assert.deepEqual(two.keys.map((k) => [k.t, k.v]), [[0, 0.8], [600, 1]]);
  assert.equal(copyKeys(tr, "rotation"), null);
  assert.equal(copyKeys(undefined, "opacity"), null);

  const op = pasteKeyOps("B", "opacity", all, 100, 1200)!;
  assert.equal(op.op, "batch");
  if (op.op !== "batch") return;
  assert.deepEqual(op.ops.map((o) => (o.op === "set_keyframe" ? [o.clip, o.prop, o.key.t, o.key.v] : null)), [["B", "opacity", 100, 0.2], ["B", "opacity", 500, 0.8], ["B", "opacity", 1100, 1]]);
  const cut = pasteKeyOps("B", "opacity", all, 300, 1200)!; // the last key would land at 1300, past the end: left out
  if (cut.op === "batch") assert.equal(cut.ops.length, 2);
});

test("paste onto another field clamps values to its range; scale keys both axes; nothing lands = null", () => {
  const cb = { field: "rotation" as const, keys: [{ t: 0, v: 45, easing: lin }, { t: 10, v: -30, easing: lin }] };
  const op = pasteKeyOps("C", "opacity", cb, 0, 100)!;
  if (op.op !== "batch") throw new Error("batch expected");
  assert.deepEqual(op.ops.map((o) => (o.op === "set_keyframe" ? o.key.v : null)), [1, 0]);
  const sc = pasteKeyOps("C", "scale_x", { field: "scale_x", keys: [{ t: 0, v: 2, easing: lin }] }, 5, 100)!;
  if (sc.op !== "batch") throw new Error("batch expected");
  assert.deepEqual(sc.ops.map((o) => (o.op === "set_keyframe" ? o.prop : null)), ["scale_x", "scale_y"]);
  assert.equal(pasteKeyOps("C", "opacity", cb, 500, 100), null);
});
