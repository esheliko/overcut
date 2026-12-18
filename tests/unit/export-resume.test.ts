import test from "node:test";
import assert from "node:assert/strict";
import { runExport, type ExportEnv } from "../../packages/engine-client/src/export/pipeline";
import { planExport, TICKS_PER_SECOND } from "../../packages/engine-client/src/export/plan";
import { memoryJobStore } from "../../packages/engine-client/src/export/job-store";
import { createExportQueue } from "../../packages/engine-client/src/export/queue";
import { decodeHeader, encodeEntry, hashText, isSegmentEnd, LOG_HEADER, newRecord, pickRecord, resumeProblem, sameConfig, segmentFramesOf, segmentsOf, slotFor } from "../../packages/engine-client/src/export/resume";
import { ExportError, type ExportJob, type ExportProgress, type ExportResult } from "../../packages/engine-client/src/export/types";
import type { Project } from "../../packages/engine-client/src/model.generated";
import { newEta, stepEta } from "../../apps/web/src/export/model";

const T = Number(TICKS_PER_SECOND);
function project(seconds = 10, fps: [number, number] = [30, 1]): Project {
  return {
    id: "p",
    name: "t",
    schema_version: 1,
    media: [{ id: "m", kind: "video", name: "pattern", uri: "test:pattern" }],
    sequences: [{ id: "s", name: "s", frame_rate: { num: fps[0], den: fps[1] }, resolution: { width: 320, height: 240 }, sample_rate: 48000, tracks: [{ id: "v", kind: "video", locked: false, muted: false, name: "V", clips: [{ id: "c", media: "m", start: 0, source_in: 0, duration: seconds * T }] }] }],
  } as unknown as Project;
}

test("segments: whole keyframe intervals of about 4 s, tiling the export; every segment starts on a keyframe", () => {
  const plan = planExport(project(10), { sequence: "s" });
  assert.equal(plan.keyframeEvery, 60);
  assert.equal(segmentFramesOf(plan), 120); // 4 s at 30 fps = 2 GOPs
  assert.equal(segmentFramesOf({ fpsNum: 30000, fpsDen: 1001, keyframeEvery: 60 }), 120); // 29.97: 120 frames rounded up to whole GOPs
  assert.equal(segmentFramesOf({ fpsNum: 25, fpsDen: 1, keyframeEvery: 50 }), 100);
  assert.deepEqual(segmentsOf(300, 120), [[0, 120], [120, 240], [240, 300]]);
  assert.deepEqual(segmentsOf(120, 120), [[0, 120]]);
  assert.ok(isSegmentEnd(119, 300, 120) && isSegmentEnd(299, 300, 120) && !isSegmentEnd(120, 300, 120));
});

test("job record: two slots, the newest readable one wins, a torn write loses nothing", async () => {
  assert.equal(slotFor(0), 0);
  assert.equal(slotFor(7), 1);
  const a = JSON.stringify({ id: "j", seq: 4, safeFrames: 120 });
  const b = JSON.stringify({ id: "j", seq: 5, safeFrames: 240 });
  assert.equal(pickRecord([a, b])?.safeFrames, 240);
  assert.equal(pickRecord([a, b.slice(0, 20)])?.safeFrames, 120); // the newer slot was torn by the killed tab
  assert.equal(pickRecord([null, "{"]), null);
  const store = memoryJobStore();
  const plan = planExport(project(10), { sequence: "s" });
  const rec = newRecord("j", project(10), { sequence: "s", sources: { m: new Blob([new Uint8Array(5)]) } }, plan, "vp09 + opus", 1000, "My film");
  assert.equal(rec.settings.creationTime, 1000, "the creation time is pinned at the first start, so a resumed file carries the same date");
  assert.equal("sources" in rec.settings, false, "files are not stored in the record");
  assert.deepEqual(rec.sources.m, { name: "", size: 5, lastModified: 0 });
  let r = await store.writeRecord(rec);
  r = await store.writeRecord({ ...r, safeFrames: 120 });
  r = await store.writeRecord({ ...r, safeFrames: 240 });
  assert.equal(r.seq, 2);
  assert.equal((await store.readRecord("j"))?.safeFrames, 240);
  store.files.set("j/record-0.json", "{\"id\":\"j\",\"se"); // the write of seq 2 went to slot 0: tear it
  assert.equal((await store.readRecord("j"))?.safeFrames, 120, "falls back to the other slot");
  assert.deepEqual((await store.list()).map((x) => x.id), ["j"]);
  await store.remove("j");
  assert.equal(await store.readRecord("j"), null);
});

