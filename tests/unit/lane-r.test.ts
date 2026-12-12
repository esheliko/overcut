import assert from "node:assert/strict";
import { test } from "node:test";
import { clipKeyTimes } from "../../apps/web/src/inspector/keyframeModel";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { fixtureProject } from "../../apps/web/src/timeline/fixture";
import { MAX_RECENT, RECENT_KEY, loadRecent, noteRecent, withRecent } from "../../apps/web/src/effects/presets";

/** M4 lane R (design round): timeline marks for effects, masks and their keyframes; the effect picker's recently used list. */

test("clipKeyTimes: effect and mask keys count too, inside the clip, absolute, unique, ascending", () => {
  const clip = {
    start: 1000, duration: 500,
    transform: { opacity: { value: 1, keys: [{ t: 100, v: 0 }] } },
    effects: [{ id: "e", effect: "overcut.vignette", version: "1.0.0", values: [{ value: 0.6, keys: [{ t: 100, v: 0.2 }, { t: 300, v: 0.9 }] }, { value: 0, keys: [{ t: 900, v: 1 }] }] }],
    masks: [{ id: "m", shape: { kind: "ellipse" }, feather: { value: 0, keys: [{ t: 0, v: 0 }, { t: 450, v: 0.1 }] } }],
  } as unknown as Parameters<typeof clipKeyTimes>[0];
  assert.deepEqual(clipKeyTimes(clip), [1000, 1100, 1300, 1450]);
  assert.deepEqual(clipKeyTimes({ start: 0, duration: 10, transform: undefined, effects: [{ id: "e", effect: "x.y", version: "1.0.0", values: [{ value: 1 }] }] }), []);
});

test("the timeline scene counts effects (and how many are on) and masks per clip, and puts effect keys on the clip", () => {
  const p = fixtureProject({ tracks: 2, clipsPerTrack: 2 });
  const v = p.sequences[0]!.tracks.find((t) => t.kind === "video")!;
  const c = v.clips[0]!;
  c.effects = [
    { id: "a", effect: "overcut.vignette", version: "1.0.0", values: [{ value: 0.6, keys: [{ t: 0, v: 0 }] }] },
    { id: "b", effect: "overcut.grain", version: "1.0.0", enabled: false, values: [] },
  ] as never;
  c.masks = [{ id: "m", shape: { kind: "rectangle" } }] as never;
  const s = buildScene(p);
  const i = s.id.indexOf(c.id);
  assert.equal(s.fx[i], 2);
  assert.equal(s.fxOn[i], 1);
  assert.equal(s.masks[i], 1);
  assert.deepEqual(s.keys.get(i), [c.start / 705_600_000]);
  const other = s.id.indexOf(v.clips[1]?.id ?? "");
  if (other >= 0) assert.equal(s.fx[other], 0);
});

test("recently used effects: newest first, no repeats, at most six; a damaged store reads as empty", () => {
  let list: string[] = [];
  for (const id of ["a", "b", "c", "a", "d", "e", "f", "g"]) list = withRecent(list, id);
  assert.deepEqual(list, ["g", "f", "e", "d", "a", "c"]);
  assert.equal(list.length, MAX_RECENT);
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.deepEqual(loadRecent(store), []);
  noteRecent("x", store);
  noteRecent("y", store);
  noteRecent("x", store);
  assert.deepEqual(loadRecent(store), ["x", "y"]);
  mem.set(RECENT_KEY, "{not json");
  assert.deepEqual(loadRecent(store), []);
  mem.set(RECENT_KEY, JSON.stringify([1, "z", null]));
  assert.deepEqual(loadRecent(store), ["z"]);
});
