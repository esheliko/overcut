import assert from "node:assert/strict";
import { test } from "node:test";
import { BOTTOM, Ladder, RUNGS, shrinkTo, TOP } from "../../apps/web/src/preview/ladder";

// Half-second windows: 15 frames due at 30 fps.
const clean = { presented: 15, dropped: 0, stalls: 0, layerDraws: 15 };
const dropping = { presented: 9, dropped: 6, stalls: 0, layerDraws: 9 };
const stalling = { presented: 15, dropped: 0, stalls: 6, layerDraws: 15 };
const meh = { presented: 14, dropped: 1, stalls: 0, layerDraws: 14 }; // 6.7 % dropped: neither bad nor clean

test("the ladder goes full -> proxy -> half -> light, video only (audio is never a rung)", () => {
  assert.deepEqual(RUNGS.map((r) => r.name), ["full", "proxy", "half", "light"]);
  assert.equal(RUNGS[TOP]!.scale, 1);
  assert.equal(RUNGS[BOTTOM]!.light, true);
  for (let i = 1; i < RUNGS.length; i++) assert.ok(RUNGS[i]!.scale <= RUNGS[i - 1]!.scale, "each rung is lighter or equal");
});

test("a bad window steps down one rung; the next window is skipped while the new source primes", () => {
  const l = new Ladder();
  assert.equal(l.observe(dropping), "down");
  assert.equal(l.rung, 1);
  assert.equal(l.observe(dropping), "stay", "settling window");
  assert.equal(l.observe(stalling), "down", "stalls alone also step down");
  assert.equal(l.observe(dropping), "stay");
  assert.equal(l.observe(dropping), "down");
  assert.equal(l.rung, BOTTOM);
  assert.equal(l.observe(clean), "stay"); // settle
  assert.equal(l.observe(dropping), "stay", "nothing below the bottom");
  assert.equal(l.downs, 3);
});

test("windows with too few frames (start, pause) say nothing", () => {
  const l = new Ladder();
  assert.equal(l.observe({ presented: 2, dropped: 3, stalls: 2, layerDraws: 2 }), "stay");
  assert.equal(l.rung, TOP);
});

test("steps up after enough clean windows; a meh window neither counts nor resets the count, a bad one does (W3-3)", () => {
  const l = new Ladder({}, 2);
  l.observe(clean); l.observe(clean); l.observe(clean);
  assert.equal(l.observe(meh), "stay", "meh does not count");
  assert.equal(l.observe(clean), "up", "but it does not reset either: 4 clean windows");
  assert.equal(l.rung, 1);
  const k = new Ladder({}, 2);
  k.observe(clean); k.observe(clean); k.observe(clean);
  assert.equal(k.observe(dropping), "down", "a bad window steps down");
  k.observe(clean); // settle
  k.observe(clean); k.observe(clean); k.observe(clean);
  assert.equal(k.observe(clean), "up", "and the count started over");
});

test("W3-3: on the light rung a few late pictures (the resize itself) no longer keep the ladder down for good", () => {
  const l = new Ladder({}, 0);
  // The heavy original: three bad windows take it to the bottom.
  for (let i = 0; i < 6 && l.rung < BOTTOM; i++) l.observe(dropping);
  assert.equal(l.rung, BOTTOM);
  // The load drops (the copy is complete) but the light rung's own resizing leaves ~4 % late pictures: it climbs anyway.
  const lightish = { presented: 15, dropped: 0, stalls: 1, layerDraws: 15 };
  let n = 0;
  while (l.rung > TOP && n < 200) { l.observe(n % 5 === 4 ? meh : lightish); n++; }
  assert.equal(l.rung, TOP, `back to full after ${n} windows`);
  assert.ok(l.ups >= 3);
});

test("relief (a lighter copy became complete): straight back to the proxy rung, then the usual rule tries full", () => {
  const l = new Ladder({}, BOTTOM);
  assert.equal(l.relief(), "up");
  assert.equal(RUNGS[l.rung]!.name, "proxy");
  assert.equal(l.observe(clean), "stay", "settling window");
  l.observe(clean); l.observe(clean); l.observe(clean);
  assert.equal(l.observe(clean), "up");
  assert.equal(l.rung, TOP);
  assert.equal(l.relief(), "stay", "nothing to relieve at the top");
  const f = new Ladder({}, BOTTOM);
  f.relief();
  f.observe(clean); // settle
  assert.equal(f.observe(dropping), "down", "a relief that does not hold steps down again");
  assert.equal(f.upAfter, 8, "and counts as a failed try (hysteresis)");
});

