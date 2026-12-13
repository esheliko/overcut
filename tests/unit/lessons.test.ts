import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain .mjs script, no types
import { parseLessons, validateLessons, selectLessons, reviewLessons, MAX_ACTIVE } from "../../scripts/lessons.mjs";

const lesson = (id: string, tags: string, seen: number, check = "`scripts/x.mjs`") =>
  `### ${id} · ${tags} · Seen ${seen} (#1)\nRule: do the thing.\nWhy: it broke.\nCheck: ${check}\n`;
const ledger = (...ls: string[]) => `# Lessons\n\n## The loop\ntext\n\n## Active\n\n${ls.join("\n")}\n## Keep\n- x\n`;

test("parses only the Active section, with tags, seen count and fields", () => {
  const l = parseLessons(ledger(lesson("L-01", "ci, waiting", 2), lesson("L-02", "goldens", 1)));
  assert.equal(l.length, 2);
  assert.deepEqual(l[0].tags, ["ci", "waiting"]);
  assert.equal(l[0].seen, 2);
  assert.equal(l[1].Rule, "do the thing.");
  assert.deepEqual(validateLessons(l), []);
});

test("validation names bad headings, duplicates, missing fields and the cap", () => {
  const bad = parseLessons(ledger(lesson("L-01", "ci", 1), lesson("L-01", "ci", 1), "### L-03 no format\nRule: x\n", "### L-04 · ci · Seen 1 (#2)\nRule: x\n"));
  const p = validateLessons(bad);
  assert.ok(p.some((m: string) => m.includes("used twice")));
  assert.ok(p.some((m: string) => m.includes("bad heading")));
  assert.ok(p.some((m: string) => m.includes('L-04 is missing "Why:"')));
  const many = parseLessons(ledger(...Array.from({ length: MAX_ACTIVE + 1 }, (_, i) => lesson(`L-${String(i + 1).padStart(2, "0")}`, "x", 1))));
  assert.ok(validateLessons(many).some((m: string) => m.includes("over the cap")));
});

test("select picks by tag, most seen first; review escalates repeats that are still only an idea", () => {
  const l = parseLessons(ledger(lesson("L-01", "ci", 1), lesson("L-02", "goldens, ci", 3, "escalate: harness"), lesson("L-03", "git", 2)));
  assert.deepEqual(selectLessons(l, ["ci"]).map((x: { id: string }) => x.id), ["L-02", "L-01"]);
  assert.deepEqual(reviewLessons(l), ["ESCALATE L-02 (seen 3): escalate: harness"]);
});

test("the real ledger is well formed and under the cap", () => {
  const l = parseLessons(readFileSync(new URL("../../process/lessons.md", import.meta.url), "utf8"));
  assert.ok(l.length > 0, "no active lessons parsed");
  assert.deepEqual(validateLessons(l), []);
});
