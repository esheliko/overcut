import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EDIT_ERRORS, editErrorKey } from "../../apps/web/src/timeline/editError";
const en = JSON.parse(readFileSync(new URL("../../apps/web/src/i18n/en/timeline.json", import.meta.url), "utf8")) as unknown;

const strings = en as Record<string, string>;
const variants = (): string[] => {
  const src = readFileSync(new URL("../../crates/timeline/src/apply.rs", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("pub enum OpError {"), src.indexOf("impl fmt::Display for OpError"));
  return [...body.matchAll(/^ {4}([A-Z][A-Za-z]+)\b/gm)].map((m) => m[1]!).filter((v) => v !== "Batch");
};

test("W5-2: every engine edit error has its own plain sentence", () => {
  const all = variants();
  assert.ok(all.length > 30, `parsed ${all.length} variants`);
  for (const v of all) {
    assert.ok((EDIT_ERRORS as readonly string[]).includes(v), `OpError::${v} has no sentence: add it to EDIT_ERRORS and timeline.err.${v}`);
    assert.equal(editErrorKey(new Error(v)), `timeline.err.${v}`);
  }
  for (const v of [...EDIT_ERRORS, "other"]) assert.ok(strings[`timeline.err.${v}`], `timeline.err.${v} missing in en/timeline.json`);
});

test("W5-2: no raw engine text reaches a toast", () => {
  const raw = [
    "Batch { index: 0, cause: OutOfRange }",
    "Batch { index: 3, cause: Batch { index: 0, cause: BeyondMedia } }",
    'Overlap { with: "0000000000000000000000000000000a" }',
    'TrackLocked("00000000000000000000000000000004")',
    "Error: OutOfRange",
    "something new the engine says one day",
    "",
  ];
  for (const r of raw) {
    const toast = strings["timeline.notPossible"]!.replace("{message}", strings[editErrorKey(new Error(r))]!);
    assert.doesNotMatch(toast, /Batch \{|cause:|\{|[A-Z][a-z]+[A-Z][a-zA-Z]+/, `${r} -> ${toast}`);
  }
  assert.equal(editErrorKey(new Error("Batch { index: 0, cause: OutOfRange }")), "timeline.err.OutOfRange");
  assert.equal(editErrorKey("Batch { index: 3, cause: Batch { index: 0, cause: BeyondMedia } }"), "timeline.err.BeyondMedia");
  assert.equal(editErrorKey(new Error("Weird")), "timeline.err.other");
});
