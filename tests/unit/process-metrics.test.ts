import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain .mjs script, no types
import { stalls, summarize, summaryLine } from "../../scripts/process-metrics.mjs";

const t = (h: number, m = 0) => `2026-12-05T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;

test("#389 shape: a push that never got a run stalls until the next push", () => {
  const commits = [{ sha: "a", at: t(17, 10) }, { sha: "b", at: t(17, 32) }, { sha: "m", at: t(22, 16) }];
  const runs = [{ sha: "a", completedAt: t(17, 34), conclusion: "failure" }, { sha: "m", completedAt: t(22, 30), conclusion: "success" }];
  const s = stalls(commits, runs, t(22, 33));
  assert.equal(s[0].kind, "no-run");
  assert.equal(s[0].minutes, 284);
  // the red on "a" came after "b" was pushed: superseded, not a stall
  assert.ok(!s.some((x: { sha: string; kind: string }) => x.sha === "a" && x.kind === "after-red"));
  assert.equal(s.find((x: { kind: string }) => x.kind === "after-green").minutes, 3);
});

test("a red verdict left alone is a stall until the fix is pushed", () => {
  const s = stalls([{ sha: "a", at: t(10) }, { sha: "b", at: t(11) }], [{ sha: "a", completedAt: t(10, 10), conclusion: "failure" }, { sha: "b", completedAt: t(11, 10), conclusion: "success" }], t(11, 12));
  assert.deepEqual(s.map((x: { kind: string; minutes: number }) => [x.kind, x.minutes]), [["after-red", 50], ["after-green", 2]]);
});

test("summary counts per PR and names the worst stall", () => {
  const prs = [
    { number: 1, commits: 1, runs: [{ conclusion: "success" }], merged: true, stalls: [{ minutes: 2, kind: "after-green" }], v2m: 2 },
    { number: 2, commits: 3, runs: [{ conclusion: "failure" }, { conclusion: "cancelled" }, { conclusion: "success" }], merged: true, stalls: [{ minutes: 45, kind: "after-red" }], v2m: 4 },
  ];
  const s = summarize(prs);
  assert.equal(s.pushesPerPr, 2);
  assert.equal(s.verifyPerPr, 2);
  assert.equal(s.red, 1);
  assert.equal(s.cancelled, 1);
  assert.equal(s.stallsOver, 1);
  assert.deepEqual(s.maxStall, { pr: 2, minutes: 45, kind: "after-red" });
  assert.match(summaryLine("m4", null, s), /1 stalls >30 min \(worst #2 45 min after-red\)/);
});
