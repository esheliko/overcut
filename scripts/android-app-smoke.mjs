#!/usr/bin/env node
// (the page code in the strings below runs inside the app's WebView through Runtime.evaluate)
// M5 lane S: the phone smoke subset run INSIDE the Android app (the real APK, in a WebView, on an emulator). Used by the label-gated
// `android-smoke` job in .github/workflows/mobile.yml; needs only `adb` on PATH and Node 22 (global WebSocket, fetch). No npm packages.
//
// How the page is driven: the app's WebView is made inspectable (MainActivity reads the global setting `overcut_devtools`, which only
// `adb shell settings put global` can set, so a family phone never exposes it), then `adb forward` reaches its DevTools socket and this
// file speaks plain Chrome DevTools Protocol to the page over that socket. Playwright's `_android` driver was not used: it installs its own
// helper APK and drives Chrome and WebViews through more layers; CDP is what both do underneath, and a 60-line client has nothing to break.
//
// Subset: launch, open-with an mp4 (import), cut, an effect visible on the picture (pixel check), scrub + play rounds, export, keep-awake while exporting (FU-12),
// save to gallery (MediaStore), share sheet, Share-to-OverCut, open-with a .overcut, Voice-over with the microphone (M5P-2), self-update (a signed test update is
// staged, used at the next start over the project, and a broken one falls back; `--updates`). Each step is recorded; one failing step does not hide the rest.
//
// usage: node scripts/android-app-smoke.mjs --apk out/overcut-x86_64.apk [--out android-smoke]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const APK = arg('apk', 'out/overcut-x86_64.apk');
const OUT = resolve(arg('out', 'android-smoke'));
const UPDATES = arg('updates', ''); // test updates made by scripts/android-update-fixtures.sh (self-update steps)
const PKG = 'io.github.esheliko.overcut';
const CLIP = 'tests/fixtures/solid-red.mp4'; // 160x120, 30 fps, 2 s
const CLIP2 = 'tests/fixtures/solid-blue.mp4';
const PORT = 9222;
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const sh = (cmd) => adb('shell', cmd);
const log = (m) => { const l = `[${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s] ${m}`; console.log(l); appendFileSync(`${OUT}/log.txt`, l + '\n'); };
const T0 = Date.now();

