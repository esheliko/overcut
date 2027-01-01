import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  createMoveTracker, isWaitName, MOVE_QUIET_MS, TURN_PX,
  KEY_DEVICE, KEY_ON, KEY_VISITS, MAX_CHARS, MAX_LINES, MAX_VISITS, MEDIA_NAMES, createUsageLog, isMediaName, deviceOf, editName, readable, safeError, safeKey, safeName, summarizeAll, type Store, type VisitInfo,
} from "../../apps/web/src/usage/usageLog";

const memStore = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, String(v)), removeItem: (k) => void data.delete(k) };
};
const info = (): VisitInfo => ({ app: "0.5.0", shell: "browser", form: "phone", os: "android", browser: "chrome", lang: "he" });

test("the log is always on: it records from the start, and the old on/off value is tidied away", () => {
  const store = memStore();
  store.data.set(KEY_ON, "0"); // a device that had turned the old switch off
  const log = createUsageLog({ store, info });
  assert.equal(log.enabled(), true);
  assert.equal(store.data.has(KEY_ON), false);
  log.record("tap", "export-go");
  log.flush();
  assert.equal(log.visits()[0]!.lines.length, 1);
  assert.ok(store.data.get(KEY_DEVICE));
});

test("no storage, no log", () => {
  const log = createUsageLog({ store: null, info });
  assert.equal(log.enabled(), false);
});

test("a visit is a list of timed lines with the app version; Delete empties it and it goes on", () => {
  const store = memStore();
  let t = 1_000_000;
  const log = createUsageLog({ store, info, now: () => t });
  log.record("screen", "home");
  assert.ok(store.data.get(KEY_DEVICE));
  t += 1500; log.record("tap", "toolbar-split");
  t += 10; log.record("edit", "split");
  t += 2000; log.record("freeze", "", 1834.4);
  log.flush();
  const [v] = log.visits();
  assert.equal(v!.app, "0.5.0");
  assert.deepEqual(v!.lines, [[0, "screen", "home"], [1500, "tap", "toolbar-split"], [1510, "edit", "split"], [3510, "freeze", "", 1834]]);
  assert.equal(JSON.parse(store.data.get(KEY_VISITS)!).length, 1);
  log.clear();
  assert.equal(store.data.has(KEY_VISITS), false);
  assert.deepEqual(log.visits(), []);
  log.record("tap", "export-go");
  assert.equal(log.visits()[0]!.lines.length, 1);
});

test("the same tap or key in a row becomes one line with a count", () => {
  let t = 0;
  const log = createUsageLog({ store: memStore(), info, now: () => t });
  for (let i = 0; i < 8; i++) { log.record("key", "ArrowRight"); t += 100; }
  t += 3000; log.record("key", "ArrowRight");
  assert.deepEqual(log.visits()[0]!.lines, [[0, "key", "ArrowRight", 8], [3800, "key", "ArrowRight"]]);
});

test("old visits are removed to make room: by count and by size", () => {
  const store = memStore();
  let t = 0;
  for (let i = 0; i < MAX_VISITS + 5; i++) {
    const log = createUsageLog({ store, info, now: () => t });
    t += 1000; log.record("tap", `visit-${i}`);
    log.flush();
  }
  const kept = createUsageLog({ store, info }).visits();
  assert.equal(kept.length, MAX_VISITS);
  assert.equal(kept[0]!.lines[0]![2], `visit-${MAX_VISITS + 4}`); // newest first; the first five were dropped

  // A few very long visits: the stored text stays under the cap and the newest visit is always kept.
  const big = memStore();
  for (let i = 0; i < 6; i++) {
    const log = createUsageLog({ store: big, info, now: () => t });
    for (let j = 0; j < MAX_LINES + 10; j++) log.record("tap", j % 2 ? "timeline-clip-handle-left" : "timeline-clip-handle-right");
    log.flush();
    const [v] = log.visits();
    assert.equal(v!.lines.length, MAX_LINES);
    assert.equal(v!.dropped, 10);
  }
  assert.ok(big.data.get(KEY_VISITS)!.length <= MAX_CHARS);
});

