/** Split into scenes (AI-11) and Remove silent parts (AI-07), `docs/features/scenes-silence.md`: the detectors on synthetic media. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { findSceneCuts, levelEnvelope, quietSpans, sceneFeatures, suggestQuietDb, yuvToTiny, SCENE_H, SCENE_W, LEVEL_STEP_SEC, type SceneFeature } from "../../packages/engine-client/src";
import type { Op, Project } from "../../packages/engine-client/src";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { extractOps, quietRanges, sceneSplitPlan, sceneTargetOf, silencePlan, silenceTargetOf } from "../../apps/web/src/timeline/smartCut";

const FPS = 30;

/** A textured "place": smooth colour waves whose look depends on `seed`; `dx` pans it sideways (pixels of a 32-wide frame). */
function place(seed: number, dx = 0, gain = 1, noise = 0): Uint8Array {
  const out = new Uint8Array(SCENE_W * SCENE_H * 4);
  let s = seed * 7919 + 1;
  const rnd = () => ((s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32);
  const base = [40 + ((seed * 53) % 170), 40 + ((seed * 97) % 170), 40 + ((seed * 31) % 170)];
  const fx = 0.15 + (seed % 5) * 0.07, fy = 0.2 + (seed % 3) * 0.11;
  for (let y = 0; y < SCENE_H; y++) for (let x = 0; x < SCENE_W; x++) {
    const w = Math.sin((x + dx) * fx + seed) * Math.cos(y * fy - seed);
    const p = (y * SCENE_W + x) * 4;
    for (let c = 0; c < 3; c++) out[p + c] = Math.max(0, Math.min(255, Math.round((base[c]! + 70 * w * (c === seed % 3 ? 1 : 0.5)) * gain + (rnd() - 0.5) * noise)));
    out[p + 3] = 255;
  }
  return out;
}
const mix = (a: Uint8Array, b: Uint8Array, t: number) => a.map((v, i) => Math.round(v * (1 - t) + b[i]! * t));
const feats = (frames: Uint8Array[]): SceneFeature[] => frames.map((f) => sceneFeatures(f));
const repeat = (n: number, f: (i: number) => Uint8Array) => Array.from({ length: n }, (_, i) => f(i));
/** Cut frames found, within `tol` frames of each expected one, and nothing else. */
function assertCuts(found: number[], want: number[], tol = 1, what = ""): void {
  assert.equal(found.length, want.length, `${what}: found ${JSON.stringify(found)}, want ${JSON.stringify(want)}`);
  want.forEach((w, i) => assert.ok(Math.abs(found[i]! - w) <= tol, `${what}: cut ${i} at ${found[i]}, want ${w}`));
}
const cutsOf = (frames: Uint8Array[]) => findSceneCuts(feats(frames), { fps: FPS }).map((c) => c.frame);

test("hard cuts between three places are found on the exact frame", () => {
  const frames = [...repeat(45, (i) => place(1, i * 0.05, 1, 6)), ...repeat(60, (i) => place(2, i * 0.05, 1, 6)), ...repeat(50, (i) => place(3, -i * 0.05, 1, 6))];
  assertCuts(cutsOf(frames), [45, 105], 0, "hard cuts");
});

test("a steady pan, a shaky hand and a dark noisy scene are one scene each", () => {
  assertCuts(cutsOf(repeat(120, (i) => place(4, i * 0.6, 1, 4))), [], 0, "pan");
  assertCuts(cutsOf(repeat(120, (i) => place(5, Math.sin(i * 1.3) * 1.5, 1, 10))), [], 0, "shake");
  assertCuts(cutsOf(repeat(150, (i) => place(6, i * 0.1, 0.18, 14))), [], 0, "dark scene");
});

test("a camera flash (one white frame) is not a new scene", () => {
  const white = new Uint8Array(SCENE_W * SCENE_H * 4).fill(255);
  const frames = repeat(90, (i) => (i === 40 ? white : place(7, i * 0.05, 1, 6)));
  assertCuts(cutsOf(frames), [], 0, "flash");
});

test("a fade through black cuts in the black; a fade in at the start does not cut", () => {
  const a = place(8), b = place(9);
  const black = new Uint8Array(SCENE_W * SCENE_H * 4).map((_, i) => (i % 4 === 3 ? 255 : 0));
  const frames = [
    ...repeat(15, (i) => mix(black, a, i / 15)), // fade in from black at the start
    ...repeat(45, () => a), ...repeat(15, (i) => mix(a, black, (i + 1) / 15)), ...repeat(10, () => black), ...repeat(15, (i) => mix(black, b, (i + 1) / 15)), ...repeat(45, () => b),
  ];
  const found = findSceneCuts(feats(frames), { fps: FPS });
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0]!.kind, "fade");
  assert.ok(found[0]!.frame >= 60 + 10 && found[0]!.frame <= 60 + 30, `fade cut at ${found[0]!.frame}`);
});

