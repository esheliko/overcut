import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
// @ts-expect-error plain .mjs script, no types
import { planShards, timingsFromLog, isSpec, SMOKE_DIR } from "../../scripts/smoke-shard.mjs";

type Shard = { seconds: number; files: string[] };

test("smoke shards: every spec file runs in exactly one shard (nothing skipped, nothing twice)", () => {
  const files = readdirSync(SMOKE_DIR).filter(isSpec).sort();
  assert.ok(files.length > 10);
  const timings = JSON.parse(readFileSync(`${SMOKE_DIR}/durations.json`, "utf8"));
  const shards: Shard[] = planShards(files, timings, 5);
  assert.equal(shards.length, 5);
  const all = shards.flatMap((s) => s.files).sort();
  assert.deepEqual(all, files);
  for (const s of shards) assert.ok(s.files.length > 0);
});

test("smoke shards: each printed path, used as a Playwright file filter (a regex), selects only its own spec", () => {
  const files: string[] = readdirSync(SMOKE_DIR).filter(isSpec);
  for (const f of files) {
    const re = new RegExp(`${SMOKE_DIR}/${f}`, "i");
    const hits = files.filter((g) => re.test(`/home/runner/work/overcut/overcut/${SMOKE_DIR}/${g}`));
    assert.deepEqual(hits, [f]);
  }
});

test("smoke shards: longest first onto the least loaded shard; unknown files get the median; deterministic", () => {
  const d = { "a.spec.ts": 100, "b.spec.ts": 60, "c.spec.ts": 50, "d.spec.ts": 10 };
  const s: Shard[] = planShards(["d.spec.ts", "c.spec.ts", "b.spec.ts", "a.spec.ts", "new.spec.ts"], d, 2);
  assert.deepEqual(s.map((x) => x.files), [["a.spec.ts", "c.spec.ts"], ["b.spec.ts", "d.spec.ts", "new.spec.ts"]]);
  assert.deepEqual(s.map((x) => x.seconds), [150, 130]);
  assert.deepEqual(planShards(["a.spec.ts"], {}, 3).map((x: Shard) => x.files.length), [1, 0, 0]);
  assert.throws(() => planShards(["a.spec.ts"], d, 0));
});

test("smoke shards: timings are read from Playwright list output, both projects summed", () => {
  const log = [
    "2026-12-04T18:26:40.9Z   ✓    1 [desktop] › tests/smoke/a.spec.ts:12:1 › does a thing (4.0s)",
    "2026-12-04T18:26:42.8Z   ✓    4 [phone] › tests/smoke/a.spec.ts:40:1 › install (771ms)",
    "2026-12-04T18:26:49.8Z   ✘    5 [desktop] › tests/smoke/b.spec.ts:4:1 › slow (1.5m)",
    "2026-12-04T18:26:49.8Z   Running 9 tests using 2 workers",
  ].join("\n");
  const t = timingsFromLog(log);
  assert.equal(Math.round(t["a.spec.ts"] * 1000), 4771);
  assert.equal(t["b.spec.ts"], 90);
});