// ---- A tiny Chrome DevTools Protocol client ---------------------------------------------------------------------------------
class Cdp {
  constructor(url) { this.url = url; this.id = 0; this.wait = new Map(); }
  open() {
    return new Promise((ok, no) => {
      this.ws = new WebSocket(this.url);
      this.ws.onclose = () => { this.closed = true; for (const w of this.wait.values()) w.no(new Error('the devtools socket closed (the page or the app went away)')); this.wait.clear(); };
      this.ws.onopen = ok; this.ws.onerror = () => no(new Error('devtools socket failed'));
      this.logs = [];
      this.ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === 'Runtime.exceptionThrown') this.logs.push('EXC ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300)); if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) this.logs.push(d.params.type + ' ' + d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)); const w = d.id && this.wait.get(d.id); if (w) { this.wait.delete(d.id); if (d.error) w.no(new Error(d.error.message)); else w.ok(d.result); } };
    });
  }
  send(method, params = {}) { const id = ++this.id; return new Promise((ok, no) => { if (this.closed) return no(new Error('the devtools socket is closed')); this.wait.set(id, { ok, no }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async ev(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async until(expression, ms = 30_000, what = expression) {
    const end = Date.now() + ms; let last;
    while (Date.now() < end) { try { last = await this.ev(expression); if (last) return last; } catch (e) { last = e.message; } await sleep(250); }
    throw new Error(`timed out (${ms / 1000}s) waiting for ${what}; last: ${JSON.stringify(last)}`);
  }
  /** A real pointer press at the element's centre (scrolled into view first), as a finger on the glass would do. */
  async tap(sel) {
    const box = await this.until(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`, 20_000, `${sel} on screen`);
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
  async key(key, code, vk) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text: key, windowsVirtualKeyCode: vk });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  }
}

// ---- Steps ------------------------------------------------------------------------------------------------------------------
const results = [];
const facts = {};
/** Thrown by a step whose check cannot run on this device (e.g. no HEVC decoder in the emulator): recorded as skipped, not failed. */
class Skip extends Error {}
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); results.push({ name, ok: true, seconds: Math.round((Date.now() - t) / 1000) }); log(`PASS  ${name}`); }
  catch (e) {
    if (e instanceof Skip) { results.push({ name, ok: true, skipped: e.message, seconds: Math.round((Date.now() - t) / 1000) }); log(`SKIP  ${name}: ${e.message}`); return; }
    results.push({ name, ok: false, seconds: Math.round((Date.now() - t) / 1000), error: String(e.message ?? e) });
    log(`FAIL  ${name}: ${e.message ?? e}`);
    try {
      log('app pid now: ' + (sh(`pidof ${PKG} || true`).trim() || 'NONE (the app process is gone)') + '; top: ' + resumed().slice(0, 160));
      try { console.log('  crash buffer: ' + adb('logcat', '-b', 'crash', '-d').trim().split('\n').slice(-15).join(' | ').slice(0, 1500) + ' || events: ' + adb('logcat', '-b', 'events', '-d').split('\n').filter((l) => /am_crash|am_proc_died|am_kill|am_anr/.test(l) && /overcut/.test(l)).slice(-5).join(' | ')); } catch { /* none */ }
      try { console.log('  door log: ' + adb('logcat', '-d', '-s', 'OverCutDoors:V', 'AndroidRuntime:E').split('\n').slice(-12).join(' | ').slice(0, 1500)); } catch { /* none */ }
      const lc = adb('logcat', '-d', '-t', '8000').split('\n').filter((l) => !/glBindAttrib/.test(l) && /AndroidRuntime|FATAL EXCEPTION|SIGSEGV|SIGABRT|tombstone|RustStdoutStderr|Tauri|wry|chromium|cr_console|OverCutDoors|DEBUG|Fatal signal|am_crash|am_proc_died|lmkd|has died|EACCES|FileNotFound|io\.github\.esheliko\.overcut.*(Exception|denied)/.test(l)).slice(-40);
      writeFileSync(`${OUT}/logcat-${results.length}.txt`, lc.join('\n'));
      if (results.filter((r) => !r.ok).length <= 2) console.log('  logcat:\n    ' + lc.map((l) => l.slice(0, 260)).join('\n    '));
    } catch { /* no logcat */ }
    try { writeFileSync(`${OUT}/fail-${results.length}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 })); } catch { /* the emulator itself is gone */ }
  }
}
const shot = (name) => { try { writeFileSync(`${OUT}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 })); } catch { /* best effort */ } };


/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG (what Page.captureScreenshot returns): { width, height, bpp, px }. */
function decodePng(buf) {
  let i = 8, width = 0, height = 0, bpp = 4; const idat = [];
  while (i < buf.length) {
    const n = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8), body = buf.subarray(i + 8, i + 8 + n);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); bpp = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0; if (body[8] !== 8 || !bpp || body[12] !== 0) throw new Error('unsupported PNG'); }
    else if (type === 'IDAT') idat.push(body);
    i += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * bpp, px = new Uint8Array(stride * height);
  for (let y = 0, p = 0; y < height; y++) {
    const f = raw[p++], row = y * stride, up = row - stride;
    for (let x = 0; x < stride; x++, p++) {
      const a = x >= bpp ? px[row + x - bpp] : 0, b = y > 0 ? px[up + x] : 0, c = x >= bpp && y > 0 ? px[up + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      px[row + x] = (raw[p] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0)) & 255;
    }
  }
  return { width, height, bpp, px };
}
/** Mean brightness of the canvas on screen: its four corners and its middle (a 6 px square each), from a compositor screenshot. */
async function pictureLuma() {
  const r = await page.ev(`(() => { const e = document.querySelector('.canvas'); const b = e.getBoundingClientRect(); return { x: Math.max(0, b.x), y: Math.max(0, b.y), width: b.width, height: b.height }; })()`);
  const shotData = await page.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } });
  const img = decodePng(Buffer.from(shotData.data, 'base64'));
  const at = (x, y) => { let sum = 0, n = 0; for (let dy = 0; dy < 6; dy++) for (let dx = 0; dx < 6; dx++) { const k = ((Math.min(img.height - 1, y + dy)) * img.width + Math.min(img.width - 1, x + dx)) * img.bpp; sum += (img.px[k] + img.px[k + 1] + img.px[k + 2]) / 3; n++; } return sum / n; };
  const w = img.width, h = img.height;
  const corners = [at(2, 2), at(w - 8, 2), at(2, h - 8), at(w - 8, h - 8)];
  return { w, h, corner: corners.reduce((a, b) => a + b) / 4, middle: at(w >> 1, h >> 1) };
}

let page;
const needPage = () => { if (!page) throw new Error('skipped: the app never came up'); };
const store = '(window.__overcutStore.getState())';
const summary = `(document.querySelector('#tl-summary')?.textContent ?? '')`;
const videoClips = `(${store}.project.sequences[0].tracks.filter((t) => t.kind === 'video').flatMap((t) => t.clips))`;
const resumed = () => sh('dumpsys activity activities').split('\n').filter((l) => /topResumedActivity|ResumedActivity/.test(l)).join(' ');
// Files reach the app the way a gallery or file manager hands them over: a MediaStore content:// URI with a one-time read grant (a file:// path is
// refused: the app has no storage permission, and a shell-owned file is EACCES to it).
const view = (uri, mime) => log('am: ' + sh(`am start -n ${PKG}/.MainActivity -a android.intent.action.VIEW -d ${uri} -t ${mime} --grant-read-uri-permission`).trim().replace(/\n/g, ' | '));
async function indexed(collection, name, ms = 40_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = sh(`content query --uri content://media/external/${collection} --projection _id:_display_name --where "_display_name='${name}'"`).match(/_id=(\d+)/);
    if (m) return `content://media/external/${collection}/${m[1]}`;
    await sleep(500);
  }
  throw new Error(`${name} never appeared in MediaStore (${collection})`);
}

/** Finds the app's WebView DevTools socket, attaches to its page and opens it with the test hooks (`?e2e=bare`). `editor`: wait for the engine. */
async function connect({ editor = true } = {}) {
  let pid = '';
  for (let i = 0; i < 60 && !pid; i++) { pid = sh(`pidof ${PKG} || true`).trim().split(/\s+/)[0] ?? ''; if (!pid) await sleep(500); }
  if (!pid) { try { writeFileSync(`${OUT}/logcat.txt`, adb('logcat', '-d', '-t', '400')); } catch { /* none */ } throw new Error('the app did not start (see logcat.txt)'); }
  let sock = '';
  for (let i = 0; i < 40 && !sock; i++) { sock = (sh('cat /proc/net/unix').match(/@(webview_devtools_remote_\d+)/g) ?? []).find((s) => s.endsWith(pid)) ?? ''; if (!sock) await sleep(500); }
  if (!sock) { try { writeFileSync(`${OUT}/logcat.txt`, adb('logcat', '-d', '-t', '400')); } catch { /* none */ } throw new Error(`no WebView DevTools socket for pid ${pid}: is overcut_devtools read by MainActivity?`); }
  adb('forward', `tcp:${PORT}`, `localabstract:${sock.slice(1)}`);
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page' && /tauri\.localhost/.test(t.url)); } catch { /* not up yet */ }
    if (!target) await sleep(500);
  }
  if (!target) throw new Error('no page at tauri.localhost in the WebView');
  if (page) { try { page.ws.close(); } catch { /* gone */ } }
  page = new Cdp(target.webSocketDebuggerUrl);
  await page.open();
  const origin = new URL(target.url).origin;
  await page.send('Page.enable'); await page.send('Runtime.enable');
  await page.send('Page.navigate', { url: `${origin}/?e2e=bare` }); // the test hooks (store, preview) exist only with ?e2e
  await sleep(1500);
  if (!editor) return;
  await page.until(`!!window.__overcut && !!window.__overcutStore && document.querySelector('[data-testid=engine]')?.getAttribute('data-backend') != null`, 90_000, 'the engine to start');
  await page.until('!!window.__OVERCUT_SHELL__', 40_000, 'the shell to tell the page what it is (window.__OVERCUT_SHELL__)');
}

log('boot state: ' + sh('getprop ro.build.version.sdk').trim() + ' / ' + sh('getprop ro.product.cpu.abi').trim());
sh('wm size 720x1600'); sh('wm density 320'); // the lane's target phone: 720 x 1600

await step('install the APK and launch it', async () => {
  adb('install', '-r', APK);
  sh('settings put global overcut_devtools 1'); // makes the WebView inspectable (release build otherwise closed)
  // The app's own update check (docs/features/updates.md) must not fetch the live site in CI: point it at nothing until the update steps.
  sh('settings put global overcut_update_base file:///sdcard/overcut-no-update');
  adb('push', CLIP, '/sdcard/Movies/ocsmoke-clip.mp4'); adb('push', CLIP2, '/sdcard/Movies/ocsmoke-other.mp4');
  for (const f of ['clip', 'other']) sh(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Movies/ocsmoke-${f}.mp4 >/dev/null`);
  sh(`am start -n ${PKG}/.MainActivity`);
  await connect();
  Object.assign(facts, await page.ev(`({ shell: window.__OVERCUT_SHELL__ ?? null, bridge: typeof OverCutAndroid !== 'undefined' && typeof OverCutAndroid.share === 'function', keepAwakeBridge: typeof OverCutAndroid !== 'undefined' && typeof OverCutAndroid.keepAwake === 'function', ua: navigator.userAgent, wakeLockApi: 'wakeLock' in navigator, webgl2: !!document.createElement('canvas').getContext('webgl2'), webgpu: 'gpu' in navigator, h264Encoder: typeof VideoEncoder !== 'undefined', isolated: window.crossOriginIsolated, opfs: !!navigator.storage?.getDirectory, memoryGB: navigator.deviceMemory ?? null })`));
  if (facts.shell?.kind !== 'mobile' || facts.shell?.os !== 'android') throw new Error(`not running as the Android app: ${JSON.stringify(facts.shell)}`);
  if (!facts.bridge) throw new Error('window.OverCutAndroid is missing');
  facts.engineBackend = await page.ev(`document.querySelector('[data-testid=engine]').getAttribute('data-backend')`);
  shot('01-started');
});

await step('open-with an mp4 imports it (MB-04 door)', async () => {
  needPage();
  // Keep a project file of the empty project for the last step.
  facts.emptyProjectBytes = await page.ev(`window.__overcut.engine.saveProject(${store}.project).then((b) => b.length)`);
  const b64 = await page.ev(`window.__overcut.engine.saveProject(${store}.project).then((b) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); })`);
  writeFileSync(`${OUT}/Saved.overcut`, Buffer.from(b64, 'base64'));
  const clipUri = await indexed('video/media', 'ocsmoke-clip.mp4');
  await page.ev(`(() => { window.__inc = { events: 0, seen: [] }; window.addEventListener('overcut-incoming', () => { window.__inc.events++; }); })()`);
  adb('logcat', '-c');
  view(clipUri, 'video/mp4');
  try { await page.until(`${summary}.includes('1 clip')`, 90_000, 'the clip on the timeline'); }
  catch (e) {
    log('page console: ' + JSON.stringify(page.logs.slice(-12)));
    log('after the door: ' + JSON.stringify(await page.ev(`({ media: ${store}.project.media.length, summary: ${summary}.slice(0, 60), inc: window.__inc, url: location.href })`).catch((x) => String(x))));
    // Keep the rest of the run meaningful: bring the clip in through the page's own import, then report this door as failed.
    const b64 = readFileSync(CLIP).toString('base64');
    await page.ev(`(() => { const bin = atob(${JSON.stringify(b64)}); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'clip.mp4', { type: 'video/mp4' })); const i = document.querySelector('[data-testid=media-input]'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.until(`${summary}.includes('1 clip')`, 150_000, 'the clip after the fallback import');
    throw new Error('the open-with door did not deliver (fell back to the page import): ' + e.message);
  }
  await page.until(`document.querySelector('.canvas')?.getAttribute('data-loaded') === 'true'`, 30_000, 'the picture');
  shot('02-imported');
});

await step('cut: S splits the clip at the playhead', async () => {
  await page.ev(`(() => { const s = window.__overcutStore; s.setSelection(new Set([${videoClips}[0].id])); s.setPlayhead(30); })()`);
  await sleep(500);
  await page.ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
  await page.key('s', 'KeyS', 83);
  await page.until(`${videoClips}.length === 2`, 15_000, 'two clips after S');
  shot('03-cut');
});

await step('an effect is visible on the picture (vignette darkens the corner)', async () => {
  await page.ev(`(() => { const s = window.__overcutStore; s.setPlayhead(0); s.setSelection(new Set([${videoClips}[0].id])); })()`);
  const sample = async () => { await sleep(1200); return pictureLuma(); };
  const before = await sample();
  await page.ev(`window.dispatchEvent(new CustomEvent('overcut:effects', { detail: { tab: 'effects' } }))`);
  await page.until(`!!document.querySelector('[data-testid=fx-tool]')`, 15_000, 'the Effects tool');
  await page.ev(`document.querySelector('[data-testid=fx-tab-effects]').click()`);
  // A clip with no effects opens on the catalogue; otherwise the catalogue sits behind Add.
  const pick = '[data-testid="fx-pick-overcut.vignette"]';
  if (!(await page.ev(`!!document.querySelector(${JSON.stringify(pick)})?.getBoundingClientRect().width`))) await page.tap('[data-testid=fx-add]');
  await page.tap(pick);
  const added = `(${videoClips}[0].effects ?? []).length === 1`;
  try { await page.until(added, 4_000, 'the vignette after the tap'); }
  catch { facts.effectTapNeededClick = true; await page.ev(`document.querySelector(${JSON.stringify(pick)})?.click()`); }
  await page.until(added, 15_000, 'the vignette on the clip');
  shot('04-effect');
  const after = await sample();
  facts.effectLuma = { before, after };
  if (!(after.corner < before.corner * 0.85)) throw new Error(`the corner did not darken: ${before.corner.toFixed(1)} -> ${after.corner.toFixed(1)}`);
  await page.ev(`document.querySelector('[data-testid=fx-close], [data-testid=sheet-close]')?.click()`);
});

// Device run 1 (Galaxy S24): scrub and play froze after a while (the decoder ran out of surfaces). Here: several rounds of scrubs and Play,
// each must finish its scrubs and move the playhead; the page's open-frame count and decoder stalls are printed for the log.
await step('scrub and play keep working through 4 rounds (device run 1)', async () => {
  const P = 'window.__overcutPreview';
  // A fresh install shows the first-run guide, and its card sits over the Play button on a phone: skip it as a newcomer would.
  if (await page.ev(`!!document.querySelector('[data-testid=guide-skip]')`)) {
    await page.tap('[data-testid=guide-skip]');
    await sleep(500);
    if (await page.ev(`!!document.querySelector('[data-testid=guide-skip]')`)) await page.ev(`document.querySelector('[data-testid=guide-skip]')?.click()`);
  }
  // Tap Play (or Pause) and wait for the button to flip. If the tap missed, print what sits under that point (L-17) and click it, so the
  // decoder check below still runs; the playhead must still move by itself after that.
  const playTap = async (after, round) => {
    await page.tap('button.play');
    try { await page.until(`!!document.querySelector('${after}')`, 4_000, `${after} after the tap`); }
    catch {
      const under = await page.ev(`(() => { const all = [...document.querySelectorAll('button.play')]; const b = all.find((e) => e.getBoundingClientRect().width > 0); const r = b?.getBoundingClientRect(); const e = r ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null; return { count: all.length, under: e ? e.outerHTML.slice(0, 200) : null, isButton: !!(b && e && b.contains(e)) }; })()`);
      facts.playTapMissed = { round, after, ...under };
      console.log('play tap missed', JSON.stringify(facts.playTapMissed));
      await page.ev(`document.querySelector('button.play')?.click()`);
    }
  };
  for (let round = 0; round < 4; round++) {
    const n0 = await page.ev(`${P}.stats().then((s) => s.scrubMs.length)`);
    for (const f of [40 + round * 9, 150 - round * 11, 5 + round]) {
      await page.ev(`${P}.player.seek(${f})`);
      await sleep(250);
    }
    await page.until(`${P}.stats().then((s) => s.scrubMs.length > ${n0})`, 15_000, `the scrubs of round ${round + 1} to draw`);
    const f0 = await page.ev(`${P}.player.frame`);
    await playTap('[data-testid=player-pause]', round);
    await page.until(`${P}.player.frame > ${f0} + 15`, 15_000, `Play to move the playhead in round ${round + 1}`);
    await playTap('[data-testid=player-play]', round);
    await sleep(400);
  }
  facts.decode = await page.ev(`Promise.all([${P}.media(), ${P}.rpc({ name: 'memory' })]).then(([m, mem]) => ({ open: m.map((x) => x.open), stalls: mem.decoderStalls, frameCount: mem.caps.frameCount, streamFrames: mem.caps.streamFrames }))`);
  console.log('decode facts', JSON.stringify(facts.decode));
  if (facts.decode.stalls > 0) throw new Error(`a decoder stalled ${facts.decode.stalls} time(s)`);
  shot('04b-scrub-play');
});

await step('export finishes and the screen is kept awake meanwhile (FU-12)', async () => {
  await page.ev(`(() => { window.__awakeSeen = false; setInterval(() => { try { if (OverCutAndroid.keepingAwake()) window.__awakeSeen = true; } catch (e) { window.__awakeErr = String(e); } }, 50); })()`);
  await page.tap('[data-testid=export-open]');
  await page.until(`!document.querySelector('[data-testid=export-go]')?.disabled && !!document.querySelector('[data-testid=export-go]')`, 40_000, 'Export enabled');
  shot('05-export-sheet');
  await page.tap('[data-testid=export-go]');
  await page.until(`!!document.querySelector('[data-testid=export-done]') || !!document.querySelector('[data-testid=export-error]')`, 240_000, 'the export to end');
  facts.awakeWhileExporting = await page.ev('window.__awakeSeen');
  facts.awakeAfter = await page.ev('OverCutAndroid.keepingAwake()');
  shot('06-export-done');
  if (await page.ev(`!!document.querySelector('[data-testid=export-error]')`)) throw new Error('the export failed: ' + (await page.ev(`document.querySelector('[data-testid=export-error]')?.textContent`)));
  if (facts.awakeWhileExporting !== true) throw new Error('FLAG_KEEP_SCREEN_ON was never set during the export');
  if (facts.awakeAfter !== false) throw new Error('the screen stayed awake after the export ended');
});

await step('save to gallery lands in MediaStore (MB-04 door)', async () => {
  await page.tap('[data-testid=export-save]');
  const q = () => sh(`content query --uri content://media/external/video/media --projection _display_name:relative_path:_size`);
  let rows = '';
  for (let i = 0; i < 40; i++) { rows = q(); if (/OverCut/.test(rows)) break; await sleep(500); }
  facts.mediaStore = rows.trim().split('\n').slice(-3);
  if (!/relative_path=Movies\/OverCut/.test(rows)) throw new Error('no video in Movies/OverCut: ' + rows.slice(0, 300));
});

await step('share opens the system share sheet (MB-04 door)', async () => {
  await page.tap('[data-testid=export-share]');
  let top = '';
  for (let i = 0; i < 30; i++) { top = resumed(); if (/Chooser|Resolver/.test(top)) break; await sleep(500); }
  facts.shareSheet = top.slice(0, 200);
  shot('07-share-sheet');
  sh('input keyevent KEYCODE_BACK'); await sleep(800);
  if (!/Chooser|Resolver/.test(top)) throw new Error('no chooser on screen: ' + top);
});

await step('Share-to-OverCut adds a file to the bin (MB-04 door)', async () => {
  await page.ev(`document.querySelector('[data-testid=export-done-close], [data-testid=export-close]')?.click()`);
  const before = await page.ev(`${store}.project.media.length`);
  await page.ev(`window.__inc = { events: 0, seen: [] }`);
  const otherUri = await indexed('video/media', 'ocsmoke-other.mp4');
  log('am: ' + sh(`am start -n ${PKG}/.MainActivity -a android.intent.action.SEND -t video/mp4 -d ${otherUri} --eu android.intent.extra.STREAM ${otherUri} --grant-read-uri-permission`).trim().replace(/\n/g, ' | '));
  await page.until(`${store}.project.media.length > ${before}`, 90_000, 'a second item in the bin');
  shot('08-shared-in');
});

await step('open-with a .overcut project opens it (MB-04 door)', async () => {
  adb('push', `${OUT}/Saved.overcut`, '/sdcard/Download/ocsmoke-Saved.overcut');
  sh('am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/ocsmoke-Saved.overcut >/dev/null');
  const projUri = await indexed('file', 'ocsmoke-Saved.overcut');
  const before = await page.ev(summary);
  view(projUri, 'application/octet-stream');
  const changed = `${summary} !== ${JSON.stringify(before)}`;
  try { await page.until(changed, 10_000, 'the project to change'); }
  catch {
    // A project open can ask first (the current one has edits): say what is on screen, then answer it the way a person would.
    const ui = await page.ev(`({ dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map((d) => ({ text: d.textContent.slice(0, 160), buttons: [...d.querySelectorAll('button')].map((b) => b.textContent.trim() + '|' + (b.dataset.testid ?? '')) })), toast: document.querySelector('.toast')?.textContent ?? null, summary: ${summary}.slice(0, 80), url: location.href })`);
    log('after .overcut door: ' + JSON.stringify(ui));
    const go = ui.dialogs.flatMap((d) => d.buttons).find((b) => /open|replace|discard|continue|yes|don.t save/i.test(b));
    if (go) { await page.ev(`[...document.querySelectorAll('[role=dialog] button,[role=alertdialog] button')].find((b) => (b.textContent.trim() + '|' + (b.dataset.testid ?? '')) === ${JSON.stringify(go)})?.click()`); log('clicked ' + go); }
    await page.until(changed, 40_000, 'the project to change');
  }
  facts.afterOpenSummary = await page.ev(summary);
  shot('09-project-opened');
});

// M5P-2 / M5P-12: the manifest declares the mic and the vibrator, and Voice-over records 2 s through the WebView (wry asks the OS at the first take;
// `pm grant` stands in for the person's tap on the system prompt, which adb cannot press reliably across Android versions).
await step('Voice-over records 2 s with the microphone granted (M5P-2) and the manifest has VIBRATE (M5P-12)', async () => {
  needPage();
  const pkg = sh(`dumpsys package ${PKG}`);
  for (const p of ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'VIBRATE', 'POST_NOTIFICATIONS']) if (!new RegExp(`android\\.permission\\.${p}`).test(pkg)) throw new Error(`the installed app does not declare ${p}`);
  sh(`pm grant ${PKG} android.permission.RECORD_AUDIO`);
  facts.vibrateApi = await page.ev(`typeof navigator.vibrate === 'function'`);
  const media0 = await page.ev(`${store}.project.media.length`);
  await page.ev(`[...document.querySelectorAll('nav[aria-label=Tools] button')].find((b) => b.textContent.trim() === 'Audio')?.click()`);
  // A CDP tap on a button in a sheet that is still settling can miss (the effect step's effectTapNeededClick): tap, then click if nothing came.
  const tapThen = async (sel, cond, what, fact) => {
    await page.tap(sel);
    try { await page.until(cond, 4_000, `${what} after the tap`); }
    catch { facts[fact] = true; await page.ev(`document.querySelector(${JSON.stringify(sel)})?.click()`); }
  };
  await tapThen('[data-testid=audio-voiceover]', `!!document.querySelector('[data-testid=voiceover]')`, 'the Voice-over tool', 'voiceOverTapNeededClick');
  await page.until(`!!document.querySelector('[data-testid=voiceover]')`, 20_000, 'the Voice-over tool');
  const phase = `document.querySelector('[data-testid=voiceover]')?.dataset.phase`;
  const problem = `!!document.querySelector('[data-testid=record-denied],[data-testid=record-problem]')`;
  await tapThen('[data-testid=record-main]', `${phase} !== 'idle' || ${problem}`, 'the recorder to react', 'recordTapNeededClick');
  await page.until(`${phase} !== 'idle' || ${problem}`, 10_000, 'the recorder to react');
  facts.voPhaseAfterRecord = await page.ev(phase);
  // The page explains the mic before the browser asks (phase "explain", its Continue is record-allow); the test grants the OS permission with pm.
  if (facts.voPhaseAfterRecord === 'explain') await tapThen('[data-testid=record-allow]', `${phase} !== 'explain'`, 'the explanation to close', 'allowTapNeededClick');
  try { await page.until(`${phase} === 'recording' || ${problem}`, 30_000, 'recording to start'); }
  catch (e) { facts.voPhaseStuck = await page.ev(phase); throw e; }
  if (await page.ev(problem)) throw new Error('the microphone was refused: ' + (await page.ev(`document.querySelector('[data-testid=record-denied],[data-testid=record-problem]').textContent`)));
  shot('10-voiceover-recording');
  await sleep(2000);
  await tapThen('[data-testid=record-main]', `document.querySelector('[data-testid=voiceover]')?.dataset.phase !== 'recording'`, 'the recorder to stop', 'stopTapNeededClick');
  await page.until(`${store}.project.media.length > ${media0}`, 30_000, 'the take in the bin');
  facts.voiceOverTake = await page.ev(`${store}.project.media.at(-1).name`);
  shot('11-voiceover-done');
});

