import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runExport, type ExportEnv } from "../../packages/engine-client/src/export/pipeline";
import { planExport, TICKS_PER_SECOND } from "../../packages/engine-client/src/export/plan";
import { createExportQueue } from "../../packages/engine-client/src/export/queue";
import { newRecord, resumeProblem, sampleSources, segmentFramesOf } from "../../packages/engine-client/src/export/resume";
import { ExportError, type ExportJob, type ExportProgress, type ExportResult } from "../../packages/engine-client/src/export/types";
import type { Project } from "../../packages/engine-client/src/model.generated";
import { newEta, stepEta } from "../../apps/web/src/export/model";

const T = Number(TICKS_PER_SECOND);
const project = (seconds = 10): Project => ({
  id: "p",
  name: "t",
  schema_version: 1,
  media: [{ id: "m", kind: "video", name: "clip.mp4", uri: "kept:abc" }],
  sequences: [{ id: "s", name: "s", frame_rate: { num: 30, den: 1 }, resolution: { width: 320, height: 240 }, sample_rate: 48000, tracks: [{ id: "v", kind: "video", locked: false, muted: false, name: "V", clips: [{ id: "c", media: "m", start: 0, source_in: 0, duration: seconds * T }] }] }],
}) as unknown as Project;

test("W1-2: the kept copy of a picked file (same bytes, its own modified time) resumes; other bytes of the same size start over", async () => {
  const p = project();
  const plan = planExport(p, { sequence: "s" });
  const bytes = new Uint8Array(300_000).map((_, i) => (i * 7) % 251);
  const picked = new File([bytes], "clip.mp4", { lastModified: 1_600_000_000_000 });
  const kept = new File([bytes], "clip.mp4", { lastModified: 1_764_000_000_000 }); // the OPFS copy after the reload
  const rec = newRecord("j", p, { sequence: "s", sources: { m: picked } }, plan, "vp09 + opus", 0, undefined, await sampleSources({ m: picked }));
  assert.ok(rec.sources.m?.sample, "the record keeps a content sample");
  assert.equal(resumeProblem(rec, p, plan, "vp09 + opus", { m: kept }, await sampleSources({ m: kept })), null);
  const other = bytes.slice();
  other[other.length - 10] = 1; // same size, different tail
  const changed = new File([other], "clip.mp4", { lastModified: 1_600_000_000_000 });
  assert.match(resumeProblem(rec, p, plan, "vp09 + opus", { m: changed }, await sampleSources({ m: changed })) ?? "", /file changed/);
  // A record from before this change (no sample) keeps the old rule.
  const old = { ...rec, sources: { m: { name: "clip.mp4", size: bytes.length, lastModified: 1_600_000_000_000 } } };
  assert.match(resumeProblem(old, p, plan, "vp09 + opus", { m: kept }, await sampleSources({ m: kept })) ?? "", /file changed/);
});

function fakeEnv(seconds: number, from: number, opts: { pauseAfter?: number } = {}) {
  const plan = planExport(project(seconds), { sequence: "s" });
  const encoded: number[] = [];
  const segs: number[] = [];
  const env: ExportEnv<{ close(): void; i: number }> = {
    plan,
    segments: { from, size: segmentFramesOf(plan) },
    evaluate: (ticks, n) => ({ time: ticks, frame: 0, video_time: ticks, sample: 0, audio_samples: n, layers: [], audio: [] }) as never,
    render: async (_d, i) => ({ i, close: () => undefined }),
    mix: async () => undefined,
    video: { encode: (f) => void encoded.push(f.i), ready: async () => undefined, flush: async () => undefined, segmentEnd: async (d) => void segs.push(d) },
    audio: { encode: () => undefined, ready: async () => undefined, flush: async () => undefined },
    finish: async () => ({ fileBytes: 1 }),
    abort: async () => undefined,
    now: () => 0,
    peakQueue: () => 0,
    pauseRequested: opts.pauseAfter === undefined ? undefined : () => encoded.length >= opts.pauseAfter!,
  };
  return { env, encoded, segs, plan };
}

test("W1-2: a resumed export reports progress from the saved point at once, and encodes only the rest", async () => {
  const { env, encoded } = fakeEnv(10, 120);
  const progress: ExportProgress[] = [];
  const r = await runExport(env, new AbortController().signal, (p) => progress.push(p));
  assert.equal(progress[0]!.framesDone, 120, "the first progress is the saved point, not 0");
  assert.ok(progress.every((p) => p.resumedFrom === 120 && p.framesDone >= 120));
  assert.equal(encoded.length, 180);
  assert.equal(r.encodedFrames, 180);
});

test("T1-06: pause stops at the next segment end (nothing of a finished segment is lost) and the job resumes from there", async () => {
  const a = fakeEnv(10, 0, { pauseAfter: 130 });
  await assert.rejects(runExport(a.env, new AbortController().signal, () => undefined), (e: unknown) => e instanceof ExportError && e.code === "paused");
  assert.deepEqual(a.segs, [120, 240], "asked during the second segment: it finishes that segment, then stops");
  assert.equal(a.encoded.length, 240);
  const b = fakeEnv(10, 240);
  await runExport(b.env, new AbortController().signal, () => undefined);
  assert.equal(b.encoded.length, 60);
});

