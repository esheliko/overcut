import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { appUpdater, parseUpdateState, type UpdateBridge, type UpdateGlobals } from "../../packages/engine-client/src/index";
import { AUTO_KEY, CHECK_EVERY_MS, LAST_KEY, autoUpdate, pendingFor, setAutoUpdate, startAppUpdates } from "../../apps/web/src/update/app";
import { updateStore, setPending } from "../../apps/web/src/update/state";
// @ts-expect-error plain .mjs script, no types
import { manifest } from "../../scripts/app-update-files.mjs";

const android = { __TAURI_INTERNALS__: {}, __OVERCUT_SHELL__: { kind: "mobile", os: "android" } };

function fakeBridge(state: Record<string, unknown> = { phase: "idle" }) {
  const calls: string[] = [];
  let s: Record<string, unknown> = { shell: 1, progress: 0, ready: 0, error: "", ...state };
  const listeners = new Set<() => void>();
  const bridge: UpdateBridge = {
    updateState: () => JSON.stringify(s),
    updateCheck: (n) => calls.push(`check:${n}`),
    updateApply: () => { calls.push("apply"); return s.phase === "ready"; },
    updateGood: (n) => calls.push(`good:${n}`),
    updateInstall: () => calls.push("install"),
  };
  const g: UpdateGlobals = { ...android, OverCutUpdates: bridge, addEventListener: (_t, cb) => listeners.add(cb), removeEventListener: (_t, cb) => listeners.delete(cb) };
  return { g, calls, set(next: Record<string, unknown>) { s = { ...s, ...next }; listeners.forEach((l) => l()); } };
}

const memStore = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test("the updater exists only in the Android app with its bridge", () => {
  assert.ok(appUpdater(fakeBridge().g));
  assert.equal(appUpdater({}), null); // browser
  assert.equal(appUpdater({ __TAURI_INTERNALS__: {}, __OVERCUT_SHELL__: { kind: "desktop", os: "windows" } }), null);
  assert.equal(appUpdater({ ...android }), null); // an older APK without the bridge
  assert.equal(appUpdater({ ...android, OverCutUpdates: { updateState: () => "{}" } }), null);
  assert.equal(appUpdater({ ...android, __OVERCUT_SHELL__: { kind: "mobile", os: "ios" }, OverCutUpdates: fakeBridge().g.OverCutUpdates }), null);
});

test("a state from the bridge is read defensively", () => {
  assert.equal(parseUpdateState("nope").phase, "idle");
  assert.equal(parseUpdateState('{"phase":"weird"}').phase, "idle");
  assert.deepEqual(parseUpdateState('{"shell":1,"phase":"ready","progress":3,"ready":42,"error":""}'), { shell: 1, phase: "ready", progress: 1, ready: 42, error: "" });
});

test("each phase maps to the right bottom line", async () => {
  const { g, calls } = fakeBridge({ phase: "ready" });
  const u = appUpdater(g)!;
  const st = (phase: string) => parseUpdateState(JSON.stringify({ phase, progress: 0.5 }));
  const ready = pendingFor(st("ready"), u, false);
  assert.equal(ready?.kind, "reload");
  await (ready as { activate: () => Promise<void> }).activate();
  assert.deepEqual(calls, ["apply"]);
  const inst = pendingFor(st("install"), u, false) as { kind: string; phase: string; install: () => void };
  assert.deepEqual([inst.kind, inst.phase], ["install", "ready"]);
  inst.install();
  assert.deepEqual(calls, ["apply", "install"]);
  assert.equal((pendingFor(st("downloading-apk"), u, true) as { phase: string; progress: number }).progress, 0.5);
  assert.equal((pendingFor(st("allow"), u, true) as { phase: string }).phase, "allow");
  // A failed check shows nothing; a failed install keeps the Install line.
  assert.equal(pendingFor(st("error"), u, false), null);
  assert.equal((pendingFor(st("error"), u, true) as { phase: string }).phase, "failed");
  assert.equal(pendingFor(st("idle"), u, false), null);
  assert.equal(pendingFor(st("downloading"), u, false), null); // screens download quietly
});

test("Reload refuses when nothing is staged", async () => {
  const { g } = fakeBridge({ phase: "idle" });
  const p = pendingFor(parseUpdateState('{"phase":"ready"}'), appUpdater(g)!, false) as { activate: () => Promise<void> };
  await assert.rejects(p.activate());
});

