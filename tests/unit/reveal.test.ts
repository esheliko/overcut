import assert from "node:assert/strict";
import { test } from "node:test";
import { revealFrame, transitionMidFrame } from "../../apps/web/src/effects/reveal";

const TPS = 705_600_000;
const rate = { num: 30, den: 1 };
const sec = (s: number) => s * TPS;
// A clip from 8 s to 16 s (frames 240..479) with a 1 s transition in.
const clip = { start: sec(8), duration: sec(8), transition: { effect: "overcut.dissolve", version: 1, duration: sec(1), values: [] } } as unknown as Parameters<typeof revealFrame>[0];

test("reveal: a playhead already over the clip never moves (M4 UX rethink: see what you change)", () => {
  assert.equal(revealFrame(clip, 240, rate, "look"), null);
  assert.equal(revealFrame(clip, 479, rate, "look"), null);
});

test("reveal: a transition picked or changed always lands half way through it, even with the playhead on the clip or on the cut (M4 sim 8)", () => {
  // Was null ("the person chose that frame"): the owner saw no change, because a transition starts AT the cut and a playhead elsewhere shows none of it.
  assert.equal(revealFrame(clip, 300, rate, "transition"), 255);
  assert.equal(revealFrame(clip, 240, rate, "transition"), 255, "on the cut itself the transition is at 0%");
  assert.equal(revealFrame(clip, 255, rate, "transition"), 255);
  const plain = { start: sec(8), duration: sec(8) } as Parameters<typeof revealFrame>[0];
  assert.equal(revealFrame(plain, 300, rate, "transition"), null, "a removed transition leaves a playhead on the clip alone");
});

test("transitionMidFrame: half way through, clamped inside the clip; the cut when there is no transition", () => {
  assert.equal(transitionMidFrame(clip, rate), 255);
  assert.equal(transitionMidFrame({ start: sec(8), duration: sec(8) }, rate), 240);
  const short = { start: sec(2), duration: sec(0.5), transition: { duration: sec(3) } } as unknown as Parameters<typeof revealFrame>[0];
  assert.equal(transitionMidFrame(short, rate), 74);
  assert.equal(transitionMidFrame(clip, { num: 30000, den: 1001 }), 255); // 8.5 s at 29.97 = 254.7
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
