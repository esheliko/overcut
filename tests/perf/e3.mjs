#!/usr/bin/env node
/* global window */
// E3 / E4 run on a real machine (docs/features/vfr-drift.md "Device run"): builds the exit project in the real app with generated media, drives the
// preview and prints an `overcut_device_report` line for `npm run perf:device`.
//   node tests/perf/e3.mjs                      E3: 30 min 4K project, 60 s scripted scrub-and-play, then op latency while editing
//   node tests/perf/e3.mjs --e4                 E4: 2 h drift project, plays it start to end (2 h), drift max / p99 from the player's samples
//   node tests/perf/e3.mjs --e4 --minutes 10    a shorter E4 run (the report says how long it was: label the number as such)
// Options: --channel chrome (the installed Chrome: hardware decode, use this on the laptop), --headed, --url <served app> (default: serves
// apps/web/dist, so `npm run build` first), --media <dir> (default: a temp folder; needs ffmpeg the first time), --out <file>.
// Container runs are smoke checks of the script only: software decode makes the numbers meaningless there.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { MEDIA_DIR, makeMedia, PROJECTS, projectOps, projectTicks, TICKS } from './projects.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const which = args.includes('--e4') ? 'e4' : 'e3';
const minutes = Number(opt('--minutes', which === 'e4' ? 120 : 1)); // E3: a scale on its 40 s of playback (1 = the scripted 60 s run)
const log = (s) => console.error(`e3: ${s}`);
const PORT = 4198;