test("a one-second dissolve between two places cuts near its middle", () => {
  const a = place(10), b = place(11);
  const frames = [...repeat(60, () => a), ...repeat(30, (i) => mix(a, b, (i + 1) / 31)), ...repeat(60, () => b)];
  const found = findSceneCuts(feats(frames), { fps: FPS });
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.ok(Math.abs(found[0]!.frame - 75) <= 6, `dissolve cut at ${found[0]!.frame}`);
});

test("cuts closer than the shortest scene keep the stronger one", () => {
  const frames = [...repeat(40, () => place(12)), ...repeat(5, () => place(13)), ...repeat(40, () => place(14))];
  assert.equal(cutsOf(frames).length, 1);
});

/** Mono at `rate`: talk-like tone bursts (`on` seconds) and room noise (`off`), as [kind, seconds] pairs. */
function talk(rate: number, parts: [("talk" | "quiet"), number][], noise = 0.003): Float32Array {
  const n = Math.round(parts.reduce((s, p) => s + p[1], 0) * rate);
  const out = new Float32Array(n);
  let at = 0, seed = 5;
  const rnd = () => ((seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32) - 0.5;
  for (const [kind, sec] of parts) {
    const len = Math.round(sec * rate);
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      out[at + i] = rnd() * noise * 2 + (kind === "talk" ? 0.2 * Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : 0);
    }
    at += len;
  }
  return out;
}

test("YUV planes to the tiny picture: grey stays grey, I420 and NV12 agree, a red half lands on the left", () => {
  const w = 64, h = 36, cw = w / 2, ch = h / 2;
  // I420: Y (w x h), U (cw x ch), V (cw x ch); left half red (Y 81, U 90, V 240), right half mid grey (Y 126, U 128, V 128).
  const i420 = new Uint8Array(w * h + 2 * cw * ch), nv12 = new Uint8Array(w * h + 2 * cw * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) i420[y * w + x] = nv12[y * w + x] = x < w / 2 ? 81 : 126;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const red = x < cw / 2;
    i420[w * h + y * cw + x] = red ? 90 : 128;
    i420[w * h + cw * ch + y * cw + x] = red ? 240 : 128;
    nv12[w * h + y * w + 2 * x] = red ? 90 : 128;
    nv12[w * h + y * w + 2 * x + 1] = red ? 240 : 128;
  }
  const a = yuvToTiny(i420, [{ offset: 0, stride: w }, { offset: w * h, stride: cw }, { offset: w * h + cw * ch, stride: cw }], false, w, h, new Uint8Array(SCENE_W * SCENE_H * 4));
  const b = yuvToTiny(nv12, [{ offset: 0, stride: w }, { offset: w * h, stride: w }], true, w, h, new Uint8Array(SCENE_W * SCENE_H * 4));
  assert.deepEqual([...a], [...b]);
  const px = (x: number, y: number) => [...a.subarray((y * SCENE_W + x) * 4, (y * SCENE_W + x) * 4 + 4)];
  const [r, g, bl] = px(4, 9);
  assert.ok(r! > 220 && g! < 40 && bl! < 40, `left is red: ${px(4, 9)}`);
  const grey = px(SCENE_W - 4, 9);
  assert.ok(Math.abs(grey[0]! - 128) < 4 && grey[0] === grey[1] && grey[1] === grey[2], `right is grey: ${grey}`);
  assert.equal(grey[3], 255);
});

