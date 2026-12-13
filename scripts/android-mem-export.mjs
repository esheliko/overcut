#!/usr/bin/env node
// M5 lane W: the MEM exit criterion, measured in the label-gated `android-smoke` job (mobile.yml), right after the short smoke, on the SAME emulator.
// "Edit and export a 5 min 1080p project in the 4 GB emulator without the app being killed" (docs/m5/LEDGER.md, docs/m5/exit-measurements.md).
//
// What it does: reinstalls the APK (clean process), hands the app a 5 min 1080p30 mp4 (made by ffmpeg on the runner) through the open-with door,
// cuts it, adds an effect, starts the export and polls for as long as the cap allows, then runs /diagnostics ("Export speed") for the emulator
// x_realtime figure. A sampler records the app's memory (kernel PSS or RSS, see the sampler) every few seconds from before the import to the end.
// Pass = the app's main process keeps the same pid from first launch to the last sample and logcat shows no kill/death of it.
// The (software, swiftshader) emulator may export slower than real time: the cap (--export-cap-min) ends the wait, the 5 min project stays loaded
// throughout, the export progress is recorded, and the full 5 min export is measured on the S24 in device run 1 (ledger FU-6).
//
// usage: node scripts/android-mem-export.mjs --apk out/overcut-x86_64.apk --clip android-mem/clip-5min.mp4 [--out android-mem] [--export-cap-min 18]
// Needs only adb on PATH and Node 22 (global WebSocket, fetch), like scripts/android-app-smoke.mjs (whose DevTools client this repeats in short).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const APK = arg('apk', 'out/overcut-x86_64.apk');
const CLIP = arg('clip', 'android-mem/clip-5min.mp4');
const OUT = resolve(arg('out', 'android-mem'));
const CAP_MS = Number(arg('export-cap-min', '18')) * 60_000;
const PKG = 'io.github.esheliko.overcut';
const PORT = 9223;
const NAME = 'ocmem-5min.mp4';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const sh = (cmd) => adb('shell', cmd);
const log = (m) => { const l = `[${((Date.now() - T0) / 1000).toFixed(0).padStart(5)}s] ${m}`; console.log(l); appendFileSync(`${OUT}/log.txt`, l + '\n'); };
const shot = (name) => { try { writeFileSync(`${OUT}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 })); } catch { /* best effort */ } };
const pidOf = () => (sh(`pidof ${PKG} || true`).trim().split(/\s+/)[0] ?? '');

class Cdp {
  constructor(url) { this.url = url; this.id = 0; this.wait = new Map(); this.logs = []; }
  open() {
    return new Promise((ok, no) => {
      this.ws = new WebSocket(this.url);
      this.ws.onclose = () => { this.closed = true; for (const w of this.wait.values()) w.no(new Error('the devtools socket closed (the page or the app went away)')); this.wait.clear(); };
      this.ws.onopen = ok; this.ws.onerror = () => no(new Error('devtools socket failed'));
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
    while (Date.now() < end) { try { last = await this.ev(expression); if (last) return last; } catch (e) { last = e.message; } await sleep(500); }
    throw new Error(`timed out (${ms / 1000}s) waiting for ${what}; last: ${JSON.stringify(last)}`);
  }
  async tap(sel) {
    const box = await this.until(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`, 20_000, `${sel} on screen`);
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
  async key(key, code, vk) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text: key, windowsVirtualKeyCode: vk });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  }
}

