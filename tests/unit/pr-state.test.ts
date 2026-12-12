import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain .mjs script, no types
import { verifyVerdict, nextAction } from "../../scripts/pr-state.mjs";

const now = Date.parse("2026-12-05T20:00:00Z");
const ago = (m: number) => new Date(now - m * 60000).toISOString();
const base = { number: 389, base: "m4", state: "open", merged: false, mergeableState: "clean", pushedAt: ago(5), behindBy: 0, baseFiles: [] };

test("verdict: verify run wins; running jobs without verify are pending; cancelled counts as none", () => {
  assert.equal(verifyVerdict([]).verdict, "none");
  assert.equal(verifyVerdict([{ name: "smoke (1/5)", status: "in_progress", started_at: ago(3) }]).verdict, "pending");
  assert.equal(verifyVerdict([{ name: "verify", status: "completed", conclusion: "failure", started_at: ago(2), completed_at: ago(1) }]).verdict, "red");
  assert.equal(verifyVerdict([{ name: "verify", status: "completed", conclusion: "cancelled", started_at: ago(2) }]).verdict, "none");
  assert.equal(verifyVerdict([{ name: "verify", status: "completed", conclusion: "skipped", started_at: ago(2) }]).verdict, "none");
  assert.equal(verifyVerdict([
    { name: "verify", status: "completed", conclusion: "failure", started_at: ago(30), completed_at: ago(29) },
    { name: "verify", status: "completed", conclusion: "success", started_at: ago(5), completed_at: ago(4) },
  ]).verdict, "ok");
});

test("a conflicted PR is told no verdict will come (the #389 stall)", () => {
  const a = nextAction({ ...base, mergeableState: "dirty", verify: { verdict: "none" }, pushedAt: ago(240) }, now);
  assert.equal(a.code, "CONFLICT");
  assert.match(a.text, /no verdict will ever come/);
});

test("no run: wait first, then start one", () => {
  assert.equal(nextAction({ ...base, verify: { verdict: "none" }, pushedAt: ago(5) }, now).code, "WAIT");
  assert.equal(nextAction({ ...base, verify: { verdict: "none" }, pushedAt: ago(20) }, now).code, "NO_RUN");
});

test("pending, slow, red", () => {
  assert.equal(nextAction({ ...base, verify: { verdict: "pending", at: ago(10) } }, now).code, "WAIT");
  assert.equal(nextAction({ ...base, verify: { verdict: "pending", at: ago(60) } }, now).code, "SLOW");
  assert.equal(nextAction({ ...base, verify: { verdict: "red", url: "u" } }, now).code, "FIX");
});

test("green: merge when up to date or the base moved only by docs; update when it moved by code", () => {
  const ok = { ...base, verify: { verdict: "ok" } };
  assert.equal(nextAction(ok, now).code, "MERGE");
  assert.equal(nextAction({ ...ok, behindBy: 2, baseFiles: ["docs/m4/LEDGER.md", "README.md"] }, now).code, "MERGE");
  assert.equal(nextAction({ ...ok, behindBy: 1, baseFiles: ["crates/fx/src/lib.rs"] }, now).code, "UPDATE");
  assert.equal(nextAction({ ...ok, behindBy: 1, baseFiles: ["process/rules.json"] }, now).code, "UPDATE");
  assert.equal(nextAction({ ...ok, behindBy: 1, baseFiles: [] }, now).code, "UPDATE");
  assert.equal(nextAction({ ...ok, merged: true }, now).code, "DONE");
});