let server;
let base = opt('--url');
if (!base) {
  base = `http://localhost:${PORT}`;
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: 'apps/web', stdio: 'ignore', shell: process.platform === 'win32' });
  process.on('exit', () => server.kill());
  for (let i = 0; i < 75; i++) { try { if ((await fetch(base)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 200)); }
}
const media = makeMedia(opt('--media', MEDIA_DIR), [PROJECTS[which].media])[PROJECTS[which].media];
const launch = { headless: !args.includes('--headed'), ...(opt('--channel') ? { channel: opt('--channel') } : {}) };
if (process.env.PLAYWRIGHT_CHROMIUM_PATH && !launch.channel) Object.assign(launch, { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH, args: ['--no-sandbox'] });
const browser = await chromium.launch({ ...launch, args: [...(launch.args ?? []), '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Performance.enable');
let peakHeap = 0;
const sampleHeap = async () => {
  const { metrics } = await cdp.send('Performance.getMetrics');
  peakHeap = Math.max(peakHeap, metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0);
};
const heapTimer = setInterval(() => void sampleHeap().catch(() => {}), 1000);
const stats = () => page.evaluate(() => window.__overcutPreview.stats());
const seek = (f) => page.evaluate((f) => window.__overcutPreview.player.seek(f), f);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : undefined; };
const tests = {};
try {
  // 1. The app with test hooks, the media imported, the exit project built through the store (the ops the UI sends).
  await page.goto(`${base}/?e2e=bare`);
  await page.waitForFunction(() => !!window.__overcut && !!window.__overcutStore, null, { timeout: 60_000 });
  await page.getByTestId('media-input').setInputFiles(media);
  await page.waitForFunction(async () => ((await window.__overcutPreview?.media())?.length ?? 0) > 0, null, { timeout: 60_000 });
  const ids = await page.evaluate(async () => {
    const p = await window.__overcut.session.editing.project();
    const seq = p.sequences[0];
    const v1 = seq.tracks.find((t) => t.kind === 'video');
    const a1 = seq.tracks.find((t) => t.kind === 'audio');
    return { seq: seq.id, media: p.media[0].id, v1: v1.id, a1: a1.id, remove: [...v1.clips, ...a1.clips].map((c) => c.id) };
  });
  const ops = projectOps(which, ids);
  const t0 = Date.now();
  for (let i = 0; i < ops.length; i += 200) await page.evaluate((o) => window.__overcutStore.apply(o), ops.slice(i, i + 200));
  log(`${PROJECTS[which].name}: ${ops.length} ops in ${Date.now() - t0} ms`);
  const fps = 30;
  const endFrame = Math.floor((projectTicks(which) / TICKS) * fps);

  if (which === 'e3') {
    // 2. E3: 60 s scripted scrub-and-play: play 20 s from the start, 20 random seeks, play 10 s in the middle, play 10 s before the end.
    const before = await stats();
    const play = async (from, seconds) => { await seek(from); await page.waitForTimeout(300); await page.keyboard.press('Space'); await page.waitForTimeout(seconds * 1000); await page.keyboard.press('Space'); };
    await play(0, 20 * minutes);
    const n0 = (await stats()).scrubMs.length;
    for (let i = 0; i < 20; i++) { await seek(Math.floor(((i * 7919) % 997) / 997 * endFrame)); await page.waitForTimeout(500); }
    const scrub = (await stats()).scrubMs.slice(n0);
    const first = (await stats()).firstUpdateMs.slice(-20);
    await play(Math.floor(endFrame / 2), 10 * minutes);
    await play(endFrame - 12 * fps, 10 * minutes);
    const s = await stats();
    const presented = s.presented - before.presented;
    const dropped = s.dropped - before.dropped;
    // 3. Op latency while editing: 20 moves of a V2 overlay clip and back, each timed from apply to the store's answer.
    const lat = await page.evaluate(async () => {
      const p = await window.__overcut.session.editing.project();
      const v2 = p.sequences[0].tracks.find((t) => t.name === 'V2');
      const out = [];
      for (let i = 0; i < 20; i++) {
        const c = v2.clips[i % v2.clips.length];
        const t = performance.now();
        await window.__overcutStore.apply([{ op: 'move', clip: c.id, track: v2.id, start: c.start + (i % 2 ? 0 : 705_600_000 / 30) }]);
        out.push(performance.now() - t);
      }
      return out;
    });
    tests.e3 = {
      project: PROJECTS.e3.name, played_s: 40 * minutes, presented, dropped, dropped_pct: presented + dropped ? (100 * dropped) / (presented + dropped) : 0,
      late_p95_ms: pct(s.late.slice(-presented), 0.95), scrub_first_p50_ms: pct(first, 0.5), scrub_exact_p50_ms: pct(scrub, 0.5),
      op_latency_p95_ms: pct(lat, 0.95), peak_js_heap_mb: 0,
    };
  } else {
    // 2. E4: play from 0 for `minutes`; the player keeps the last drift samples, so read and add them every 4 minutes.
    await seek(0);
    await page.waitForTimeout(500);
    await page.keyboard.press('Space');
    const all = [];
    const until = Date.now() + minutes * 60_000;
    let seen = 0;
    while (Date.now() < until) {
      await page.waitForTimeout(Math.min(240_000, Math.max(1000, until - Date.now())));
      const d = (await stats()).drift;
      // `drift` is a sliding window: when full (16384) the player drops its oldest 8192. Take only what is new since the last read.
      const fresh = d.length >= seen ? d.length - seen : d.length - Math.max(0, seen - 8192);
      all.push(...d.slice(d.length - Math.max(0, Math.min(d.length, fresh))));
      seen = d.length;
      log(`${Math.round((minutes * 60_000 - (until - Date.now())) / 60_000)} min, ${all.length} drift samples`);
    }
    await page.keyboard.press('Space');
    const frame = TICKS / fps;
    const abs = all.map(Math.abs);
    tests.e4 = { project: PROJECTS.e4.name, played_min: minutes, label: minutes >= 120 ? 'full 2 h run' : `${minutes} min run (shorter than 2 h)`, samples: all.length,
      drift_max_frames: abs.length ? Math.max(...abs) / frame : undefined, drift_p99_frames: abs.length ? pct(abs, 0.99) / frame : undefined, dropped: (await stats()).dropped, drift_mean_ms: all.length ? all.reduce((a, b) => a + b, 0) / all.length / (TICKS / 1000) : undefined, late_p95_ms: pct((await stats()).late, 0.95) };
  }
  await sampleHeap();
  if (tests.e3) tests.e3.peak_js_heap_mb = peakHeap / 2 ** 20;
  if (tests.e4) tests.e4.peak_js_heap_mb = peakHeap / 2 ** 20;
  const ua = await page.evaluate(() => navigator.userAgent);
  const report = { overcut_device_report: 1, at: new Date().toISOString(), ua, app: 'tests/perf/e3.mjs', device: { platform: process.platform, browser: browser.version() }, tests };
  const line = JSON.stringify(report);
  if (opt('--out')) writeFileSync(opt('--out'), line + '\n');
  console.log(line);
} finally {
  clearInterval(heapTimer);
  await browser.close();
  server?.kill();
}
