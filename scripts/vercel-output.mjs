#!/usr/bin/env node
// Packs apps/web/dist into a Vercel "Build Output API" folder (.vercel/output) so CI can `vercel deploy --prebuilt`.
// Vercel's own build image has no Rust toolchain, so the engine is built in CI and only the finished static site (plus the tiny report function) is uploaded.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

rmSync('.vercel/output', { recursive: true, force: true });
mkdirSync('.vercel/output', { recursive: true });
cpSync('apps/web/dist', '.vercel/output/static', { recursive: true });
// The one function (ADR 0019): "Send report" posts to /api/report. Plain Node, no dependencies, so it is copied as is.
const fn = '.vercel/output/functions/api/report.func';
mkdirSync(fn, { recursive: true });
cpSync('apps/web/server/report.mjs', `${fn}/index.mjs`);
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 10 }, null, 2));
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
writeFileSync('.vercel/output/config.json', JSON.stringify({
  version: 3,
  routes: [
    { src: '/sw.js', headers: { 'Cache-Control': 'no-cache', ...isolation }, continue: true },
    // The phone app's update check (docs/features/updates.md) must see a new build at once.
    { src: '/app-update/(.*)', headers: { 'Cache-Control': 'no-cache', ...isolation }, continue: true },
    { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable', ...isolation }, continue: true },
    { src: '/(.*)', headers: isolation, continue: true },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ],
}, null, 2));
console.log('wrote .vercel/output');
