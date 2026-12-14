import assert from "node:assert/strict";
import test from "node:test";
import { hasAndroidDoors, INCOMING_EVENT, mobileDoors, type AndroidBridge, type DoorsGlobals } from "@app/engine-client";
import { canShareFile, saveFile, shareFile } from "../../apps/web/src/export/deliver";
import { detectDone } from "../../apps/web/src/export/share";

/** M5 MB-04: the Android app's OS doors. A fake Kotlin bridge records what the page hands over. */
function fakeBridge(over: Partial<AndroidBridge> = {}) {
  const store = new Map<string, number[]>();
  const calls: string[] = [];
  const incoming = new Map<string, Uint8Array>();
  const bridge: AndroidBridge = {
    beginWrite: (name) => { store.set(name, []); calls.push(`begin:${name}`); return name; },
    writeChunk: (id, b64) => { store.get(id)!.push(...Buffer.from(b64, "base64")); calls.push("chunk"); return true; },
    share: (id, mime, title) => { calls.push(`share:${id}:${mime}:${title}`); return true; },
    saveToGallery: (id, mime, name) => { calls.push(`save:${id}:${mime}:${name}`); return "saved"; },
    discard: (id) => void calls.push(`discard:${id}`),
    incomingList: () => JSON.stringify([...incoming].map(([id, b]) => ({ id, name: `${id}.mp4`, type: "video/mp4", size: b.length }))),
    readIncoming: (id, off, len) => Buffer.from(incoming.get(id)!.subarray(off, off + len)).toString("base64"),
    dropIncoming: (id) => void incoming.delete(id),
    ...over,
  };
  return { bridge, store, calls, incoming };
}
const android = (bridge?: Partial<AndroidBridge>): DoorsGlobals => ({
  __TAURI_INTERNALS__: {},
  __OVERCUT_SHELL__: { kind: "mobile", os: "android" },
  OverCutAndroid: bridge,
});
const video = (n = 10) => new File([new Uint8Array(n).map((_, i) => i)], "Trip.mp4", { type: "video/mp4" });

test("detection: only the Android app with a complete bridge", () => {
  assert.equal(hasAndroidDoors(android(fakeBridge().bridge)), true);
  assert.equal(hasAndroidDoors(android(undefined)), false); // an older APK without the bridge
  assert.equal(hasAndroidDoors(android({ share: () => true })), false); // half a bridge
  assert.equal(hasAndroidDoors({ ...android(fakeBridge().bridge), __OVERCUT_SHELL__: { kind: "mobile", os: "ios" } }), false);
  assert.equal(hasAndroidDoors({ ...android(fakeBridge().bridge), __OVERCUT_SHELL__: { kind: "desktop", os: "linux" } }), false);
  assert.equal(hasAndroidDoors({ OverCutAndroid: fakeBridge().bridge }), false); // a browser that happens to define the name
  assert.equal(hasAndroidDoors(undefined), false);
  assert.equal(mobileDoors(android(undefined)), null);
});

