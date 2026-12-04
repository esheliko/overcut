import test from "node:test";
import assert from "node:assert/strict";
import { facts, isEmptyProject, lengths, mayStart, placeCard, stepDone, STEPS, type Box } from "../../apps/web/src/onboarding/guideModel";
import type { Clip, Project, Track } from "../../packages/engine-client/src/model.generated";

const clip = (id: string, duration: number, extra: Partial<Clip> = {}): Clip => ({ id, media: "m", start: 0, duration, source_in: 0, ...extra }) as Clip;
const track = (kind: Track["kind"], clips: Clip[]): Track => ({ id: `t${kind}`, kind, clips, locked: false, muted: false, name: kind }) as Track;
const project = (tracks: Track[], media = tracks.length ? 1 : 0): Project => ({ id: "p", media: Array.from({ length: media }, () => ({})), sequences: [{ tracks }] }) as unknown as Project;

test("guide: the five steps in order", () => assert.deepEqual([...STEPS], ["start", "trim", "music", "title", "export"]));

test("guide: an empty project is one with no media and no clips", () => {
  assert.equal(isEmptyProject(project([])), true);
  assert.equal(isEmptyProject(project([], 1)), false);
  assert.equal(isEmptyProject(project([track("video", [clip("a", 10)])])), false);
  assert.equal(isEmptyProject(null), false);
});

test("guide: each step ends on its own action", () => {
  const start = project([track("video", [clip("v", 240)]), track("audio", [clip("va", 240, { link: "L" })])]);
  const before = lengths(start);
  let f = facts(start, before);
  assert.equal(stepDone("start", f), true);
  assert.equal(stepDone("trim", f), false, "the linked sound is not music, nothing shorter yet");
  assert.equal(f.music, false);
  const trimmed = project([track("video", [clip("v", 120)]), track("audio", [clip("va", 120, { link: "L" })])]);
  assert.equal(stepDone("trim", facts(trimmed, before)), true);
  // A clip that arrives later is not a trim.
  assert.equal(stepDone("trim", facts(project([track("video", [clip("v", 240), clip("w", 10)])]), before)), false);
  const music = project([track("video", [clip("v", 120)]), track("audio", [clip("m", 500)])]);
  f = facts(music, lengths(music));
  assert.equal(f.music, true);
  assert.equal(stepDone("music", f), false, "added but not lowered");
  const lowered = project([track("video", [clip("v", 120)]), track("audio", [clip("m", 500, { audio: { volume: 0.4 } })])]);
  assert.equal(stepDone("music", facts(lowered, lengths(lowered))), true);
  const titled = project([track("text", [clip("t", 60, { text: { text: "Hello" } as Clip["text"] })])]);
  assert.equal(stepDone("title", facts(titled, new Map())), true);
  assert.equal(stepDone("export", facts(titled, new Map())), false, "export ends on the button, in the view");
});

test("guide: starts once, on a first run, in an empty project; automation only when opted in", () => {
  const base = { flag: null, trimHintSeen: false, automated: false, empty: true };
  assert.equal(mayStart(base), true);
  assert.equal(mayStart({ ...base, flag: "done" }), false);
  assert.equal(mayStart({ ...base, flag: "skipped" }), false);
  assert.equal(mayStart({ ...base, flag: "on", empty: false }), false);
  assert.equal(mayStart({ ...base, trimHintSeen: true }), false, "someone who has trimmed before is not a first-time user");
  assert.equal(mayStart({ ...base, automated: true }), false, "smoke tests keep their first screen");
  assert.equal(mayStart({ ...base, automated: true, flag: "on" }), true);
  assert.equal(mayStart({ ...base, automated: true, flag: "skipped" }), false, "skipped wins over the opt-in");
});

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("guide: the card never covers its target and stays on screen, 320 px to desktop", () => {
  const card = { w: 340, h: 190 };
  for (const view of [{ w: 320, h: 640 }, { w: 390, h: 844 }, { w: 1280, h: 800 }]) {
    const targets: Box[] = [
      { x: 10, y: 10, w: 80, h: 44 }, // top left
      { x: view.w - 100, y: 8, w: 90, h: 40 }, // Export, top right
      { x: 0, y: view.h - 60, w: view.w, h: 56 }, // bottom tool strip
      { x: 0, y: view.h * 0.55, w: view.w, h: view.h * 0.3 }, // the timeline
      { x: view.w / 2 - 60, y: view.h / 3, w: 120, h: 44 }, // the middle
    ];
    for (const t of targets) {
      const p = placeCard(t, card, view);
      const w = Math.min(card.w, view.w - 16);
      assert.ok(p.x >= 8 && p.x + w <= view.w - 8 && p.y >= 8 && p.y + card.h <= view.h - 8, `on screen ${JSON.stringify({ view, t, p })}`);
      assert.ok(!overlaps({ x: p.x, y: p.y, w, h: card.h }, t), `not over the target ${JSON.stringify({ view, t, p })}`);
    }
  }
  const none = placeCard(null, card, { w: 1280, h: 800 });
  assert.ok(none.x > 0 && none.y > 0);
});
