import assert from "node:assert/strict";
import { test } from "node:test";
import { E3_EXIT, judgeExit, runSources, SOURCE_LABEL, type E3Source } from "../../apps/web/src/diagnostics/e3project";

/** Fake steps: a clock that only moves when a step runs, and a log of the order. */
function fakeSteps(proxyMs = 1500) {
  const log: string[] = [];
  let clock = 0;
  let using: E3Source | undefined;
  let ready = false;
  return {
    log,
    steps: {
      now: () => clock,
      async use(source: E3Source) {
        log.push(`use:${source}`);
        if (source === "proxy" && !ready) { clock += proxyMs; ready = true; log.push("proxy-ready"); }
        using = source;
      },
      async measure(source: E3Source) {
        assert.equal(using, source, "the preview reads from the run's source before anything is timed");
        if (source === "proxy") assert.ok(ready, "the copy is complete before the timed play");
        log.push(`measure:${source}`);
        clock += 40_000;
        return { presented: 1200, dropped: 0, op_latency_p95_ms: 2 };
      },
    },
  };
}

test("the check makes the lighter copy before the timed play and records the source and build time", async () => {
  const f = fakeSteps();
  const out = await runSources(f.steps, false);
  assert.deepEqual(f.log, ["use:proxy", "proxy-ready", "measure:proxy"]);
  assert.equal(out.proxy?.source, "proxy");
  assert.equal(out.proxy?.t_proxy_ms, 1500);
  assert.equal(out.original, undefined);
});

test("with the original, the proxy run comes first and the original is recorded as such", async () => {
  const f = fakeSteps();
  const out = await runSources(f.steps, true);
  assert.deepEqual(f.log, ["use:proxy", "proxy-ready", "measure:proxy", "use:original", "measure:original"]);
  assert.deepEqual(Object.keys(out).filter((k) => out[k as E3Source]), ["proxy", "original"]);
  assert.equal(out.original?.source, SOURCE_LABEL.original);
  assert.equal(out.original?.t_proxy_ms, undefined);
});

test("a failed copy stops the check before anything is measured", async () => {
  const log: string[] = [];
  await assert.rejects(runSources({ now: () => 0, use: async () => { throw new Error("the lighter copy could not be made"); }, measure: async () => { log.push("measure"); return {}; } }, true));
  assert.deepEqual(log, []);
});

test("E3 is judged as worded: 0 dropped at 30 fps and edits <= 100 ms, with the proxy, on the laptop tier", () => {
  assert.deepEqual(E3_EXIT, { fps: 30, maxDropped: 0, maxOpLatencyMs: 100 });
  const run = (o: Record<string, number | string>) => ({ source: "proxy", presented: 1200, dropped: 0, op_latency_p95_ms: 1.1, ...o });
  assert.equal(judgeExit(run({}), "laptop").verdict, "pass");
  assert.equal(judgeExit(run({}), "desktop").verdict, "pass");
  assert.equal(judgeExit(run({ op_latency_p95_ms: 100 }), "laptop").verdict, "pass");
  assert.equal(judgeExit(run({ dropped: 1 }), "laptop").verdict, "fail");
  assert.equal(judgeExit(run({ op_latency_p95_ms: 101 }), "laptop").verdict, "fail");
  assert.equal(judgeExit(run({ presented: 0 }), "laptop").verdict, "fail", "nothing shown is not a pass");
  // The phone tiers and the original-file run are shown as information, with the same checks.
  const phone = judgeExit(run({ dropped: 148 }), "mid");
  assert.deepEqual(phone, { verdict: "info", frames: false, latency: true });
  assert.equal(judgeExit(run({ source: SOURCE_LABEL.original }), "laptop").verdict, "info");
});
