import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detectShell, hasNativeEngine, hasNativeStorage, stampShell, type ShellGlobals } from "../../packages/engine-client/src/platform";
import type { Capabilities } from "../../packages/engine-client/src/capabilities";

const tauri = (extra: Partial<ShellGlobals>): ShellGlobals => ({ __TAURI_INTERNALS__: {}, ...extra });
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; SM-S921B Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

test("a plain browser (or no window at all) is the browser shell: wasm engine, OPFS storage", () => {
  for (const g of [undefined, {}, { navigator: { userAgent: ANDROID_UA } }]) {
    const s = detectShell(g);
    assert.deepEqual(s, { kind: "browser", os: null });
    assert.equal(hasNativeEngine(s), false);
    assert.equal(hasNativeStorage(s), false);
  }
});

test("the desktop shell keeps the native engine and project folders", () => {
  for (const os of ["windows", "macos", "linux"]) {
    const s = detectShell(tauri({ __OVERCUT_SHELL__: { kind: "desktop", os } }));
    assert.deepEqual(s, { kind: "desktop", os });
    assert.equal(hasNativeEngine(s), true);
    assert.equal(hasNativeStorage(s), true);
  }
});

test("the phone apps get the wasm engine and web storage (ADR 0023)", () => {
  for (const os of ["android", "ios"]) {
    const s = detectShell(tauri({ __OVERCUT_SHELL__: { kind: "mobile", os }, navigator: { userAgent: ANDROID_UA } }));
    assert.deepEqual(s, { kind: "mobile", os });
    assert.equal(hasNativeEngine(s), false);
    assert.equal(hasNativeStorage(s), false);
  }
});

test("a Tauri webview without the injected value: a phone user agent is still mobile, anything else desktop", () => {
  assert.deepEqual(detectShell(tauri({ navigator: { userAgent: ANDROID_UA } })), { kind: "mobile", os: "android" });
  assert.deepEqual(detectShell(tauri({ navigator: { userAgent: IPHONE_UA } })), { kind: "mobile", os: "ios" });
  assert.deepEqual(detectShell(tauri({ navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15" } })), { kind: "desktop", os: null });
  // A malformed injected value falls back the same way.
  assert.deepEqual(detectShell(tauri({ __OVERCUT_SHELL__: { kind: "tv", os: 3 }, navigator: { userAgent: IPHONE_UA } })), { kind: "mobile", os: "ios" });
});

const caps = (): Capabilities => ({
  host: "web",
  platform: { user_agent: ANDROID_UA, platform: "Linux armv81", os: null, arch: null, hardware_concurrency: 8, device_memory_gb: 8 },
  codecs: [],
  webgpu: { available: true, adapter: null, limits: {}, features: [], error: null },
  webgl2: { available: true, renderer: null, max_texture_size: null },
  shared_array_buffer: false,
  cross_origin_isolated: false,
  opfs: true,
  web_workers: true,
  offscreen_canvas: true,
  issues: ["The page is not cross-origin isolated: multi-threaded features are off."],
});

test("diagnostics in a phone app say it runs as the app, on which OS, and keep the engine's issues", () => {
  const out = stampShell(caps(), { kind: "mobile", os: "android" });
  assert.equal(out.host, "tauri");
  assert.equal(out.platform.os, "android");
  assert.deepEqual(out.issues, caps().issues);
  // The browser is left alone.
  assert.deepEqual(stampShell(caps(), { kind: "browser", os: null }), caps());
});

test("createEngine and project storage pick the backend through platform.ts, not through isTauri", () => {
  const index = readFileSync(new URL("../../packages/engine-client/src/index.ts", import.meta.url), "utf8");
  const open = readFileSync(new URL("../../packages/engine-client/src/persist/open.ts", import.meta.url), "utf8");
  assert.match(index, /if \(hasNativeEngine\(shell\)\) return \(await import\("\.\/tauri"\)\)\.createTauriEngine/);
  assert.match(index, /if \(hasNativeEngine\(\)\) return \(await import\("\.\/tauri"\)\)\.openTauriSpeech/);
  assert.match(open, /if \(hasNativeStorage\(\)\) return \(await import\("\.\.\/tauri"\)\)\.createTauriStorage/);
  assert.doesNotMatch(index + open, /__TAURI_INTERNALS__/);
});

test("the shell injects the value platform.ts reads", () => {
  const lib = readFileSync(new URL("../../apps/desktop/src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.match(lib, /__OVERCUT_SHELL__/);
  assert.match(lib, /tauri::mobile_entry_point/);
  assert.match(lib, /#\[cfg\(desktop\)\]\s*mod commands;/);
});