test("hysteresis: a try upwards that fails doubles the wait, up to the cap; holding resets it", () => {
  const l = new Ladder({}, 1);
  const up = () => { let n = 0; while (l.observe(clean) !== "up") n++; return n + 1; };
  assert.equal(up(), 4);
  l.observe(clean); // settle after the step up
  assert.equal(l.observe(dropping), "down", "the full rung did not hold");
  assert.equal(l.upAfter, 8);
  l.observe(clean); // settle after the step down
  assert.equal(up(), 8);
  l.observe(clean);
  l.observe(dropping);
  assert.equal(l.upAfter, 16);
  for (let i = 0; i < 6; i++) { l.observe(clean); up(); l.observe(clean); l.observe(dropping); }
  assert.equal(l.upAfter, 32, "capped");
  // A try that holds past the probe windows: back to the default wait.
  l.observe(clean);
  up();
  for (let i = 0; i < 4; i++) l.observe(clean);
  assert.equal(l.upAfter, 4);
  assert.equal(l.rung, TOP);
});

test("shrinkTo: never at scale 1, never upscales, keeps the aspect, even sizes", () => {
  assert.equal(shrinkTo(RUNGS[0]!, 3840, 2160, 960), undefined);
  assert.equal(shrinkTo(RUNGS[1]!, 3840, 2160, 960), undefined);
  assert.deepEqual(shrinkTo(RUNGS[2]!, 3840, 2160, 960), { width: 480, height: 270 });
  assert.deepEqual(shrinkTo(RUNGS[3]!, 2160, 3840, 1920), { width: 270, height: 480 });
  assert.equal(shrinkTo(RUNGS[2]!, 560, 316, 960), undefined, "already about the target: no resample");
  const s = shrinkTo(RUNGS[3]!, 1920, 1080, 400)!;
  assert.ok(s.width >= 160 && s.width % 2 === 0 && s.height % 2 === 0);
});

test("FP-2: bad windows at the bottom earn a try upwards after the wait; a failed try doubles the wait; a clean device then climbs to the top", () => {
  const l = new Ladder();
  for (let i = 0; i < 3; i++) { l.observe(dropping); l.observe(dropping); } // down, settle x3: at the bottom
  assert.equal(l.rung, BOTTOM);
  const waitAtBottom = l.stuckAfter;
  for (let i = 1; i < waitAtBottom; i++) assert.equal(l.observe(stalling), "stay", `bad window ${i} at the bottom`);
  assert.equal(l.observe(stalling), "up", "the lighter rungs did not help: try one up");
  assert.equal(l.rung, BOTTOM - 1);
  assert.equal(l.observe(stalling), "stay", "settling window");
  assert.equal(l.observe(stalling), "down", "the try did not hold");
  assert.equal(l.stuckAfter, waitAtBottom * 2, "so the next blind try waits twice as long");
  assert.equal(l.upAfter, waitAtBottom, "but a clean climb does not wait longer for it");
  l.observe(clean); // settle
  for (let i = 1; i < l.stuckAfter; i++) assert.equal(l.observe(dropping), "stay");
  assert.equal(l.observe(dropping), "up");
  // The device recovers (the copy is complete, the load is gone): clean windows climb all the way to "full".
  for (let k = 0; k < 400 && l.rung > TOP; k++) l.observe(clean);
  assert.equal(l.rung, TOP);
  // A mixed window at the bottom ("meh") breaks the run of bad ones.
  const m = new Ladder({}, BOTTOM);
  for (let i = 1; i < m.stuckAfter; i++) m.observe(dropping);
  m.observe(meh);
  assert.equal(m.observe(dropping), "stay");
  assert.equal(m.rung, BOTTOM);
});

test("PH-01: with nothing lighter to go to, the ladder stays on full and comes straight back to it (lower rungs would only add work)", () => {
  const l = new Ladder();
  for (let i = 0; i < 20; i++) assert.equal(l.observe(dropping, false), "stay");
  for (let i = 0; i < 20; i++) assert.equal(l.observe(stalling, false), "stay");
  assert.equal(l.rung, TOP);
  assert.equal(l.downs, 0);
  // Stepped down while a lighter source existed; it went away (the clip under the playhead changed): back to full at once.
  const k = new Ladder();
  k.observe(dropping);
  k.observe(clean);
  k.observe(dropping);
  assert.equal(k.rung, 2);
  assert.equal(k.observe(clean, false), "up");
  assert.equal(k.rung, TOP);
  assert.equal(k.observe(dropping, false), "stay");
});

test("PH-01: frames dropped so the sound could be prepared do not step the ladder down (lighter pictures do not make the sound faster)", () => {
  const l = new Ladder();
  const yielding = { presented: 9, dropped: 6, stalls: 0, layerDraws: 9, yielded: 6 };
  for (let i = 0; i < 10; i++) assert.equal(l.observe(yielding), "stay");
  assert.equal(l.rung, TOP);
  // Only the picture drops beyond the yields count: 6 dropped, 1 of them for the sound = 33 % still bad.
  assert.equal(l.observe({ ...dropping, yielded: 1 }), "down");
});
