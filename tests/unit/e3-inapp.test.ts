import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error -- plain .mjs perf tooling, no types
import { projectOps, projectTicks, PROJECTS, TICKS as TICKS_MJS } from "../perf/projects.mjs";
// @ts-expect-error -- plain .mjs perf tooling, no types
import { byKey, judge as judgeMjs, METRICS } from "../perf/metrics.mjs";
import { E3, E3_BARS, TICKS, e3Ops, guessTier, judge, pct, seekTargets, TIERS } from "../../apps/web/src/diagnostics/e3project";

const ids = { seq: "s", media: "m", v1: "v1", a1: "a1", remove: ["c1", "c2"] };

test("the in-app E3 project is exactly the ops of tests/perf/e3.mjs", () => {
  assert.equal(TICKS, TICKS_MJS);
  assert.deepEqual(JSON.parse(JSON.stringify(e3Ops(ids))), projectOps("e3", ids));
  assert.equal(E3.name, PROJECTS.e3.name);
  assert.equal(E3.clips * E3.clipSeconds * TICKS, projectTicks("e3"));
});

test("the quick (container) project is the same shape, shorter", () => {
  const ops = e3Ops({ seq: "s", media: "m", v1: "v1", a1: "a1" }, 6, { width: 640, height: 360 }) as unknown as { op: string; track?: string }[];
  assert.equal(ops.filter((o) => o.op === "insert_clip" && o.track === "v1").length, 6);
  assert.equal(ops.filter((o) => o.op === "insert_clip" && o.track === "a1").length, 6);
  assert.equal(ops.filter((o) => o.op === "add_track").length, 1);
  assert.equal(ops.filter((o) => o.op === "insert_clip" && o.track !== "v1" && o.track !== "a1").length, 1, "one overlay per minute");
});

test("the bars shown in the app are the e3 rows of tests/perf/metrics.mjs, judged the same way", () => {
  const rows = METRICS.filter((m: { key: string }) => m.key.startsWith("e3."));
  assert.deepEqual(E3_BARS.map((b) => b.key), rows.map((m: { key: string }) => m.key));
  for (const b of E3_BARS) {
    const m = byKey[b.key];
    assert.deepEqual({ label: b.label, unit: b.unit, better: b.better, budgets: b.budgets, note: b.note }, { label: m.label, unit: m.unit, better: m.better, budgets: m.budgets, note: m.note });
    for (const tier of TIERS) for (const v of [0, 0.5, 1, 16, 50, 51, 4000, undefined]) assert.equal(judge(b, v, tier), judgeMjs(m, v, tier), `${b.key} ${tier} ${v}`);
  }
});

test("tier guess, percentiles and seek targets match the scripts", () => {
  assert.equal(guessTier("Mozilla/5.0 (Linux; Android 14; SM-S921B) Mobile"), "mid");
  assert.equal(guessTier("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "laptop");
  assert.equal(pct([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(pct([], 0.5), undefined);
  const end = 54_000;
  assert.deepEqual(seekTargets(end), Array.from({ length: 20 }, (_, i) => Math.floor((((i * 7919) % 997) / 997) * end)));
});
