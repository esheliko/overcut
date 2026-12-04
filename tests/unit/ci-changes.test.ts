import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain .mjs script, no types
import { classify } from "../../scripts/ci-changes.mjs";

test("Markdown/docs only: nothing runs", () => {
  assert.deepEqual(classify(["README.md", "docs/ROADMAP.md", "docs/features/timeline.md"]), { docs: true, rust: false, code: false });
});

test("Markdown that lint, hooks or tests read is still checked", () => {
  for (const f of ["CLAUDE.md", "process/CHANGELOG.md", ".claude/skills/lead/SKILL.md"]) assert.equal(classify([f]).docs, false, f);
  assert.equal(classify(["docs/features/media-io.md"], (f: string) => f.endsWith("media-io.md")).docs, false);
});

test("process-only change: checks run, app build and Rust skipped", () => {
  assert.deepEqual(classify(["process/rules.json", "CLAUDE.md"]), { docs: false, rust: false, code: false });
});

test("TypeScript-only change skips the Rust parts but builds and smokes the app", () => {
  assert.deepEqual(classify(["apps/web/src/App.tsx", "docs/x.md"]), { docs: false, rust: false, code: true });
});

test("Rust, Cargo, fixtures or the CI workflow run everything", () => {
  for (const f of ["crates/model/src/lib.rs", "Cargo.lock", "rust-toolchain.toml", "tests/fixtures/a.mp4", ".github/workflows/ci.yml"]) {
    assert.deepEqual(classify([f]), { docs: false, rust: true, code: true }, f);
  }
});

test("no file list (unknown diff) runs everything", () => {
  assert.deepEqual(classify([]), { docs: false, rust: true, code: true });
});