test("share: the file crosses in chunks, then the sheet opens with its type and title", async () => {
  const f = fakeBridge();
  const doors = mobileDoors(android(f.bridge), 4)!;
  await doors.share(video(10), "Trip.mp4");
  assert.deepEqual(f.store.get("Trip.mp4"), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(f.calls.filter((c) => c === "chunk").length, 3);
  assert.equal(f.calls.at(-1), "share:Trip.mp4:video/mp4:Trip.mp4");
});

test("share: a refused sheet throws and cleans up; a refused chunk discards", async () => {
  const a = fakeBridge({ share: () => false });
  await assert.rejects(mobileDoors(android(a.bridge))!.share(video(), "t"));
  assert.ok(a.calls.includes("discard:Trip.mp4"));
  const b = fakeBridge({ writeChunk: () => false });
  await assert.rejects(mobileDoors(android(b.bridge))!.saveToGallery(video()));
  assert.ok(b.calls.includes("discard:Trip.mp4"));
});

test("save: video to the gallery, other files to Downloads, old Android falls back", async () => {
  const f = fakeBridge();
  const doors = mobileDoors(android(f.bridge))!;
  assert.equal(await doors.saveToGallery(video()), "gallery");
  assert.equal(await doors.saveToGallery(new File(["x"], "subs.srt", { type: "application/x-subrip" })), "downloads");
  const old = mobileDoors(android(fakeBridge({ saveToGallery: () => "unsupported" }).bridge))!;
  assert.equal(await old.saveToGallery(video()), "unsupported");
  await assert.rejects(mobileDoors(android(fakeBridge({ saveToGallery: () => "error" }).bridge))!.saveToGallery(video()));
});

test("incoming: files other apps sent are read whole and removed from the app's cache", async () => {
  const f = fakeBridge();
  f.incoming.set("a", new Uint8Array([1, 2, 3, 4, 5, 6, 7]));
  const doors = mobileDoors(android(f.bridge), 3)!;
  const [file] = await doors.takeIncoming();
  assert.equal(file!.name, "a.mp4");
  assert.equal(file!.type, "video/mp4");
  assert.deepEqual([...new Uint8Array(await file!.arrayBuffer())], [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(f.incoming.size, 0);
  assert.deepEqual(await doors.takeIncoming(), []);
});

test("incoming: the app's event reaches the page, and can be unsubscribed", () => {
  const handlers = new Set<() => void>();
  const g: DoorsGlobals = { ...android(fakeBridge().bridge), addEventListener: (t, cb) => { assert.equal(t, INCOMING_EVENT); handlers.add(cb); }, removeEventListener: (_t, cb) => void handlers.delete(cb) };
  const off = mobileDoors(g)!.onIncoming(() => undefined);
  assert.equal(handlers.size, 1);
  off();
  assert.equal(handlers.size, 0);
});

test("deliver: the web paths are untouched without doors; with doors Share is offered and Save goes to the gallery", async () => {
  const f = fakeBridge();
  const doors = mobileDoors(android(f.bridge))!;
  assert.equal(canShareFile(video(), {}, null), false); // Android WebView: no navigator.share
  assert.equal(canShareFile(video(), {}, doors), true);
  assert.equal(await shareFile(video(), "Trip.mp4", {}, doors), "shared");
  assert.equal(await saveFile(video(), {} as never, doors), "gallery");
  const desktopSave = await saveFile(video(), { document: { createElement: () => ({ href: "", download: "", rel: "", click() {}, remove() {} }), body: { append() {} } }, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, setTimeout: (() => 0) as never }, null);
  assert.equal(desktopSave, "downloaded");
  // "unsupported" (Android 9 and older) falls through to the download.
  const old = mobileDoors(android(fakeBridge({ saveToGallery: () => "unsupported" }).bridge))!;
  const win = { document: { createElement: () => ({ href: "", download: "", rel: "", click() {}, remove() {} }), body: { append() {} } }, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, setTimeout: (() => 0) as never };
  assert.equal(await saveFile(video(), win, old), "downloaded");
});

test("done card on the Android app: Share first, then Save", () => {
  const nav = { userAgent: "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36" };
  const g = globalThis as unknown as { window?: unknown };
  const had = g.window;
  g.window = android(fakeBridge().bridge);
  try {
    const d = detectDone(video(), false, false, { navigator: nav });
    assert.deepEqual(d.actions, ["share", "save"]);
  } finally { if (had === undefined) delete g.window; else g.window = had; }
});

test("keep awake (FU-12): the flag goes through the bridge; an older APK without it answers false", () => {
  const seen: boolean[] = [];
  const doors = mobileDoors(android({ ...fakeBridge().bridge, keepAwake: (on) => void seen.push(on) }))!;
  assert.equal(doors.keepAwake(true), true);
  assert.equal(doors.keepAwake(false), true);
  assert.deepEqual(seen, [true, false]);
  assert.equal(mobileDoors(android(fakeBridge().bridge))!.keepAwake(true), false); // bridge without the method: no throw
});

test("notifications door (lane AI): asks only when asked, answers by event, falls back quietly", async () => {
  assert.equal(mobileDoors(android(fakeBridge().bridge))!.notifications, null); // an older APK: no door, the opt-in stays hidden
  let perm = "denied";
  const listeners = new Set<() => void>();
  const asked: string[] = [];
  const g: DoorsGlobals = {
    ...android(fakeBridge({
      notifyPermission: () => perm,
      askNotifyPermission: () => { asked.push("ask"); perm = "granted"; setTimeout(() => listeners.forEach((l) => l()), 0); },
      notifyNow: (t, b) => { asked.push(`now:${t}:${b}`); return true; },
    }).bridge),
    addEventListener: (_t, cb) => void listeners.add(cb),
    removeEventListener: (_t, cb) => void listeners.delete(cb),
  };
  const n = mobileDoors(g)!.notifications!;
  assert.equal(n.allowed(), false);
  assert.deepEqual(asked, []); // nothing is asked at start-up
  assert.equal(await n.ask(), true);
  assert.deepEqual(asked, ["ask"]);
  assert.equal(listeners.size, 0);
  assert.equal(n.show("Export finished", "Trip"), true);
  // refused: false, no throw
  perm = "denied";
  const refuse: DoorsGlobals = { ...g, OverCutAndroid: { ...g.OverCutAndroid, askNotifyPermission: () => setTimeout(() => listeners.forEach((l) => l()), 0) } };
  assert.equal(await mobileDoors(refuse)!.notifications!.ask(), false);
});