test("the check runs at start, at most every 6 hours, and only while Update automatically is on", async () => {
  const doc = { querySelector: () => null, addEventListener: () => undefined, visibilityState: "visible" } as unknown as Document;
  const run = async (store: ReturnType<typeof memStore>, now: number) => {
    const f = fakeBridge();
    const stop = await startAppUpdates(appUpdater(f.g)!, { store, now: () => now, doc, runningBuild: async () => 100, every: () => () => undefined });
    stop();
    return f.calls;
  };
  const s = memStore();
  assert.deepEqual(await run(s, 100_000_000), ["check:100"]);
  assert.equal(s.m.get(LAST_KEY), "100000000");
  assert.deepEqual(await run(s, 100_000_000 + CHECK_EVERY_MS - 1), []);
  assert.deepEqual(await run(s, 100_000_000 + CHECK_EVERY_MS), ["check:100"]);
  assert.deepEqual(await run(memStore({ [AUTO_KEY]: "0" }), 1), []);
});

test("the copy is marked good only once the editor has loaded", async () => {
  const f = fakeBridge();
  let tick: () => void = () => undefined;
  let ready = false;
  const doc = { querySelector: () => (ready ? {} : null), addEventListener: () => undefined, visibilityState: "visible" } as unknown as Document;
  const stop = await startAppUpdates(appUpdater(f.g)!, { store: memStore({ [AUTO_KEY]: "0" }), now: () => 0, doc, runningBuild: async () => 7, every: (cb) => { tick = cb; return () => { tick = () => undefined; }; } });
  tick();
  assert.deepEqual(f.calls, []);
  ready = true;
  tick();
  tick();
  assert.deepEqual(f.calls, ["good:7"]);
  stop();
});

test("bridge events reach the bottom line", async () => {
  const f = fakeBridge();
  const doc = { querySelector: () => null, addEventListener: () => undefined, visibilityState: "visible" } as unknown as Document;
  const stop = await startAppUpdates(appUpdater(f.g)!, { store: memStore({ [AUTO_KEY]: "0" }), now: () => 0, doc, runningBuild: async () => 7, every: () => () => undefined });
  assert.equal(updateStore.pending(), null);
  f.set({ phase: "ready", ready: 9 });
  assert.equal(updateStore.pending()?.kind, "reload");
  f.set({ phase: "install" });
  assert.equal(updateStore.pending()?.kind, "install");
  f.set({ phase: "error" });
  assert.equal((updateStore.pending() as { phase: string }).phase, "failed");
  stop();
  setPending(null);
});

test("Update automatically is on by default and remembers off", () => {
  const s = memStore();
  assert.equal(autoUpdate(s), true);
  setAutoUpdate(false, s);
  assert.equal(autoUpdate(s), false);
  setAutoUpdate(true, s);
  assert.equal(autoUpdate(s), true);
  assert.equal(autoUpdate(null), true);
});

test("files.json lists every served file with its hash and the shell it needs", () => {
  const dir = "tests/unit/fixtures/app-update-dist";
  const m = manifest(dir, 123, { shell: 1, apk: "https://example.test/a.apk" });
  assert.equal(m.build, 123);
  assert.equal(m.shell, 1);
  assert.deepEqual(Object.keys(m.files), ["assets/a.js", "index.html"]);
  assert.match(m.files["index.html"], /^[0-9a-f]{64}$/);
});

test("the Kotlin side, the config and the page agree on the address and the shell level", () => {
  const cfg = JSON.parse(readFileSync("config/app-update.json", "utf8")) as { base: string; shell: number; apk: string };
  const kt = readFileSync("apps/desktop/src-tauri/gen/android/app/src/main/java/io/github/esheliko/overcut/OverCutUpdates.kt", "utf8");
  assert.ok(kt.includes(`const val BASE = "${cfg.base}"`), "OverCutUpdates.BASE must equal config/app-update.json base");
  const level = Number(/const val SHELL_LEVEL = (\d+)/.exec(kt)?.[1]);
  assert.ok(level >= cfg.shell, "the APK built from this commit must offer the shell level its web build needs");
  assert.ok(readFileSync("apps/web/src/update/app.ts", "utf8").includes(`${cfg.base}/app-update/files.json`));
  assert.ok(cfg.apk.startsWith("https://github.com/esheliko/overcut/releases/download/"));
});