test("chunk log: entries round-trip, a torn tail is ignored, truncate drops an unfinished segment", async () => {
  const e = encodeEntry({ key: true, timestamp: 33_333, duration: 33_334, data: new Uint8Array([1, 2, 3]) });
  assert.equal(e.byteLength, LOG_HEADER + 3);
  assert.deepEqual(decodeHeader(e.subarray(0, LOG_HEADER)), { key: true, timestamp: 33_333, duration: 33_334, bytes: 3 });
  assert.equal(decodeHeader(new Uint8Array(LOG_HEADER)), null);
  assert.equal(decodeHeader(e.subarray(0, 10)), null);
  const log = await memoryJobStore().openLog("j", "video");
  log.append(e);
  log.flush();
  const safe = log.size();
  log.append(encodeEntry({ key: false, timestamp: 66_667, duration: 33_333, data: new Uint8Array(100) }));
  log.truncate(safe);
  assert.equal(log.size(), safe);
  assert.deepEqual([...log.read(LOG_HEADER, 3)], [1, 2, 3]);
});

test("resume check: same snapshot, length, encoder and files resume; anything else starts over with a reason", () => {
  const p = project(10);
  const plan = planExport(p, { sequence: "s" });
  const file = new File([new Uint8Array(5)], "a.mp4", { lastModified: 7 });
  const rec = { ...newRecord("j", p, { sequence: "s", sources: { m: file } }, plan, "vp09 + opus", 1), safeFrames: 120, videoBytes: 999 };
  assert.equal(resumeProblem(rec, p, plan, "vp09 + opus", { m: file }), null);
  assert.match(resumeProblem(rec, project(11), planExport(project(11), { sequence: "s" }), "vp09 + opus", { m: file })!, /project/);
  assert.match(resumeProblem(rec, p, plan, "avc1 + opus", { m: file })!, /encoder/);
  assert.match(resumeProblem(rec, p, plan, "vp09 + opus", {})!, /missing/);
  assert.match(resumeProblem(rec, p, plan, "vp09 + opus", { m: new File([new Uint8Array(6)], "a.mp4", { lastModified: 7 }) })!, /changed/);
  assert.match(resumeProblem({ ...rec, safeFrames: 100 }, p, plan, "vp09 + opus", { m: file })!, /boundary/);
  assert.equal(resumeProblem({ ...rec, safeFrames: 100, pausedAt: 100 }, p, plan, "vp09 + opus", { m: file }), null, "a pause point is a valid resume point (W3-2)");
  assert.match(resumeProblem({ ...rec, safeFrames: 100, pausedAt: 90 }, p, plan, "vp09 + opus", { m: file })!, /boundary/);
  assert.equal(hashText("abc"), hashText("abc"));
  assert.notEqual(hashText("abc"), hashText("abd"));
  assert.ok(sameConfig({ codec: "avc1", description: "AA" }, { codec: "avc1", description: "AA" }));
  assert.ok(!sameConfig({ codec: "avc1", description: "AA" }, { codec: "avc1", description: "AB" }));
});

/** A segmented env whose "log" is an array of encoded frames; `killAt` makes render throw there (a killed tab). Deterministic fake encoder: a frame's bytes depend on the frames since its segment's encoder started. */
function segmentedEnv(plan: ReturnType<typeof planExport>, from: number, log: string[], store: { safe: number; bytes: number }, killAt?: number) {
  let sinceStart = 0;
  const events: string[] = [];
  let audio = 0;
  const env: ExportEnv<{ close(): void; i: number }> = {
    plan,
    segments: { from, size: segmentFramesOf(plan) },
    evaluate: (ticks, n) => ({ time: ticks, frame: 0, video_time: ticks, sample: 0, audio_samples: n, layers: [], audio: [] }) as never,
    render: async (_d, i) => {
      if (i === killAt) throw new ExportError("encode_failed", "killed");
      return { i, close: () => undefined };
    },
    mix: async () => undefined,
    video: {
      encode: (f, key) => {
        log.push(`${f.i}:${key ? "K" : "d"}:${sinceStart++}`);
        if (audio) events.push("video-after-audio");
      },
      ready: async () => undefined,
      flush: async () => undefined,
      segmentEnd: async (done) => {
        sinceStart = 0; // the next segment gets a fresh encoder
        store.safe = done;
        store.bytes = log.length;
        events.push(`seg:${done}`);
      },
    },
    audio: { encode: (_p, n) => void (audio += n), ready: async () => undefined, flush: async () => void events.push(`audio:${audio}`) },
    finish: async () => ({ fileBytes: log.length }),
    abort: async () => undefined,
    now: () => 0,
    peakQueue: () => 0,
  };
  return { env, events };
}

test("segmented loop: segment ends move the safe point, keyframes start every segment, the sound comes after the picture", async () => {
  const plan = planExport(project(10), { sequence: "s" });
  const log: string[] = [];
  const st = { safe: 0, bytes: 0 };
  const { env, events } = segmentedEnv(plan, 0, log, st);
  const progress: ExportProgress[] = [];
  const r = await runExport(env, new AbortController().signal, (p) => progress.push(p));
  assert.equal(r.frames, 300);
  assert.deepEqual(events, ["seg:120", "seg:240", "seg:300", `audio:${plan.totalSamples}`]);
  assert.deepEqual(log.filter((l) => l.includes(":K:")).map((l) => Number(l.split(":")[0])), [0, 60, 120, 180, 240]);
  assert.equal(progress.at(-1)?.phase, "finalizing");
});

