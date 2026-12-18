import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clip, Project } from "@app/engine-client";
import { buildScene } from "../../apps/web/src/timeline/scene";

const T = 705_600_000;
const clip = (id: string, over: Partial<Clip> = {}): Clip => ({ id, media: "m", start: 0, source_in: 0, duration: 5 * T, ...over });
const seq = (id: string, tracks: Project["sequences"][number]["tracks"]): Project["sequences"][number] =>
  ({ id, name: id, frame_rate: { num: 30, den: 1 }, resolution: { width: 1280, height: 720 }, sample_rate: 48000, tracks });
const project = (innerAudio: Clip[], muted = false): Project => ({
  id: "p", name: "p", schema_version: 21, media: [{ id: "m", kind: "video", name: "a.mp4", uri: "u" }],
  sequences: [
    seq("outer", [{ id: "tv", kind: "video", name: "V1", clips: [clip("n", { media: "", nested: "inner" })], locked: false, muted: false }]),
    seq("inner", [{ id: "iv", kind: "video", name: "V1", clips: [clip("a")], locked: false, muted: false }, { id: "ia", kind: "audio", name: "A1", clips: innerAudio, locked: false, muted }]),
  ],
});

test("a nested clip is marked with sound (1) only when its inner sequence plays sound, silent is 2", () => {
  assert.equal(buildScene(project([clip("s")]), 0).nested[0], 1);
  assert.equal(buildScene(project([]), 0).nested[0], 2);
  assert.equal(buildScene(project([clip("s")], true), 0).nested[0], 2);
  assert.equal(buildScene(project([clip("s", { audio: { volume: 0 } })]), 0).nested[0], 2);
});

test("a reversed clip is flagged so its lane fades the waveform (its sound is silent while reversed)", () => {
  const p = project([clip("s", { reverse: true })]);
  const sc = buildScene(p, 1);
  assert.equal(sc.reversed.some((v) => v === 1), true);
  assert.equal(buildScene(project([clip("s")]), 1).reversed.some((v) => v === 1), false);
});
