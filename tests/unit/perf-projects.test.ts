import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error -- plain .mjs perf tooling, no types
import { MEDIA, PROJECTS, projectOps, projectTicks, TICKS } from "../perf/projects.mjs";
// @ts-expect-error -- plain .mjs perf tooling, no types
import { metricsOf } from "../perf/device.mjs";
// @ts-expect-error -- plain .mjs perf tooling, no types
import { byKey, judge } from "../perf/metrics.mjs";

/** M2-034: the E3 / E4 projects are what PERFORMANCE.md says (30 min 4K with an overlay, 2 h click-and-flash), in integer ticks, without overlaps. */
type Op = { op: string; track?: string; clip?: { id: string; start: number; source_in: number; duration: number } | string; frame_rate?: unknown; resolution?: { width: number; height: number } };
const ids = { seq: "s", media: "m", v1: "v1", a1: "a1", remove: ["old1", "old2"] };

for (const [which, minutes, tracks] of [["e3", 30, 3], ["e4", 120, 2]] as const) {
  test(`${which}: ${minutes} min, ${tracks} tracks, integer ticks, no overlaps, the imported clips removed first`, () => {
    const ops = projectOps(which, ids) as Op[];
    assert.deepEqual(ops.slice(0, 2).map((o) => [o.op, o.clip]), [["delete", "old1"], ["delete", "old2"]]);
    assert.equal(projectTicks(which), minutes * 60 * TICKS);
    const canvas = ops.find((o) => o.op === "set_canvas")!;
    assert.equal(canvas.resolution!.width, which === "e3" ? 3840 : 1280);
    const byTrack = new Map<string, { start: number; duration: number }[]>();
    for (const o of ops) {
      if (o.op !== "insert_clip" || typeof o.clip !== "object") continue;
      for (const v of [o.clip.start, o.clip.duration, o.clip.source_in]) assert.ok(Number.isSafeInteger(v), "ticks are integers");
      const list = byTrack.get(o.track!) ?? [];
      list.push(o.clip);
      byTrack.set(o.track!, list);
    }
    assert.equal(byTrack.size, tracks);
    for (const [track, clips] of byTrack) {
      clips.sort((a, b) => a.start - b.start);
      for (let i = 1; i < clips.length; i++) assert.ok(clips[i]!.start >= clips[i - 1]!.start + clips[i - 1]!.duration, `${track}: no overlap`);
      assert.ok(clips.at(-1)!.start + clips.at(-1)!.duration <= minutes * 60 * TICKS);
    }
    assert.equal(byTrack.get("v1")!.length, PROJECTS[which].clips);
    assert.equal(byTrack.get("v1")!.reduce((a, c) => a + c.duration, 0), minutes * 60 * TICKS, "V1 covers the whole length");
    if (which === "e3") assert.equal(ops.filter((o) => o.op === "add_track").length, 1);
    assert.ok(Array.isArray(MEDIA[PROJECTS[which].media]), "its media has a generator");
  });
}

test("device reports carry the E3 / E4 numbers into the catalog and are judged against their bars", () => {
  const m = metricsOf({ tests: { e3: { dropped_pct: 0.4, scrub_first_p50_ms: 42, op_latency_p95_ms: 9, peak_js_heap_mb: 600, late_p95_ms: 7 }, e4: { drift_max_frames: 0.6, drift_p99_frames: 0.3 } } });
  assert.deepEqual(Object.keys(m).sort(), ["e3.dropped_pct", "e3.late_p95_ms", "e3.op_latency_p95_ms", "e3.peak_js_heap_mb", "e3.scrub_first_p50_ms", "e4.drift_max_frames", "e4.drift_p99_frames"]);
  assert.equal(judge(byKey["e4.drift_max_frames"], 0.6, "laptop"), "pass");
  assert.equal(judge(byKey["e4.drift_max_frames"], 1, "laptop"), "fail", "one whole frame is not under one frame");
  assert.equal(judge(byKey["e3.dropped_pct"], 1.5, "laptop"), "fail");
});