test("test ids lose ids, numbers and track names", () => {
  assert.equal(safeName("export-go"), "export-go");
  assert.equal(safeName("kept-crash-0"), "kept-crash-#");
  assert.equal(safeName("project-3f9a1c2b"), "project-#");
  assert.equal(safeName("mixer-fader-Kids"), "mixer-fader-#");
  assert.equal(safeName("mixer-fx-amount-music"), "mixer-fx-amount-#");
  assert.equal(safeName("track-mute-My song"), "track-mute-#");
  assert.equal(safeName("strip-Holiday clip"), "strip-#"); // upper case or a space ends the name
  assert.equal(safeName("text-שלום"), "text-#");
  assert.equal(safeName("transition-dissolve"), "transition-dissolve");
  assert.equal(safeName("123"), null);
  assert.equal(safeName(""), null);
  assert.equal(readable("kept-crash-#"), "kept crash");
  assert.equal(readable("trim_out+move_clip"), "trim out, move clip");
});

test("keys: shortcuts only, never typing", () => {
  const k = (key: string, o: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }> = {}, typing = false) =>
    safeKey({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o }, typing);
  assert.equal(k("z", { ctrlKey: true }), "Ctrl+z");
  assert.equal(k("Z", { ctrlKey: true, shiftKey: true }), "Ctrl+Shift+z");
  assert.equal(k(" "), "Space");
  assert.equal(k("s"), "s");
  assert.equal(k("a", {}, true), null); // a letter typed in a field
  assert.equal(k("Backspace", {}, true), null);
  assert.equal(k("Escape", {}, true), "Escape"); // leaving a field is not typing
  assert.equal(k("ש"), null);
  assert.equal(k("Shift"), null);
  assert.equal(k("z", { ctrlKey: true, repeat: true }), null);
  assert.equal(k("a", { ctrlKey: true }, true), "Ctrl+a"); // a shortcut inside a field is still a shortcut
});

test("errors keep their kind, where and code, never the message", () => {
  const e = new TypeError("Could not read /home/dana/Videos/Our wedding.mp4");
  assert.equal(safeError("import", e), "import TypeError");
  const coded = Object.assign(new Error("bad file: Holiday.overcut"), { name: "ProjectFileError", code: "corrupt" });
  assert.equal(safeError("open", coded), "open ProjectFileError corrupt");
  assert.equal(safeError("unhandled-rejection", "My file.mov is broken"), "unhandled-rejection string");
  assert.ok(!safeError("x", { code: "Hello there, a sentence" }).includes("Hello"));
});

test("edits are operation names only", () => {
  assert.equal(editName([{ op: "split" }]), "split");
  assert.equal(editName([{ op: "trim_out" }, { op: "trim_out" }, { op: "move_clip" }]), "trim_out+move_clip");
  assert.equal(editName([{ op: "a" }, { op: "b" }, { op: "c" }, { op: "d" }]), "a+b+c+more");
  assert.equal(editName([{ op: "Not An Op" }]), null);
});

