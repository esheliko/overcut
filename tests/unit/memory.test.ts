import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPS, capsFor, heapPressure, tierOf } from "../../apps/web/src/memory/policy";
import { checkHeap, memoryStats, registerMemoryClient, reportAllocationFailure, setMemoryTier, shedMemory, tierFromQuery, type Caps } from "../../apps/web/src/memory";
import { FrameCache, ThumbStore } from "../../apps/web/src/preview/scrubCache";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";
const IPAD_DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";

test("tiers: 4 GB Android is low, iPhone without deviceMemory is mid, laptop is high/mid", () => {
  assert.equal(tierOf({ userAgent: ANDROID, memoryGb: 4, cores: 8 }), "low");
  assert.equal(tierOf({ userAgent: ANDROID, memoryGb: 8, cores: 8 }), "mid");
  assert.equal(tierOf({ userAgent: IPHONE, cores: 6 }), "mid");
  assert.equal(tierOf({ userAgent: IPHONE, cores: 2 }), "mid", "an iPhone is never assumed low from a missing value");
  assert.equal(tierOf({ userAgent: IPAD_DESKTOP, touchPoints: 5, cores: 8 }), "mid");
  assert.equal(tierOf({ userAgent: IPAD_DESKTOP, touchPoints: 0, cores: 8, memoryGb: 16 }), "high");
  assert.equal(tierOf({ cores: 4, memoryGb: 8 }), "mid");
  assert.equal(tierOf({}), "high", "unknown counts as capable");
});

test("caps shrink with the tier and high equals the old fixed numbers", () => {
  for (const k of (Object.keys(CAPS.low) as (keyof Caps)[]).filter((k) => k !== "undoSteps")) { // undoSteps: 0 = unlimited, checked below
    assert.ok(CAPS.low[k] <= CAPS.mid[k] && CAPS.mid[k] <= CAPS.high[k], k);
  }
  assert.deepEqual([CAPS.low.undoSteps, CAPS.mid.undoSteps, CAPS.high.undoSteps], [300, 1000, 0]);
  assert.equal(capsFor("high").frameBytes, 192 * 1024 * 1024);
  assert.equal(capsFor("high").frameCount, 12);
  assert.equal(capsFor("high").thumbBitmaps, 600);
  assert.equal(capsFor("high").waveTileBytes, 64 * 1024 * 1024);
  // The whole rebuildable RAM budget of the low tier fits well under a 4 GB phone's share for one tab (~1 GB).
  const low = CAPS.low;
  assert.ok(low.frameBytes + low.waveTileBytes + low.memoryStoreBytes < 128 * 1024 * 1024);
});

test("query flag and heap pressure", () => {
  assert.equal(tierFromQuery("?mem=low"), "low");
  assert.equal(tierFromQuery("?mem=bogus"), undefined);
  assert.equal(heapPressure(80, 100), true);
  assert.equal(heapPressure(79, 100), false);
  assert.equal(heapPressure(1, 0), false);
});

test("registered caches get the tier's caps and are told to shed; a throwing cache does not stop the others", () => {
  const seen: string[] = [];
  const off = [
    registerMemoryClient({ name: "bad", apply: () => { throw new Error("x"); }, shed: () => { throw new Error("y"); } }),
    registerMemoryClient({ name: "ok", apply: (c) => seen.push(`apply:${c.frameCount}`), shed: (l, keep) => seen.push(`shed:${l}:${keep}`) }),
  ];
  setMemoryTier("low");
  shedMemory("soft", "test");
  shedMemory("hard", "test");
  off.forEach((f) => f());
  setMemoryTier(undefined);
  assert.deepEqual(seen.slice(0, 1), [`apply:${CAPS.high.frameCount}`], "first registration applies the detected tier");
  assert.ok(seen.includes("apply:4"));
  assert.ok(seen.includes("shed:soft:0.25") && seen.includes("shed:hard:0"));
});

test("an allocation failure sheds hard once per burst", () => {
  let hard = 0;
  const off = registerMemoryClient({ name: "c", apply: () => undefined, shed: (l) => { if (l === "hard") hard++; } });
  const before = memoryStats().failures;
  reportAllocationFailure("a"); reportAllocationFailure("b");
  off();
  assert.equal(memoryStats().failures, before + 2);
  assert.equal(hard, 1);
  assert.equal(checkHeap(0), false);
});

test("FrameCache.shed keeps a fraction and never drops a pinned frame; setBudget evicts at once", () => {
  const released: number[] = [];
  const mk = (index: number) => ({ index, release: () => released.push(index) });
  const c = new FrameCache(1000, 20, () => 10);
  const frames = Array.from({ length: 8 }, (_, i) => c.put("m", mk(i)));
  for (const f of frames.slice(1)) c.unpin(f); // frame 0 stays pinned (being drawn)
  c.shed(0.25); // keep 2
  assert.ok(c.size <= 3 && c.has("m", 0), `pinned frame survives, size ${c.size}`);
  assert.ok(released.length >= 5 && !released.includes(0));
  c.unpin(frames[0]!);
  c.shed(0);
  assert.equal(c.size, 0);
  assert.equal(c.usedBytes, 0);
  const d = new FrameCache(1000, 20, () => 10);
  for (let i = 0; i < 10; i++) d.unpin(d.put("m", mk(100 + i)));
  d.setBudget(1000, 4);
  assert.equal(d.size, 4);
});

test("ThumbStore.shed and setMax close bitmaps, oldest first", () => {
  const closed: number[] = [];
  const s = new ThumbStore<{ close(): void }>(100);
  for (let i = 0; i < 40; i++) s.add("m", i, { close: () => closed.push(i) }, 1, 1);
  s.setMax(20);
  assert.equal(s.size, 20);
  assert.deepEqual(closed.slice(0, 3), [0, 1, 2]);
  s.shed(0.25);
  assert.equal(s.size, 5);
  s.shed(0);
  assert.equal(s.size, 0);
  assert.equal(s.nearest("m", 30), undefined);
});

test("Android decoders hold few frames: the frame caches keep at most 3 there, on every tier (device run 1)", async () => {
  const { forDecoders, ANDROID_HELD_FRAMES } = await import("../../apps/web/src/memory/policy");
  const android = "Mozilla/5.0 (Linux; Android 16; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
  for (const tier of ["low", "mid", "high"] as const) {
    const c = forDecoders(capsFor(tier), android);
    assert.ok(c.frameCount <= ANDROID_HELD_FRAMES && c.streamFrames <= ANDROID_HELD_FRAMES, tier);
    assert.equal(c.thumbBitmaps, capsFor(tier).thumbBitmaps); // nothing else changes
  }
  assert.deepEqual(forDecoders(capsFor("high"), "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), capsFor("high"));
});