test("level envelope: a full-scale sine reads about -3 dB, silence the floor", () => {
  const rate = 11_025;
  const x = new Float32Array(rate).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / rate));
  const env = levelEnvelope(x, rate);
  assert.ok(Math.abs(env[10]! + 3.01) < 0.2, String(env[10]));
  assert.equal(levelEnvelope(new Float32Array(1000), rate)[0], -100);
});

test("quiet stretches over 0.7 s are found, padded on the talking side; short pauses stay", () => {
  const rate = 11_025;
  const mono = talk(rate, [["quiet", 1.0], ["talk", 2], ["quiet", 0.4], ["talk", 2], ["quiet", 1.5], ["talk", 1], ["quiet", 2]]);
  const env = levelEnvelope(mono, rate);
  const db = suggestQuietDb(env);
  assert.ok(db > -50 && db < -24, `suggested ${db}`);
  const spans = quietSpans(env, { thresholdDb: db });
  assert.equal(spans.length, 3, JSON.stringify(spans));
  const near = (a: number, b: number, tol = 0.06) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
  near(spans[0]![0], 0); near(spans[0]![1], 1.0 - 0.15);
  near(spans[1]![0], 5.4 + 0.15); near(spans[1]![1], 6.9 - 0.15);
  near(spans[2]![0], 7.9 + 0.15); near(spans[2]![1], env.length * LEVEL_STEP_SEC);
});

test("a click inside a pause does not break it; a quieter setting finds less", () => {
  const rate = 11_025;
  const mono = talk(rate, [["talk", 1], ["quiet", 2], ["talk", 1]]);
  const at = Math.round(2 * rate);
  for (let i = 0; i < 200; i++) mono[at + i] = 0.5; // an 18 ms click
  const env = levelEnvelope(mono, rate);
  assert.equal(quietSpans(env, { thresholdDb: -35 }).length, 1);
  assert.equal(quietSpans(env, { thresholdDb: -70 }).length, 0);
});

// ---- the edits (apps/web/src/timeline/smartCut.ts) ----

const TK = 705_600_000;
const hx = (n: number) => n.toString(16).padStart(32, "0");
/** V1: the talk video [0, 9 s) linked to its sound on A1, then another clip [9, 12 s); V2: an overlay [5, 7 s); A2: music [0, 12 s). */
function talkProject(): Project {
  const c = (i: number, start: number, dur: number, media: string, link?: string) => ({ id: hx(100 + i), media, start: start * TK, source_in: 0, duration: dur * TK, ...(link ? { link } : {}) });
  const tr = (i: number, kind: string, clips: unknown[]) => ({ id: hx(i), kind, name: kind, locked: false, muted: false, hidden: false, clips });
  return {
    schema_version: 22, id: hx(1), name: "P",
    media: [{ id: hx(10), kind: "video", uri: "v", name: "talk.mp4", duration: 9 * TK, hash: null }, { id: hx(11), kind: "video", uri: "w", name: "b.mp4", duration: 9 * TK, hash: null },
      { id: hx(12), kind: "image", uri: "i", name: "logo.png", duration: null, hash: null }, { id: hx(13), kind: "audio", uri: "m", name: "song.mp3", duration: 60 * TK, hash: null }],
    sequences: [{ id: hx(2), name: "S", frame_rate: { num: 30, den: 1 }, resolution: { width: 1280, height: 720 }, sample_rate: 48_000, markers: [],
      tracks: [tr(3, "video", [c(0, 0, 9, hx(10), hx(900)), c(1, 9, 3, hx(11))]), tr(4, "video", [c(2, 5, 2, hx(12))]), tr(5, "audio", [c(3, 0, 9, hx(10), hx(900))]), tr(6, "audio", [c(4, 0, 12, hx(13))])] }],
  } as unknown as Project;
}