await step('an iPhone HEVC portrait clip (stored on its side) plays upright (lane AL)', async () => {
  needPage();
  // Emulator images often ship no HEVC decoder: then this check cannot run here (it is a device run check), so skip instead of failing.
  facts.hevcDecoder = await page.ev(`(async () => { if (typeof VideoDecoder === 'undefined') return 'no WebCodecs'; for (const codec of ['hvc1.1.6.L93.B0', 'hev1.1.6.L93.B0']) { try { if ((await VideoDecoder.isConfigSupported({ codec, codedWidth: 160, codedHeight: 96 })).supported) return codec; } catch { /* next */ } } return null; })()`);
  if (!facts.hevcDecoder || facts.hevcDecoder === 'no WebCodecs') throw new Skip(`this device has no HEVC video decoder (${facts.hevcDecoder ?? 'isConfigSupported false'}); check on the S24`);
  // tests/fixtures/hevc-portrait-rot90.mp4: coded 160x96 HEVC with a -90 display rotation; shown 96x160, red on top, blue at the bottom.
  const b64 = readFileSync('tests/fixtures/hevc-portrait-rot90.mp4').toString('base64');
  const before = await page.ev(`${store}.project.media.length`);
  // The step before leaves the Audio sheet open, and the import input lives in the Media panel: open Media first.
  await page.ev(`[...document.querySelectorAll('nav[aria-label=Tools] button')].find((b) => b.textContent.trim() === 'Media')?.click()`);
  await page.until(`!!document.querySelector('[data-testid=media-input]')`, 15_000, 'the Media panel');
  await page.ev(`(() => { const bin = atob(${JSON.stringify(b64)}); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'IMG_0420.MOV', { type: 'video/quicktime' })); const i = document.querySelector('[data-testid=media-input]'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.until(`${store}.project.media.length > ${before} || !!document.querySelector('[data-testid=bin-error]')`, 60_000, 'the HEVC clip in the bin');
  facts.hevcBinError = await page.ev(`document.querySelector('[data-testid=bin-error]')?.textContent?.slice(0, 160) ?? null`);
  if (facts.hevcBinError) throw new Error('HEVC refused on this device: ' + facts.hevcBinError);
  // The timeline already has clips, so a picture lands in the bin only (one rule everywhere, useMediaBin): add it the way a person does, with its + button.
  await page.until(`!!document.querySelector('button[aria-label="Add IMG_0420.MOV to the timeline"]')`, 30_000, 'the HEVC clip ready in the bin');
  await page.ev(`document.querySelector('button[aria-label="Add IMG_0420.MOV to the timeline"]').click()`);
  const clip = await page.until(`${videoClips}.find((c) => c.media === ${store}.project.media.at(-1).id) ?? null`, 30_000, 'the HEVC clip on the timeline');
  await page.ev(`(() => { const r = ${store}.project.sequences[0].frame_rate; window.__overcutStore.setPlayhead(Math.round(${clip.start} * r.num / r.den / 705600000) + 10); })()`);
  await sleep(2500);
  // The project canvas is 4:3 (the first clip), so the portrait picture is pillarboxed: its top and bottom are the canvas's top and bottom middle.
  const r = await page.ev(`(() => { const e = document.querySelector('.canvas'); const b = e.getBoundingClientRect(); return { x: Math.max(0, b.x), y: Math.max(0, b.y), width: b.width, height: b.height }; })()`);
  const img = decodePng(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })).data, 'base64'));
  const px = (fy) => { const k = (Math.round(img.height * fy) * img.width + (img.width >> 1)) * img.bpp; return [img.px[k], img.px[k + 1], img.px[k + 2]]; };
  facts.hevcTop = px(0.1); facts.hevcBottom = px(0.9);
  shot('12-hevc-portrait');
  const red = ([r, g, b]) => r > 140 && g < 90 && b < 90, blue = ([r, g, b]) => b > 140 && r < 90 && g < 90;
  const coloured = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) > 60;
  // Run 49413161925: the emulator's HEVC decoder hands WebView frames its GL cannot import ("non-existent mailbox"), so no picture at all is drawn.
  // Then orientation cannot be judged here (the S24 decodes HEVC in hardware): skip with the reason; a picture that is drawn but sideways still fails.
  if (!coloured(facts.hevcTop) && !coloured(facts.hevcBottom)) {
    let mailbox = 0;
    try { mailbox = adb('logcat', '-d', '-t', '600').split('\n').filter((l) => /non-existent mailbox|invalid mailbox name/.test(l)).length; } catch { /* no logcat */ }
    facts.hevcGlMailboxErrors = mailbox;
    if (mailbox > 0) throw new Skip(`the emulator's GL cannot draw HEVC frames (${mailbox} shared-image errors in logcat, no picture); check on the S24 (device run 2)`);
  }
  if (!red(facts.hevcTop) || !blue(facts.hevcBottom)) throw new Error(`not upright: top ${facts.hevcTop}, bottom ${facts.hevcBottom}`);
});


