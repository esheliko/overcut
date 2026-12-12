import assert from "node:assert/strict";
import { test } from "node:test";
import { revealFrame } from "../../apps/web/src/effects/reveal";

const TPS = 705_600_000;
const rate = { num: 30, den: 1 };
const sec = (s: number) => s * TPS;
// A clip from 8 s to 16 s (frames 240..479) with a 1 s transition in.
const clip = { start: sec(8), duration: sec(8), transition: { effect: "overcut.dissolve", version: 1, duration: sec(1), values: [] } } as unknown as Parameters<typeof revealFrame>[0];

test("reveal: a playhead already over the clip never moves (M4 UX rethink: see what you change)", () => {
  assert.equal(revealFrame(clip, 240, rate, "look"), null);
  assert.equal(revealFrame(clip, 479, rate, "look"), null);
  assert.equal(revealFrame(clip, 300, rate, "transition"), null, "the person chose that frame, even for a transition");
});

test("reveal: off the clip, a look lands past the transition in, a transition half way through it", () => {
  assert.equal(revealFrame(clip, 0, rate, "look"), 270); // 8 s + 1 s
  assert.equal(revealFrame(clip, 480, rate, "look"), 270, "after the clip too");
  assert.equal(revealFrame(clip, 0, rate, "transition"), 255); // 8 s + 0.5 s
  const plain = { start: sec(8), duration: sec(8) } as Parameters<typeof revealFrame>[0];
  assert.equal(revealFrame(plain, 0, rate, "look"), 240, "no transition: the clip's first frame");
});

test("reveal: a transition longer than the clip still lands inside it", () => {
  const short = { start: sec(2), duration: sec(0.5), transition: { duration: sec(3) } } as unknown as Parameters<typeof revealFrame>[0];
  assert.equal(revealFrame(short, 0, rate, "look"), 74); // last frame of 60..74
});