// ---- The memory sampler: PSS of every process of the app (main + the WebView's sandboxed renderer), every few seconds -----------------
const samples = []; // { t (s), phase, kb: { name: kb }, total, avail (system MemAvailable kB), pid }
let phase = 'start';
// NOT `dumpsys meminfo`: run 1 showed it makes the WebView app take a native SIGTRAP crash ("Native crash, Trap" in am_crash, in libmonochrome) within seconds of
// the first sample, so the measurement itself killed the app. The kernel's own numbers are read instead: /proc/<pid>/smaps_rollup (PSS, needs root: `su 0` on the
// userdebug google_apis image) or, where that is denied, /proc/<pid>/status (RSS). Main process plus the WebView's sandboxed renderer process(es).
const metric = { name: null };
const procKb = (pid) => {
  for (const cmd of [`grep -E '^Pss:' /proc/${pid}/smaps_rollup`, `su 0 grep -E '^Pss:' /proc/${pid}/smaps_rollup`]) {
    try { const m = sh(cmd + ' 2>/dev/null').match(/Pss:\s+(\d+)/); if (m) { metric.name ??= 'PSS'; return Number(m[1]); } } catch { /* denied or no su */ }
  }
  try { const m = sh(`grep -E '^VmRSS:' /proc/${pid}/status`).match(/VmRSS:\s+(\d+)/); if (m) { metric.name ??= 'RSS'; return Number(m[1]); } } catch { /* gone */ }
  return null;
};
function sample() {
  try {
    const main = pidOf();
    const kb = {};
    if (main) { const v = procKb(main); if (v !== null) kb.main = v; }
    for (const l of sh('ps -A -o PID,NAME').split('\n')) { const m = l.trim().match(/^(\d+)\s+(.*sandboxed_process.*)$/); if (m) { const v = procKb(m[1]); if (v !== null) kb[`renderer${kb.renderer ? '2' : ''}`] = v; } }
    const total = Object.values(kb).reduce((x, y) => x + y, 0);
    const avail = Number((sh('grep MemAvailable /proc/meminfo').match(/(\d+)/) ?? [])[1] ?? 0);
    const s = { t: Math.round((Date.now() - T0) / 1000), phase, kb, total, avail, pid: main };
    samples.push(s); return s;
  } catch (e) { log('sample failed: ' + e.message); return null; }
}
let sampling = true;
(async () => { while (sampling) { sample(); await sleep(4000); } })();

const facts = { clipBytes: statSync(CLIP).size };
const results = [];
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); results.push({ name, ok: true, seconds: Math.round((Date.now() - t) / 1000) }); log(`PASS  ${name}`); }
  catch (e) {
    results.push({ name, ok: false, seconds: Math.round((Date.now() - t) / 1000), error: String(e.message ?? e) });
    log(`FAIL  ${name}: ${e.message ?? e}`);
    log('app pid now: ' + (pidOf() || 'NONE (the app process is gone)') + '; page console: ' + JSON.stringify(page?.logs.slice(-8) ?? []));
    shot(`fail-${results.length}`);
    try { // print the cause into the job log itself (artifacts are not always reachable): crash buffer, kills, and the app's own last lines
      console.log('  crash buffer: ' + adb('logcat', '-b', 'crash', '-d').trim().split('\n').slice(-20).join(' | ').slice(0, 2500));
      console.log('  events: ' + adb('logcat', '-b', 'events', '-d').split('\n').filter((l) => /am_crash|am_proc_died|am_kill|am_anr|am_proc_start/.test(l) && /overcut/.test(l)).slice(-8).join(' | '));
      const lc = adb('logcat', '-d', '-t', '20000').split('\n').filter((l) => !/glBindAttrib/.test(l) && /AndroidRuntime|FATAL EXCEPTION|SIGSEGV|SIGABRT|Fatal signal|lmkd|has died|Killing|OutOfMemory|RustStdoutStderr|chromium|cr_console|OverCutDoors|DEBUG|io\.github\.esheliko\.overcut/.test(l)).slice(-45);
      console.log('  logcat tail:\n    ' + lc.map((l) => l.slice(0, 280)).join('\n    '));
      console.log('  last PSS samples: ' + JSON.stringify(samples.slice(-4).map((x) => ({ t: x.t, phase: x.phase, mb: Math.round(x.total / 1024), pid: x.pid }))));
    } catch { /* no logcat */ }
  }
}
let page;
let firstPid = '';
const store = '(window.__overcutStore.getState())';
const summary = `(document.querySelector('#tl-summary')?.textContent ?? '')`;
const videoClips = `(${store}.project.sequences[0].tracks.filter((t) => t.kind === 'video').flatMap((t) => t.clips))`;
async function indexed(name, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = sh(`content query --uri content://media/external/video/media --projection _id:_display_name --where "_display_name='${name}'"`).match(/_id=(\d+)/);
    if (m) return `content://media/external/video/media/${m[1]}`;
    await sleep(1000);
  }
  throw new Error(`${name} never appeared in MediaStore`);
}
async function attach(urlPart) {
  const pid = pidOf(); let sock = '';
  for (let i = 0; i < 40 && !sock; i++) { sock = (sh('cat /proc/net/unix').match(/@(webview_devtools_remote_\d+)/g) ?? []).find((s) => s.endsWith(pid)) ?? ''; if (!sock) await sleep(500); }
  if (!sock) throw new Error(`no WebView DevTools socket for pid ${pid}`);
  adb('forward', `tcp:${PORT}`, `localabstract:${sock.slice(1)}`);
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page' && urlPart.test(t.url)); } catch { /* not up yet */ }
    if (!target) await sleep(500);
  }
  if (!target) throw new Error('no page in the WebView');
  const p = new Cdp(target.webSocketDebuggerUrl); await p.open();
  await p.send('Page.enable'); await p.send('Runtime.enable');
  return { p, origin: new URL(target.url).origin };
}