/** Applies split / delete / move in order like the engine (refusing an overlap) and returns each track's clips as [start s, duration s, link]. */
function run(p: Project, ops: Op[]): [number, number, string][][] {
  assert.equal(ops.length, 1, "one batch: one undo step");
  const tracks = p.sequences[0]!.tracks.map((t) => t.clips.map((c) => ({ id: c.id, start: c.start, duration: c.duration, link: c.link ?? "" })));
  const find = (id: string) => { for (const t of tracks) { const i = t.findIndex((c) => c.id === id); if (i >= 0) return { t, i }; } throw new Error(`no clip ${id}`); };
  for (const o of (ops[0] as { ops: Op[] }).ops) {
    if (o.op === "split") {
      const { t, i } = find(o.clip); const c = t[i]!;
      assert.ok(o.at > c.start && o.at < c.start + c.duration, "split inside the clip");
      t.splice(i + 1, 0, { id: o.new_id, start: o.at, duration: c.start + c.duration - o.at, link: o.new_link ?? c.link });
      c.duration = o.at - c.start;
    } else if (o.op === "delete") { const { t, i } = find(o.clip); t.splice(i, 1); }
    else if (o.op === "move") {
      const { t, i } = find(o.clip); const c = t[i]!;
      c.start = o.start;
      for (const x of t) assert.ok(x === c || x.start + x.duration <= c.start || x.start >= c.start + c.duration, `move of ${o.clip} overlaps`);
      t.sort((a, b) => a.start - b.start);
    } else throw new Error(`unexpected ${o.op}`);
  }
  return tracks.map((t) => t.map((c) => [Math.round((c.start / TK) * 100) / 100, Math.round((c.duration / TK) * 100) / 100, c.link] as [number, number, string]));
}

test("split into scenes: picture and its sound cut at each scene, the pieces linked pairwise, one batch", () => {
  const p = talkProject(), sc = buildScene(p);
  const i = sc.id.indexOf(hx(100));
  const plan = sceneSplitPlan(sc, i, [3 * TK, 6 * TK, 9 * TK - 10], () => hx(Math.floor(Math.random() * 1e9) + 5000));
  assert.equal(plan.scenes, 3); // the last cut is less than a frame from the end: skipped
  const [v1, , a1, a2] = run(p, plan.ops);
  assert.deepEqual(v1!.map((c) => c.slice(0, 2)), [[0, 3], [3, 3], [6, 3], [9, 3]]);
  assert.deepEqual(a1!.map((c) => c.slice(0, 2)), [[0, 3], [3, 3], [6, 3]]);
  for (let k = 0; k < 3; k++) assert.equal(v1![k]![2], a1![k]![2], `piece ${k} keeps its sound linked`);
  assert.equal(new Set(a1!.map((c) => c[2])).size, 3);
  assert.deepEqual(a2, [[0, 12, ""]], "music untouched");
});

test("remove silent parts: each quiet range out on every track, gaps closed, music left whole, one batch", () => {
  const p = talkProject(), sc = buildScene(p);
  const i = sc.id.indexOf(hx(103)); // the sound (linked to the picture)
  const plan = silencePlan(sc, i, [{ start: 2.5 * TK, end: 4.5 * TK }, { start: 6.5 * TK, end: 9 * TK }], "remove", () => hx(Math.floor(Math.random() * 1e9) + 5000));
  assert.equal(plan.parts, 2);
  assert.equal(plan.ticks, 4.5 * TK);
  const [v1, v2, a1, a2] = run(p, plan.ops);
  assert.deepEqual(v1!.map((c) => c.slice(0, 2)), [[0, 2.5], [2.5, 2], [4.5, 3]]);
  assert.deepEqual(a1!.map((c) => c.slice(0, 2)), [[0, 2.5], [2.5, 2]]);
  assert.equal(v1![1]![2], a1![1]![2]);
  assert.deepEqual(v2!.map((c) => c.slice(0, 2)), [[3, 1.5]], "the overlay keeps its place over the picture, its quiet part goes with it");
  assert.deepEqual(a2, [[0, 12, ""]], "music untouched");
});