test("THE resume rule: kill mid-segment, resume from the record, and the encoded stream equals an uninterrupted run", async () => {
  const plan = planExport(project(10), { sequence: "s" });
  const whole: string[] = [];
  await runExport(segmentedEnv(plan, 0, whole, { safe: 0, bytes: 0 }).env, new AbortController().signal, () => undefined);

  const log: string[] = [];
  const st = { safe: 0, bytes: 0 };
  await assert.rejects(runExport(segmentedEnv(plan, 0, log, st, 170).env, new AbortController().signal, () => undefined), /killed/);
  assert.equal(st.safe, 120, "the second segment was not finished: the record still says 120");
  log.length = st.bytes; // the log is cut back to the record
  const progress: ExportProgress[] = [];
  const again = segmentedEnv(plan, st.safe, log, st);
  await runExport(again.env, new AbortController().signal, (p) => progress.push(p));
  assert.deepEqual(log, whole, "same frames, same keyframes, same encoder state per segment");
  assert.equal(progress[0]!.framesDone, 120, "progress starts at the saved point (W1-2: at once, before the first new frame)");
  assert.ok(progress.every((p) => p.framesDone >= 120), "progress continues from the saved point");
  assert.deepEqual(again.events, ["seg:240", "seg:300", `audio:${plan.totalSamples}`]);
  // Lost work is less than one segment.
  assert.ok(170 - st.safe < segmentFramesOf(plan));
});

test("queue: one job at a time in arrival order; a cancelled waiting job never starts; places count running + waiting", async () => {
  const q = createExportQueue();
  const started: string[] = [];
  const pending: Array<(r: ExportResult) => void> = [];
  const job = (name: string) => async (): Promise<ExportJob> => {
    started.push(name);
    let resolve!: (r: ExportResult) => void;
    const result = new Promise<ExportResult>((r) => (resolve = r));
    pending.push(resolve);
    return { id: name, result, onProgress: () => () => undefined, cancel: () => undefined };
  };
  const a = q.add(job("a"));
  const b = q.add(job("b"));
  const c = q.add(job("c"));
  assert.deepEqual([a.place, b.place, c.place], [1, 2, 3]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(started, ["a"]);
  q.cancel(c.item.id);
  pending.shift()!({ fileName: "a" } as ExportResult);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(started, ["a", "b"]);
  pending.shift()!({ fileName: "b" } as ExportResult);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(started, ["a", "b"], "c was cancelled while waiting");
  assert.deepEqual(q.items().map((i) => i.state), ["done", "done", "cancelled"]);
  q.clear();
  assert.equal(q.items().length, 0);
});

test("ETA (R-03): a job that slows down late is not promised early; the figure follows the recent rate", () => {
  // 100 s of work at 1%/s, then the rest at 0.4%/s (the encoder throttles): the truth at 68% is (100-68)/0.4 = 80 s.
  const s = newEta();
  let f = 0;
  let shown: number | null = null;
  for (let ms = 0; f < 0.68; ms += 250) {
    f += (f < 0.5 ? 0.01 : 0.004) / 4;
    shown = stepEta(s, ms, Math.min(f, 0.68));
  }
  assert.ok(shown !== null);
  assert.ok(shown >= 60 && shown <= 100, `about 80 s left at 68%, shown ${shown}`);
  // And it does not jitter while the rate is steady.
  const t = newEta();
  const seen: number[] = [];
  for (let ms = 0; ms <= 40_000; ms += 250) { const v = stepEta(t, ms, ms / 100_000); if (v !== null && ms > 15_000) seen.push(v); }
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i]! <= seen[i - 1]! + 1, "counts down on a steady rate");
});

test("lane AP: a long finish keeps reporting, so the host's stall watchdog is not tripped while the file is written", async () => {
  const plan = planExport(project(10), { sequence: "s" });
  const { env } = segmentedEnv(plan, 0, [], { safe: 0, bytes: 0 });
  let clock = 0;
  let beats = 0;
  const progress: ExportProgress[] = [];
  const slow: typeof env = {
    ...env,
    now: () => (clock += 300),
    finish: async (beat) => {
      for (let i = 0; i < 5; i++) {
        beat?.();
        beats++;
      }
      return { fileBytes: 1 };
    },
  };
  await runExport(slow, new AbortController().signal, (p) => progress.push(p));
  const before = progress.length;
  assert.equal(beats, 5);
  // every beat (the clock moves 300 ms per call, over the 200 ms limit) produced a finalizing report after the last frame
  assert.ok(progress.filter((p) => p.phase === "finalizing").length >= 5, `finalizing reports ${before}`);
});