// ---- Self-update (docs/features/updates.md) ---------------------------------------------------------------------------------
// Test updates signed with this run's key are copied into the app's own folder, and the update address is pointed at them through
// the global setting `overcut_update_base` (only adb or root can write it, like overcut_devtools). Then the real Kotlin check, download and
// hash checks run, and the shell's switch at the next start and its fallback are checked on the real APK, over a project with clips.
const UPD_DIR = `/data/data/${PKG}/files/ocupd`;
const runningBuild = () => page.ev(`fetch('/app-update/files.json', { cache: 'no-store' }).then((r) => r.json()).then((j) => j.build).catch(() => 0)`);
const marker = () => page.ev(`document.querySelector('meta[name=overcut-update-test]')?.content ?? null`).catch(() => null);
async function restart(opts) {
  sh(`am force-stop ${PKG}`);
  await sleep(1000);
  sh(`am start -n ${PKG}/.MainActivity`);
  await connect(opts);
}
let projectBefore = null;
await step('self-update: a signed update downloads and waits (Reload line)', async () => {
  needPage();
  if (!UPDATES || !existsSync(`${UPDATES}/update-good`)) throw new Skip('no test updates (made by the android job)');
  facts.updateBridge = await page.ev(`typeof OverCutUpdates !== 'undefined' && typeof OverCutUpdates.updateCheck === 'function'`);
  if (!facts.updateBridge) throw new Error('window.OverCutUpdates is missing');
  projectBefore = await page.ev(`({ id: ${store}.project.id, clips: ${videoClips}.length })`);
  if (!projectBefore.clips) throw new Error('the earlier steps left no clips to keep');
  // Save now, as the Reload button does, so the restart below cannot lose the last edit.
  await page.ev(`new Promise((done) => { const wait = []; window.dispatchEvent(new CustomEvent('overcut:flush-save', { detail: { wait } })); Promise.allSettled(wait).then(done); setTimeout(done, 4000); })`);
  facts.updateBuiltin = await runningBuild();
  // Android 14 keeps other users out of Android/data (adb push: secure_mkdirs not permitted; files the shell copies there: EACCES for the
  // app), so the test updates go into the app's own private folder as root (the google_apis emulator allows `adb root`), owned by the
  // app and relabelled for SELinux. Restarting adbd as root drops the DevTools forward, so the app is restarted and reconnected after.
  adb('root');
  adb('wait-for-device');
  const uid = () => { try { return sh('id -u').trim(); } catch { return ''; } };
  for (let i = 0; i < 30 && uid() !== '0'; i++) { await sleep(500); try { adb('wait-for-device'); } catch { /* adbd restarting */ } }
  if (uid() !== '0') throw new Error('adb root did not take (needs a google_apis emulator image)');
  adb('shell', 'mkdir', '-p', '/data/local/tmp/ocupd');
  adb('push', `${UPDATES}/update-good`, `${UPDATES}/update-broken`, '/data/local/tmp/ocupd/');
  sh(`rm -rf ${UPD_DIR} && mkdir -p ${UPD_DIR} && cp -r /data/local/tmp/ocupd/update-good /data/local/tmp/ocupd/update-broken ${UPD_DIR}/ && chown $(stat -c %u:%g /data/data/${PKG}) /data/data/${PKG}/files && chown -R $(stat -c %u:%g /data/data/${PKG}) ${UPD_DIR} && restorecon -R /data/data/${PKG}/files && ls -lZ ${UPD_DIR}/update-good/app-update`);
  // The base is set before the restart, so the check the app makes by itself at start already sees the test update.
  sh(`settings put global overcut_update_base file://${UPD_DIR}/update-good`);
  await restart();
  await page.ev(`OverCutUpdates.updateCheck(${facts.updateBuiltin})`);
  const st = await page.until(`(() => { const s = JSON.parse(OverCutUpdates.updateState()); return s.phase === 'ready' || s.phase === 'error' ? s : null; })()`, 180_000, 'the update to be staged');
  facts.updateStaged = st;
  if (st.phase !== 'ready') throw new Error('staging failed: ' + st.error);
  await page.until(`!!document.querySelector('[data-testid=update-line][data-kind=reload]')`, 20_000, 'the Reload line');
  shot('13-update-ready');
});
await step('self-update: the next start uses the update and the project is still there', async () => {
  needPage();
  if (!projectBefore) throw new Skip('the update was not staged');
  await restart();
  facts.updateRunning = await runningBuild();
  facts.updateMarker = await marker();
  if (facts.updateMarker !== 'good') {
    let why = '';
    try { why = adb('logcat', '-d', '-s', 'RustStdoutStderr:*').split('\n').filter((l) => /OverCut web copy/.test(l)).slice(-6).join(' | '); } catch { /* none */ }
    try { why += ' || pointer: ' + sh(`cat /data/data/${PKG}/${PKG}/web-updates/current.json; ls /data/data/${PKG}/${PKG}/web-updates`).replace(/\s+/g, ' '); } catch { /* not root */ }
    throw new Error(`the app still runs the built-in copy (build ${facts.updateRunning}, marker ${facts.updateMarker}): ${why}`);
  }
  const after = await page.until(`${store}.project.id === ${JSON.stringify(projectBefore.id)} ? { id: ${store}.project.id, clips: ${videoClips}.length } : null`, 60_000, 'the same project to reopen');
  if (after.clips !== projectBefore.clips) throw new Error(`project changed: ${JSON.stringify(projectBefore)} -> ${JSON.stringify(after)}`);
  await sleep(4000); // the page marks the copy good once the editor has loaded (update/app.ts polls every second)
  shot('14-updated');
});
await step('self-update: a broken update falls back to the last good copy after two starts', async () => {
  needPage();
  if (facts.updateMarker !== 'good') throw new Skip('the good update did not run');
  sh(`settings put global overcut_update_base file://${UPD_DIR}/update-broken`);
  await page.ev(`OverCutUpdates.updateCheck(${facts.updateRunning})`);
  const st = await page.until(`(() => { const s = JSON.parse(OverCutUpdates.updateState()); return s.phase === 'ready' || s.phase === 'error' ? s : null; })()`, 120_000, 'the broken update to be staged');
  if (st.phase !== 'ready') throw new Error('staging failed: ' + st.error);
  const seen = [];
  for (let i = 0; i < 2; i++) { await restart({ editor: false }); await sleep(3000); seen.push(await marker()); }
  facts.updateBrokenStarts = seen;
  if (!seen.includes('broken')) throw new Error(`the broken update never ran (${seen})`);
  await restart();
  facts.updateAfterFallback = await marker();
  if (facts.updateAfterFallback !== 'good') throw new Error(`no fallback after two failed starts: marker ${facts.updateAfterFallback}`);
  const after = await page.until(`${store}.project.id === ${JSON.stringify(projectBefore.id)} ? ${videoClips}.length : null`, 60_000, 'the same project after the fallback');
  if (after !== projectBefore.clips) throw new Error(`project changed after the fallback: ${after} clips, was ${projectBefore.clips}`);
  shot('15-fallback');
});

try { sh('settings put global overcut_update_base file:///sdcard/overcut-no-update'); } catch { /* emulator gone */ }
// Back to a plain adbd: files the next script pushes to /sdcard as root would not be readable by the app.
try { if (sh('id -u').trim() === '0') { adb('unroot'); adb('wait-for-device'); } } catch { /* emulator gone */ }
writeFileSync(`${OUT}/result.json`, JSON.stringify({ at: new Date().toISOString(), seconds: Math.round((Date.now() - T0) / 1000), results, facts }, null, 2));
const failed = results.filter((r) => !r.ok);
const md = ['| step | result | s |', '|---|---|---|', ...results.map((r) => `| ${r.name} | ${r.skipped ? 'skipped: ' + String(r.skipped).slice(0, 140).replace(/\|/g, '/') : r.ok ? 'pass' : '**FAIL** ' + String(r.error).slice(0, 160).replace(/\|/g, '/')} | ${r.seconds} |`)].join('\n');
writeFileSync(`${OUT}/summary.md`, md + '\n');
console.log('\n' + md + '\n\nfacts: ' + JSON.stringify(facts));
process.exit(failed.length ? 1 : 0);
