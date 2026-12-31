#!/usr/bin/env node
// Writes apps/web/dist/app-update/files.json after `vite build` (docs/features/updates.md): the build number, the Android part this build
// needs, the APK address and a SHA-256 and size for every file the app serves (source maps left out). The phone compares it with the copy it runs, downloads only the files
// whose hash changed and checks each one. CI's deploy-web signs this file with the family key (files.json.sig); an unsigned file is ignored.
// Build number = the commit's time in seconds (main is linear, so it only grows; the APK and the web deploy of one commit share it).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = process.argv[2] ?? join(root, 'apps/web/dist');
const cfg = JSON.parse(readFileSync(join(root, 'config/app-update.json'), 'utf8'));

function commitTime() {
  if (process.env.OVERCUT_BUILD) return Number(process.env.OVERCUT_BUILD);
  try { return Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: root, encoding: 'utf8' }).trim()) || 0; } catch { return 0; }
}

/** Every file under dir, as `/`-separated paths relative to dist, sorted. The app-update folder itself is left out. */
export function listFiles(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, base));
    else out.push(relative(base, p).split(sep).join('/'));
  }
  // Source maps are for debugging only: the phone does not download them (a missing file is a miss, never another version's file).
  return out.filter((f) => !f.startsWith('app-update/') && !f.endsWith('.map')).sort();
}

export function manifest(dir, build, c = cfg) {
  const files = {}, bytes = {};
  for (const f of listFiles(dir)) { const b = readFileSync(join(dir, f)); files[f] = createHash('sha256').update(b).digest('hex'); bytes[f] = b.length; }
  if (!files['index.html']) throw new Error(`no index.html in ${dir}`);
  // `bytes` lets the phone hold back a big download (the first update, an engine change) until it is on Wi-Fi.
  return { format: 1, build, shell: c.shell, apk: c.apk, files, bytes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const m = manifest(dist, commitTime());
  mkdirSync(join(dist, 'app-update'), { recursive: true });
  writeFileSync(join(dist, 'app-update/files.json'), JSON.stringify(m));
  console.log(`app-update: build ${m.build}, ${Object.keys(m.files).length} files`);
}