log('device: sdk ' + sh('getprop ro.build.version.sdk').trim() + ', ' + sh('getprop ro.product.cpu.abi').trim() + ', ' + sh('grep MemTotal /proc/meminfo').trim() + '; clip ' + (facts.clipBytes / 1e6).toFixed(1) + ' MB');
sh('wm size 720x1600'); sh('wm density 320');
let origin = '';

await step('fresh install, launch, 5 min clip handed over (open-with door)', async () => {
  phase = 'install';
  try { adb('uninstall', PKG); } catch { /* not installed */ }
  adb('install', APK);
  sh('settings put global overcut_devtools 1');
  adb('push', CLIP, `/sdcard/Movies/${NAME}`);
  sh(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Movies/${NAME} >/dev/null`);
  adb('logcat', '-c');
  sh(`am start -n ${PKG}/.MainActivity`);
  for (let i = 0; i < 60 && !firstPid; i++) { firstPid = pidOf(); if (!firstPid) await sleep(500); }
  if (!firstPid) throw new Error('the app did not start');
  facts.firstPid = firstPid;
  const a = await attach(/tauri\.localhost/); page = a.p; origin = a.origin;
  await page.send('Page.navigate', { url: `${origin}/?e2e=bare` });
  await sleep(1500);
  await page.until(`!!window.__overcut && !!window.__overcutStore && document.querySelector('[data-testid=engine]')?.getAttribute('data-backend') != null`, 90_000, 'the engine to start');
  facts.engineBackend = await page.ev(`document.querySelector('[data-testid=engine]').getAttribute('data-backend')`);
  facts.deviceMemoryGB = await page.ev('navigator.deviceMemory ?? null');
  phase = 'baseline'; await sleep(8000); // a few idle samples before the import
  log(`memory metric: ${metric.name}; idle sample: ${JSON.stringify(samples.at(-1))}`);
  const uri = await indexed(NAME);
  phase = 'import';
  const t = Date.now();
  log('am: ' + sh(`am start -n ${PKG}/.MainActivity -a android.intent.action.VIEW -d ${uri} -t video/mp4 --grant-read-uri-permission`).trim().replace(/\n/g, ' | '));
  await page.until(`${summary}.includes('1 clip')`, 600_000, 'the 5 min clip on the timeline');
  facts.importSeconds = Math.round((Date.now() - t) / 1000);
  await page.until(`document.querySelector('.canvas')?.getAttribute('data-loaded') === 'true'`, 60_000, 'the picture');
  facts.projectSeconds = await page.ev(`(() => { const c = ${videoClips}[0]; return c ? c.duration / 705600000 : null; })()`);
  facts.timelineSummary = await page.ev(summary);
  shot('01-imported');
});

await step('edit: cut at 1:00 and add a vignette', async () => {
  phase = 'edit';
  await page.ev(`(() => { const s = window.__overcutStore; s.setSelection(new Set([${videoClips}[0].id])); s.setPlayhead(60 * 30); })()`);
  await sleep(1500);
  await page.ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
  await page.key('s', 'KeyS', 83);
  await page.until(`${videoClips}.length === 2`, 20_000, 'two clips after S');
  await page.ev(`(() => { const s = window.__overcutStore; s.setPlayhead(0); s.setSelection(new Set([${videoClips}[0].id])); })()`);
  await page.ev(`window.dispatchEvent(new CustomEvent('overcut:effects', { detail: { tab: 'effects' } }))`);
  await page.until(`!!document.querySelector('[data-testid=fx-tool]')`, 20_000, 'the Effects tool');
  await page.ev(`document.querySelector('[data-testid=fx-tab-effects]').click()`);
  const pick = '[data-testid="fx-pick-overcut.vignette"]';
  if (!(await page.ev(`!!document.querySelector(${JSON.stringify(pick)})?.getBoundingClientRect().width`))) await page.tap('[data-testid=fx-add]');
  await page.tap(pick);
  const added = `(${videoClips}[0].effects ?? []).length === 1`;
  try { await page.until(added, 4_000, 'the vignette after the tap'); } catch { await page.ev(`document.querySelector(${JSON.stringify(pick)})?.click()`); }
  await page.until(added, 20_000, 'the vignette on the clip');
  await page.ev(`document.querySelector('[data-testid=fx-close], [data-testid=sheet-close]')?.click()`);
  shot('02-edited');
});

const exp = { started: false, done: false, error: null, progress: [] };
await step(`export: runs up to ${CAP_MS / 60000} min, app must stay alive`, async () => {
  phase = 'export';
  await page.tap('[data-testid=export-open]');
  await page.until(`!document.querySelector('[data-testid=export-go]')?.disabled && !!document.querySelector('[data-testid=export-go]')`, 60_000, 'Export enabled');
  facts.exportSummary = await page.ev(`document.querySelector('[data-testid=export-summary]')?.textContent ?? null`);
  shot('03-export-sheet');
  const t = Date.now();
  await page.tap('[data-testid=export-go]'); exp.started = true;
  let lastLog = 0;
  while (Date.now() - t < CAP_MS) {
    await sleep(5000);
    if (!pidOf() || pidOf() !== firstPid) throw new Error(`the app process changed or died during the export (first pid ${firstPid}, now ${pidOf() || 'none'}) after ${Math.round((Date.now() - t) / 1000)} s`);
    let st;
    try { st = await page.ev(`({ done: !!document.querySelector('[data-testid=export-done]'), err: document.querySelector('[data-testid=export-error]')?.textContent ?? null, pct: document.querySelector('[data-testid=export-progress]')?.getAttribute('aria-valuenow') ?? null, meta: document.querySelector('.export-meta')?.textContent ?? null })`); }
    catch (e) { throw new Error('the page stopped answering during the export: ' + e.message); }
    const sec = Math.round((Date.now() - t) / 1000);
    exp.progress.push({ sec, pct: st.pct, meta: st.meta });
    if (sec - lastLog >= 30) { lastLog = sec; log(`export ${sec}s: ${st.pct}% ${st.meta ?? ''}; PSS ${(samples.at(-1)?.total / 1024).toFixed(0)} MB`); }
    if (st.err) { exp.error = st.err; throw new Error('the export failed: ' + st.err); }
    if (st.done) { exp.done = true; break; }
  }
  facts.exportSeconds = Math.round((Date.now() - t) / 1000);
  facts.exportDone = exp.done;
  facts.exportPercentAtEnd = exp.progress.at(-1)?.pct ?? null;
  shot(exp.done ? '04-export-done' : '04-export-capped');
  if (!exp.done) {
    facts.exportExtrapolatedMin = exp.progress.at(-1)?.pct > 0 ? +(facts.exportSeconds / (exp.progress.at(-1).pct / 100) / 60).toFixed(1) : null;
    log(`cap reached at ${facts.exportPercentAtEnd}% after ${facts.exportSeconds} s; extrapolated full export ${facts.exportExtrapolatedMin} min on this emulator (software encoder + swiftshader)`);
    await page.ev(`document.querySelector('[data-testid=export-cancel]')?.click()`).catch(() => undefined);
    await sleep(3000);
  }
});

phase = 'after-export'; await sleep(8000);
facts.pidAtEndOfMem = pidOf();

await step('diagnostics: Export speed on the emulator (not the exit number)', async () => {
  phase = 'diagnostics';
  await page.send('Page.navigate', { url: `${origin}/diagnostics` });
  await sleep(2000);
  await page.until(`!!document.querySelector('[data-testid=run-test]')`, 60_000, '/diagnostics');
  await page.tap('[data-testid=run-test]');
  await page.until(`!!document.querySelector('[data-testid=report]')`, 420_000, 'the diagnostics report');
  facts.diagReport = await page.ev(`document.querySelector('[data-testid=report]').value`);
  facts.diagResults = await page.ev(`document.querySelector('[data-testid=results]').innerText`);
  writeFileSync(`${OUT}/diagnostics-report.txt`, facts.diagReport + '\n\n' + facts.diagResults);
  facts.x_realtime = (facts.diagReport.match(/x_realtime[=:\s"]+([\d.]+)/) ?? [])[1] ?? null;
  shot('05-diagnostics');
});

sampling = false; await sleep(500); sample();
const lastPid = pidOf();
let killLines = [];
try {
  const full = adb('logcat', '-d', '-t', '30000');
  writeFileSync(`${OUT}/logcat-filtered.txt`, full.split('\n').filter((l) => !/glBindAttrib/.test(l) && /AndroidRuntime|FATAL EXCEPTION|SIGSEGV|SIGABRT|Fatal signal|lmkd|has died|am_kill|am_proc_died|am_crash|am_anr|Killing|OutOfMemory|cr_console|chromium.*ERROR|OverCutDoors/.test(l)).slice(-400).join('\n'));
  killLines = full.split('\n').filter((l) => /has died|am_proc_died|am_kill|lmkd.*kill|Killing \d+:io\.github\.esheliko|FATAL EXCEPTION|Fatal signal/.test(l) && /esheliko\.overcut|overcut/i.test(l));
  try { writeFileSync(`${OUT}/events.txt`, adb('logcat', '-b', 'events', '-d')); } catch { /* none */ }
} catch { /* no logcat */ }

// Samples of the 'start' and 'install' phases belong to the previous run's app (the smoke's), which the uninstall removes: they are not this app's.
const mine = samples.filter((s) => !['start', 'install'].includes(s.phase));
const peak = mine.reduce((m, s) => (s.total > m.total ? s : m), { total: 0 });
const peakByProc = Object.entries(peak.kb ?? {}).map(([n, v]) => `${n} ${(v / 1024).toFixed(0)} MB`).join(', ');
const minAvail = mine.filter((s) => s.avail).reduce((m, s) => Math.min(m, s.avail), Infinity);
const alive = !!firstPid && lastPid === firstPid && killLines.length === 0 && mine.every((s) => !s.pid || s.pid === firstPid);
const byPhase = {};
for (const s of mine) byPhase[s.phase] = Math.max(byPhase[s.phase] ?? 0, s.total);
const mem = { metric: metric.name, peakPssMB: +(peak.total / 1024).toFixed(0), peakAtSec: peak.t, peakPhase: peak.phase, peakByProcess: peakByProc, peakByPhaseMB: Object.fromEntries(Object.entries(byPhase).map(([k, v]) => [k, +(v / 1024).toFixed(0)])), minSystemAvailMB: Number.isFinite(minAvail) ? +(minAvail / 1024).toFixed(0) : null, samples: samples.length, firstPid, lastPid, killLines: killLines.slice(0, 5) };
writeFileSync(`${OUT}/meminfo-series.csv`, ['t_s,phase,total_pss_mb,sys_avail_mb,pid,' + 'by_process', ...samples.map((s) => `${s.t},${s.phase},${(s.total / 1024).toFixed(1)},${(s.avail / 1024).toFixed(0)},${s.pid},"${Object.entries(s.kb).map(([n, v]) => `${n}=${(v / 1024).toFixed(0)}`).join(' ')}"`)].join('\n'));
writeFileSync(`${OUT}/result.json`, JSON.stringify({ at: new Date().toISOString(), seconds: Math.round((Date.now() - T0) / 1000), alive, mem, exp, results, facts: { ...facts, diagReport: undefined } }, null, 2));
const md = [
  `**MEM: ${alive ? 'PASS' : 'FAIL'}**: the app process ${alive ? `kept pid ${firstPid} from launch to the end, no kill or death in logcat` : `did NOT survive (first pid ${firstPid}, last ${lastPid || 'none'}; ${killLines.length} kill/death lines)`}.`,
  '',
  `| | |`, `|---|---|`,
  `| project | ${facts.timelineSummary ?? '?'} (${facts.projectSeconds ? Math.round(facts.projectSeconds) + ' s of 1080p30' : '?'}; source ${(facts.clipBytes / 1e6).toFixed(0)} MB) |`,
  `| peak ${metric.name ?? 'memory'} (main + WebView renderer) | **${mem.peakPssMB} MB** at ${mem.peakAtSec} s in phase "${mem.peakPhase}" (${peakByProc}) |`,
  `| peak PSS by phase (MB) | ${Object.entries(mem.peakByPhaseMB).map(([k, v]) => `${k} ${v}`).join(', ')} |`,
  `| lowest system MemAvailable | ${mem.minSystemAvailMB ?? '?'} MB of ${(Number((sh('grep MemTotal /proc/meminfo').match(/(\d+)/) ?? [])[1] ?? 0) / 1024).toFixed(0)} MB |`,
  `| import (open-with to timeline) | ${facts.importSeconds ?? '?'} s |`,
  `| export | ${exp.done ? `finished in ${facts.exportSeconds} s` : `NOT finished: capped at ${facts.exportSeconds} s, ${facts.exportPercentAtEnd}% done (extrapolated ${facts.exportExtrapolatedMin ?? '?'} min); full 5 min export is measured on the S24 (device run 1)`} ${exp.error ? '; error: ' + exp.error : ''} |`,
  `| export settings | ${facts.exportSummary ?? '?'} |`,
  `| diagnostics Export speed, emulator (NOT the exit number) | x_realtime ${facts.x_realtime ?? 'not read'} |`,
  `| meminfo samples | ${mem.samples}, every ~4 s (series in meminfo-series.csv) |`,
  '', '| step | result | s |', '|---|---|---|', ...results.map((r) => `| ${r.name} | ${r.ok ? 'pass' : '**FAIL** ' + String(r.error).slice(0, 200).replace(/\|/g, '/')} | ${r.seconds} |`),
].join('\n');
writeFileSync(`${OUT}/summary.md`, md + '\n');
console.log('\n' + md + '\n');
process.exit(alive && results.every((r) => r.ok) ? 0 : 1);
