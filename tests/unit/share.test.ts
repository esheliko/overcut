import assert from "node:assert/strict";
import test from "node:test";
import { canCopyFile, copyFile, detectDone, detectPlatform, doneActions, saveRoute } from "../../apps/web/src/export/share";

/** M3 T3-06 (EX-08): capability detection and the done card's button set per platform, with a mocked navigator. */
const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  ipadOS: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  chrome: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};
const video = new File([new Uint8Array(8)], "Trip.mp4", { type: "video/mp4; codecs=\"avc1.640028,mp4a.40.2\"" });
const png = new File([new Uint8Array(8)], "Trip.png", { type: "image/png" });
const gif = new File([new Uint8Array(8)], "Trip.gif", { type: "image/gif" });
const zip = new File([new Uint8Array(8)], "Trip.zip", { type: "application/zip" });

class Item { constructor(public items: Record<string, Blob>) {} static supports?: (t: string) => boolean }
const chromeItem = class extends Item { static override supports = (t: string) => t === "image/png" || t === "text/plain" };
const safariItem = class extends Item { static override supports = (t: string) => t === "image/png" || t === "image/gif" };
const legacyItem = class extends Item {}; // no `supports` (older Safari / Firefox)
const writes: unknown[][] = [];
const clipboard = { write: async (items: unknown[]) => void writes.push(items) };

test("platform: iPhone, iPadOS (says it is a Mac but has touch), Android, a desktop browser, the desktop app", () => {
  assert.equal(detectPlatform({ userAgent: UA.iphone }, false), "ios");
  assert.equal(detectPlatform({ userAgent: UA.ipadOS, platform: "MacIntel", maxTouchPoints: 5 }, false), "ios");
  assert.equal(detectPlatform({ userAgent: UA.ipadOS, platform: "MacIntel", maxTouchPoints: 0 }, false), "desktop-web"); // a real Mac
  assert.equal(detectPlatform({ userAgent: UA.android }, false), "android");
  assert.equal(detectPlatform({ userAgent: UA.chrome }, false), "desktop-web");
  assert.equal(detectPlatform({ userAgent: UA.chrome }, true), "tauri");
  assert.equal(detectPlatform({}, false), "desktop-web");
});

test("copy: a PNG always where ClipboardItem exists; a GIF only where the browser says it takes GIFs; never a video, sound or ZIP", () => {
  assert.equal(canCopyFile(png, { ClipboardItem: chromeItem, clipboard }), true);
  assert.equal(canCopyFile(gif, { ClipboardItem: chromeItem, clipboard }), false); // Chrome: no image/gif on the clipboard
  assert.equal(canCopyFile(gif, { ClipboardItem: safariItem, clipboard }), true);
  assert.equal(canCopyFile(png, { ClipboardItem: legacyItem, clipboard }), true);
  assert.equal(canCopyFile(gif, { ClipboardItem: legacyItem, clipboard }), false);
  const anything = class extends Item { static override supports = () => true };
  assert.equal(canCopyFile(video, { ClipboardItem: anything, clipboard }), false);
  assert.equal(canCopyFile(zip, { ClipboardItem: anything, clipboard }), false);
  assert.equal(canCopyFile(png, { clipboard }), false); // no ClipboardItem (Firefox before 127)
  assert.equal(canCopyFile(png, { ClipboardItem: chromeItem }), false); // no clipboard (insecure context)
  const throws = class extends Item { static override supports = () => { throw new Error("boom"); } };
  assert.equal(canCopyFile(png, { ClipboardItem: throws, clipboard }), false);
});

test("copy writes one ClipboardItem of the file's own type", async () => {
  writes.length = 0;
  await copyFile(gif, { ClipboardItem: safariItem, clipboard });
  const [items] = writes as [Item[]];
  assert.equal(items.length, 1);
  assert.deepEqual(Object.keys(items[0]!.items), ["image/gif"]);
  assert.equal(items[0]!.items["image/gif"]!.type, "image/gif");
  await assert.rejects(copyFile(png, { ClipboardItem: chromeItem, clipboard: { write: async () => { throw new DOMException("no focus", "NotAllowedError"); } } }));
});

test("button set per platform: Save always; Share on the web when the sheet takes the file; Show in folder in the desktop app once saved; Copy for pictures", () => {
  const set = (platform: Parameters<typeof doneActions>[0]["platform"], share: boolean, copy: boolean, savedPath = false) => doneActions({ platform, share, copy, savedPath });
  assert.deepEqual(set("ios", true, false), ["share", "save"]); // phones: Share first
  assert.deepEqual(set("ios", true, true), ["share", "save", "copy"]);
  assert.deepEqual(set("android", true, false), ["share", "save"]);
  assert.deepEqual(set("android", false, false), ["save"]);
  assert.deepEqual(set("desktop-web", false, false), ["save"]); // Firefox / Chrome on Linux: no file sharing, video not copyable
  assert.deepEqual(set("desktop-web", false, true), ["save", "copy"]);
  assert.deepEqual(set("desktop-web", true, false), ["save", "share"]); // Safari / Edge on Windows share files
  assert.deepEqual(set("tauri", true, false), ["save"]); // no OS share plugin in the desktop app
  assert.deepEqual(set("tauri", false, false, true), ["save", "reveal"]);
  assert.deepEqual(set("tauri", false, true, true), ["save", "reveal", "copy"]);
  assert.deepEqual(set("desktop-web", false, false, true), ["save"]); // Show in folder is the desktop app's
});

test("Save: iOS opens the share sheet (Photos lives there), the desktop app its Save dialog, everyone else the picker or a download", () => {
  assert.equal(saveRoute("ios", true), "sheet");
  assert.equal(saveRoute("ios", false), "file"); // iOS before 15: no file sharing, the download goes to Files
  assert.equal(saveRoute("android", true), "file");
  assert.equal(saveRoute("desktop-web", true), "file");
  assert.equal(saveRoute("tauri", false), "native");
});

test("detectDone reads the real-shaped window: an iPhone with a video, Chrome on Linux with a PNG, the desktop app", () => {
  const sharing = { canShare: () => true, share: async () => undefined };
  const iphone = detectDone(video, false, false, { navigator: { userAgent: UA.iphone, ...sharing, clipboard }, ClipboardItem: safariItem });
  assert.deepEqual(iphone, { platform: "ios", share: true, copy: false, actions: ["share", "save"], save: "sheet" });
  const linux = detectDone(png, false, false, { navigator: { userAgent: UA.chrome, clipboard }, ClipboardItem: chromeItem });
  assert.deepEqual(linux, { platform: "desktop-web", share: false, copy: true, actions: ["save", "copy"], save: "file" });
  const app = detectDone(video, true, true, { navigator: { userAgent: UA.chrome, ...sharing, clipboard }, ClipboardItem: chromeItem });
  assert.deepEqual(app, { platform: "tauri", share: false, copy: false, actions: ["save", "reveal"], save: "native" });
  // canShare that throws (a type the sheet refuses) hides Share instead of breaking the card
  const refusing = detectDone(zip, false, false, { navigator: { userAgent: UA.android, canShare: () => { throw new TypeError("no"); }, share: async () => undefined } });
  assert.deepEqual(refusing.actions, ["save"]);
});