test("the device is named coarsely", () => {
  assert.deepEqual(deviceOf({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", maxTouchPoints: 5 }, { width: 412, height: 915 }), { os: "android", browser: "chrome", form: "phone" });
  assert.deepEqual(deviceOf({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", maxTouchPoints: 5 }, { width: 820, height: 1180 }), { os: "ios", browser: "safari", form: "tablet" });
  assert.deepEqual(deviceOf({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0", maxTouchPoints: 0 }, { width: 1920, height: 1080 }), { os: "windows", browser: "edge", form: "computer" });
});

test("summary adds up visits", () => {
  const store = memStore();
  let t = 0;
  const log = createUsageLog({ store, info, now: () => t });
  log.record("edit", "split"); log.record("undo"); t += 120_000; log.record("error", "import TypeError");
  const s = summarizeAll(log.visits());
  assert.deepEqual({ visits: s.visits, edits: s.edits, undos: s.undos, errors: s.errors, minutes: s.minutes }, { visits: 1, edits: 1, undos: 1, errors: 1, minutes: 2 });
});

/** Templates whose name-like variable is a fixed app word, not something the person named. */
const SAFE_TEMPLATES = ["crop-ratio-"]; // the ratio's name ("16:9")

// Every dynamic test id in the UI whose variable part could be something the person named must come out of safeName without that part.
test("no test id template can carry a track, clip or project name into the log", () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p); } };
  walk("apps/web/src");
  const risky = /name|title|label|text|caption/i;
  for (const f of files) {
    for (const m of readFileSync(f, "utf8").matchAll(/data-testid=\{`([^`]*)`\}/g)) {
      const tpl = m[1]!;
      const vars = [...tpl.matchAll(/\$\{([^}]*)\}/g)].map((v) => v[1]!);
      if (!vars.some((v) => risky.test(v) && !/testId|testid/.test(v))) continue;
      if (SAFE_TEMPLATES.some((p) => tpl.startsWith(p))) continue;
      // Try the template with a typical person-made name in place of each variable: the name must not reach the log.
      // With a lower-case one-word name (the hardest case) in place of each risky variable, the name must not reach the log.
      const id = tpl.replace(/\$\{([^}]*)\}/g, (_all, v: string) => (risky.test(v) ? "holiday" : "x"));
      assert.ok(!(safeName(id) ?? "").split("-").includes("holiday"), `${f}: ${tpl} logs "${safeName(id)}"`);
    }
  }
});

test("media lines are fixed words with a count, and every one has words in both languages", () => {
  assert.ok(isMediaName("relink-wrong-file"));
  assert.ok(!isMediaName("Noa birthday.mp4"));
  for (const lang of ["en", "he"]) {
    const strings = JSON.parse(readFileSync(join("apps/web/src/i18n", lang, "shell.json"), "utf8")) as Record<string, string>;
    for (const n of MEDIA_NAMES) assert.ok(strings[`usage.media.${n}`], `${lang} usage.media.${n}`);
  }
  const log = createUsageLog({ store: memStore(), info });
  log.record("media", "missing", 3);
  const last = log.visits()[0]!.lines.at(-1)!;
  assert.deepEqual(last.slice(1), ["media", "missing", 3]);
});

// ---- scroll and zoom series (owner 2027-01-01: "Yes, add to Overcut log"): numbers only ----

test("move tracker: a long scroll is one line in screens; a short one is nothing; the app's own moves do not count", () => {
  const out: [string, string, number][] = [];
  const m = createMoveTracker((k, a, n) => out.push([k, a, n]));
  m.move("timeline", 0, 24, 300, true, 0);
  for (let i = 1; i <= 20; i++) m.move("timeline", i * 30, 24, 300, true, i * 16); // 600 px = 2 screens, one way
  assert.equal(m.idle(20 * 16 + 100), true); // still going
  assert.equal(m.idle(20 * 16 + MOVE_QUIET_MS + 1), false);
  assert.deepEqual(out, [["scroll", "timeline", 200]]);
  out.length = 0;
  m.move("timeline", 700, 24, 300, true, 10_000); // 100 px: under the 1.5 screens floor
  m.move("timeline", 5000, 24, 300, false, 10_016); // playback moved it: not the person
  m.flush();
  assert.deepEqual(out, []);
});

test("move tracker: back and forth hunting is logged with its turns even when short; jitter is not a turn", () => {
  const out: [string, string, number][] = [];
  const m = createMoveTracker((k, a, n) => out.push([k, a, n]));
  let x = 0, t = 0;
  m.move("media-list", x, 1, 400, true, t);
  for (const d of [60, -60, 60, -60]) { x += d; t += 50; m.move("media-list", x, 1, 400, true, t); } // three turns, 240 px in all
  x += TURN_PX - 4; t += 50; m.move("media-list", x, 1, 400, true, t); x -= 4; t += 50; m.move("media-list", x, 1, 400, true, t); // a wobble smaller than a turn
  m.flush();
  assert.deepEqual(out.map((l) => l[0]), ["scroll", "turns"]);
  assert.equal(out[1]![2], 3);
});

test("move tracker: a zoom is one line with the new zoom as a share of the old, and its scroll is not counted", () => {
  const out: [string, string, number][] = [];
  const m = createMoveTracker((k, a, n) => out.push([k, a, n]));
  m.move("timeline", 0, 24, 300, true, 0);
  m.move("timeline", 900, 12, 300, true, 16);
  m.move("timeline", 1800, 6, 300, true, 32);
  m.flush();
  assert.deepEqual(out, [["zoom", "timeline", 25]]);
  assert.equal(isWaitName("import"), true);
  assert.equal(isWaitName("my-video"), false);
});