test("remove silent parts, split only: cuts around each quiet part and returns the quiet pieces", () => {
  const p = talkProject(), sc = buildScene(p);
  const i = sc.id.indexOf(hx(100));
  const plan = silencePlan(sc, i, [{ start: 2.5 * TK, end: 4.5 * TK }, { start: 6.5 * TK, end: 9 * TK }], "split", () => hx(Math.floor(Math.random() * 1e9) + 5000));
  const [v1, v2, a1] = run(p, plan.ops);
  assert.deepEqual(v1!.map((c) => c.slice(0, 2)), [[0, 2.5], [2.5, 2], [4.5, 2], [6.5, 2.5], [9, 3]]);
  assert.deepEqual(a1!.map((c) => c.slice(0, 2)), [[0, 2.5], [2.5, 2], [4.5, 2], [6.5, 2.5]]);
  assert.deepEqual(v2!.map((c) => c.slice(0, 2)), [[5, 2]]);
  assert.equal(plan.quiet.length, 4, "two quiet pieces of the picture and two of its sound");
});

test("quiet parts as frames inside the clip; the whole clip quiet is refused; targets", () => {
  const p = talkProject(), sc = buildScene(p);
  const i = sc.id.indexOf(hx(103));
  const r = quietRanges(sc, i, [[0.01, 1.004], [8.85, 9.2]], 0, TK);
  assert.deepEqual(r.map((x) => [x.start / TK, x.end / TK]), [[0, 1], [8.866666666666667, 9]].map(([a, b]) => [Math.round(a! * 30) / 30, b]));
  assert.equal(silencePlan(sc, i, [{ start: 0, end: 9 * TK }], "remove", () => hx(1)).why, "all");
  assert.equal(silencePlan(sc, i, [], "remove", () => hx(1)).why, "none");
  assert.deepEqual(extractOps(sc, [], () => hx(1)), []);
  assert.equal(sceneTargetOf(p, new Set([hx(100)])), hx(100));
  assert.equal(sceneTargetOf(p, new Set([hx(100), hx(103)])), hx(100), "a picture with its own sound");
  assert.equal(sceneTargetOf(p, new Set([hx(102)])), null, "a photo has no scenes");
  assert.equal(sceneTargetOf(p, new Set([hx(100), hx(101)])), null, "two videos: pick one");
  assert.equal(silenceTargetOf(p, new Set([hx(100)])), hx(103), "a picture's linked sound");
  assert.equal(silenceTargetOf(p, new Set([hx(102)])), null);
});

test("analysis API: progress reaches the caller, the answer resolves, cancel tells the worker and rejects", async () => {
  const { createAnalysisApi, AnalysisError } = await import("../../packages/engine-client/src");
  type W = { postMessage(m: { type: string }): void; onmessage: ((e: { data: unknown }) => void) | null; onerror: ((e: unknown) => void) | null; terminate(): void; sent: string[]; ended: boolean };
  const workers: W[] = [];
  const api = createAnalysisApi(() => { const w: W = { sent: [], ended: false, onmessage: null, onerror: null, postMessage: (m) => w.sent.push(m.type), terminate: () => { w.ended = true; } }; workers.push(w); return w as never; });
  const seen: number[] = [];
  const job = api.scenes({ projectJson: "{}", sequence: "s", clip: "c", sources: {}, frameTicks: 1 }, { onProgress: (d) => seen.push(d) });
  const w = workers[0]!;
  assert.deepEqual(w.sent, ["scenes"]);
  w.onmessage!({ data: { type: "progress", done: 0.5 } });
  w.onmessage!({ data: { type: "scenes", cuts: [30], kinds: ["cut"], frames: 90, ms: 5 } });
  assert.deepEqual((await job).cuts, [30]);
  assert.deepEqual(seen, [0.5]);
  assert.ok(w.ended);
  const ctl = new AbortController();
  const job2 = api.levels({ projectJson: "{}", sequence: "s", clip: "c", sources: {} }, { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(job2, (e: unknown) => e instanceof AnalysisError && e.code === "cancelled");
  assert.deepEqual(workers[1]!.sent, ["levels", "cancel"]);
  const job3 = api.levels({ projectJson: "{}", sequence: "s", clip: "c", sources: {} });
  workers[2]!.onmessage!({ data: { type: "error", code: "no_audio", message: "x" } });
  await assert.rejects(job3, (e: unknown) => e instanceof AnalysisError && e.code === "no_audio");
});