/** A job the test drives by hand: resolve, fail, or answer a pause the way the host does (the result rejects with `paused`). */
function handJob(name: string, log: string[]) {
  let resolve!: (r: ExportResult) => void;
  let reject!: (e: unknown) => void;
  const result = new Promise<ExportResult>((res, rej) => { resolve = res; reject = rej; });
  void result.catch(() => undefined);
  const job: ExportJob = { id: name, result, onProgress: () => () => undefined, cancel: () => reject(new ExportError("cancelled", "c")), pause: () => { log.push(`pause:${name}`); reject(new ExportError("paused", "p")); } };
  return { job, done: () => resolve({ fileName: name } as ExportResult), fail: () => reject(new ExportError("encode_failed", "x")) };
}

test("T1-06 queue: a queued job is listed at once; pause lets the next one run; resume queues it again; remove and cancel", async () => {
  const q = createExportQueue();
  const log: string[] = [];
  const jobs = new Map<string, ReturnType<typeof handJob>>();
  const begin = (name: string) => async () => { log.push(`start:${name}`); const j = handJob(name, log); jobs.set(name, j); return j.job; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const a = q.add(begin("a"), "A");
  q.add(begin("b"), "B");
  assert.deepEqual(q.items().map((i) => [i.label, i.state]), [["A", "running"], ["B", "queued"]], "visible from the moment it is queued");
  await tick();
  assert.equal(q.items()[0]!.jobId, "a", "the running item knows its job id (to resume or discard it later)");
  q.pause(a.item.id);
  await tick();
  assert.deepEqual(q.items().map((i) => i.state), ["paused", "running"]);
  assert.deepEqual(log, ["start:a", "pause:a", "start:b"]);
  q.resume(a.item.id, begin("a2"));
  assert.equal(q.items()[0]!.state, "queued", "waits for the running one");
  jobs.get("b")!.done();
  await tick();
  await tick();
  assert.deepEqual(q.items().map((i) => i.state), ["running", "done"]);
  jobs.get("a2")!.fail();
  await tick();
  assert.deepEqual(q.items().map((i) => i.state), ["failed", "done"]);
  q.remove(a.item.id);
  assert.deepEqual(q.items().map((i) => i.label), ["B"]);
  const c = q.add(begin("c"), "C");
  await tick();
  q.cancel(c.item.id);
  await tick();
  assert.equal(q.items().find((i) => i.label === "C")?.state, "cancelled");
  assert.equal(q.running(), null);
});

test("W1-4 ETA: on a recorded throughput trace the first figure is close to the real time left (not 3x it)", () => {
  // Recorded from a headless export (tests/unit/fixtures/export-progress-trace.json: [elapsed ms, frames done] per progress event, the first
  // second slow while decoder, compositor and encoder start). The estimate must be within 35% of the truth from its first appearance.
  const trace = JSON.parse(readFileSync(new URL("./fixtures/export-progress-trace.json", import.meta.url), "utf8")) as { total: number; points: Array<[number, number]> };
  const end = trace.points.at(-1)![0];
  const s = newEta();
  let first: { at: number; shown: number } | null = null;
  const errors: number[] = [];
  for (const [ms, frames] of trace.points) {
    const shown = stepEta(s, ms, frames / trace.total);
    if (shown === null) continue;
    const truth = (end - ms) / 1000;
    first ??= { at: ms, shown };
    if (truth > 3) errors.push(Math.abs(shown - truth) / truth);
  }
  assert.ok(first, "an estimate appears");
  const truth0 = (end - first.at) / 1000;
  assert.ok(first.at <= 4000, `the first estimate within 4 s (${first.at} ms)`);
  assert.ok(Math.abs(first.shown - truth0) <= 0.35 * truth0, `first estimate ${first.shown} s vs ${truth0.toFixed(1)} s left`);
  assert.ok(Math.max(...errors) <= 0.5, `never off by more than half (${Math.max(...errors).toFixed(2)})`);
});

test("W1-4 ETA: a slow start (decoder warm-up) does not inflate the first estimate", () => {
  // 1.5 s of warm-up at a fifth of the speed, then 6 frames/s steady for 360 frames: the truth is about 60 s.
  const s = newEta();
  let frames = 0;
  let first: number | null = null;
  let at = 0;
  for (let ms = 0; frames < 360; ms += 200) {
    frames = Math.min(360, frames + (ms < 1500 ? 0.24 : 1.2));
    const v = stepEta(s, ms, frames / 360);
    if (v !== null && first === null) { first = v; at = ms; }
  }
  assert.ok(first !== null);
  const truth = (360 - (at < 1500 ? at * 1.2 / 1000 : 1.8 + ((at - 1500) * 6) / 1000)) / 6;
  assert.ok(first <= truth * 1.35, `first estimate ${first} s, truth about ${truth.toFixed(0)} s`);
});
