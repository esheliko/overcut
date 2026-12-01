import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { MAX_KEPT, REPORT_CAP, buildCrashReport, clearKept, keepEnabled, keepReport, keptReports, noteAction, noteLog, noteProblem, redact, reportFileName, resetCrashState, setKeepEnabled } from "../../apps/web/src/errorScreen/crash";

beforeEach(resetCrashState);

test("file names and paths are removed from report text; our own script URLs in a stack stay", () => {
  assert.equal(redact("Could not decode holiday.mp4"), "Could not decode <file>");
  assert.ok(!redact("open C:\\Users\\dana\\Videos\\kid party.MOV failed").includes("party"));
  assert.ok(!redact("open C:\\Users\\dana\\Videos\\kid party.MOV failed").includes("dana"));
  assert.equal(redact('reading "My Song (final).mp3" failed'), 'reading "<file>" failed');
  assert.equal(redact("path /home/sam/clips/a.webm"), "path <file>");
  const frame = "at render (https://overcut.app/assets/index-abc123.js:12:34)";
  assert.equal(redact(frame), frame);
  assert.equal(redact("blob:https://overcut.app/1234-5678"), "blob:https://overcut.app/1234-5678");
  assert.equal(redact("Secret Project cut 3 broke", ["Secret Project"]), "<file> cut 3 broke");
  assert.equal(redact("version 1.2.3 and 4.5"), "version 1.2.3 and 4.5"); // numbers are not names
});

test("the report removes names by default and keeps them only when asked", () => {
  noteAction("click bin-item");
  noteLog("error", "decode of beach.mp4 failed");
  noteProblem("unhandled-rejection", new Error("no access to /Users/kim/beach.mp4"));
  const err = new Error("cannot read beach.mp4");
  const off = buildCrashReport({ source: "render", error: err, detail: "writing beach.mp4" });
  assert.ok(!off.includes("beach"), off);
  const r = JSON.parse(off) as { file_names: string; actions: { what: string }[]; log: { text: string }[]; detail: string };
  assert.equal(r.file_names, "removed");
  assert.equal(r.actions[0]?.what, "click bin-item");
  assert.equal(r.log[0]?.text, "decode of <file> failed");
  assert.equal(r.detail, "writing <file>");
  const on = buildCrashReport({ source: "render", error: err }, null, { includeFileNames: true });
  assert.ok(on.includes("beach.mp4"));
  assert.equal((JSON.parse(on) as { file_names: string }).file_names, "included");
});

test("actions and log lines are short rings", () => {
  for (let i = 0; i < 100; i++) { noteAction(`click a${i}`); noteLog("warn", `line ${i}`); }
  const r = JSON.parse(buildCrashReport({ source: "s", error: 1 })) as { actions: { what: string }[]; log: { text: string }[] };
  assert.equal(r.actions.length, 30);
  assert.equal(r.actions.at(-1)?.what, "click a99");
  assert.equal(r.log.length, 30);
});

test("the report never exceeds its size cap and keeps the newest context", () => {
  for (let i = 0; i < 30; i++) { noteLog("error", "x".repeat(300)); noteAction(`click b${i}`); }
  const e = new Error("big"); e.stack = "y".repeat(50_000);
  const text = buildCrashReport({ source: "s", error: e }, null, { maxBytes: 4000 });
  assert.ok(text.length <= 4000, `length ${text.length}`);
  const r = JSON.parse(text) as { error: { message: string }; actions: { what: string }[] };
  assert.equal(r.error.message, "big");
  assert.ok(buildCrashReport({ source: "s", error: e }).length <= REPORT_CAP);
  const huge = buildCrashReport({ source: "s", error: "z".repeat(100_000) }, null, { maxBytes: 2000 });
  assert.ok(huge.length <= 2000 || (JSON.parse(huge) as { device: { truncated?: boolean } }).device.truncated);
});

test("the saved file name has no colons", () => {
  assert.equal(reportFileName(new Date("2026-12-01T10:02:03Z")), "overcut-crash-2026-12-01T10-02-03.json");
});

function memory(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size; } };
}

test("keeping crash reports is off by default; on, it keeps the newest few; off again deletes them", () => {
  const s = memory();
  assert.equal(keepEnabled(s), false);
  assert.equal(keepReport("{}", "boom", new Date(), s), false);
  assert.deepEqual(keptReports(s), []);
  setKeepEnabled(true, s);
  for (let i = 0; i < 8; i++) keepReport(`{"n":${i}}`, `boom ${i}`, new Date(Date.UTC(2026, 11, 1, 0, i)), s);
  const list = keptReports(s);
  assert.equal(list.length, MAX_KEPT);
  assert.equal(list[0]?.message, "boom 7");
  clearKept(s);
  assert.deepEqual(keptReports(s), []);
  keepReport("{}", "again", new Date(), s);
  setKeepEnabled(false, s);
  assert.deepEqual(keptReports(s), []);
  assert.equal(keepReport("x".repeat(REPORT_CAP + 1), "too big", new Date(), memory()), false);
});
