#!/usr/bin/env node
// CI smoke sharding by measured time (ci.yml `smoke (n/5)`). Playwright's `--shard` cuts the alphabetical file list into equal test COUNTS,
// so the slow export specs all landed in shard 1 (5.5 min of tests while shard 5 had 2.3). This assigns whole spec files to shards by their
// measured duration (longest first, each to the least loaded shard) and prints the files of one shard for `npm run smoke -- <files>`.
// Every spec file runs in exactly one shard (a file missing from the timings gets the median); nothing is skipped (tests/unit/smoke-shard.test.ts).
//   node scripts/smoke-shard.mjs <shard> <total>        print the spec paths of shard <shard> (1-based), one per line
//   node scripts/smoke-shard.mjs --plan <total>         print every shard's files and estimated seconds
//   node scripts/smoke-shard.mjs --timings <log>...     rewrite tests/smoke/durations.json from Playwright `list` output (CI smoke job logs)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SMOKE_DIR = 'tests/smoke';
const TIMINGS = join(SMOKE_DIR, 'durations.json');
/** Playwright's default testMatch (`*.spec|test.(c|m)(j|t)s(x)`); helpers such as decode-harness.ts are not specs. */
export const isSpec = (name) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(name);

/** Pure: split spec file names into `total` shards by duration (seconds per file, both projects). Deterministic; every file in exactly one shard. */
export function planShards(files, durations, total) {
  if (!Number.isInteger(total) || total < 1) throw new Error(`shard total must be a positive integer, got ${total}`);
  const known = files.map((f) => durations[f]).filter((v) => typeof v === 'number' && v >= 0).sort((a, b) => a - b);
  const fallback = known.length ? known[Math.floor(known.length / 2)] : 1;
  const cost = (f) => (typeof durations[f] === 'number' && durations[f] >= 0 ? durations[f] : fallback);
  const shards = Array.from({ length: total }, () => ({ seconds: 0, files: [] }));
  const order = [...new Set(files)].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const f of order) {
    let best = shards[0];
    for (const s of shards) if (s.seconds < best.seconds) best = s;
    best.seconds += cost(f);
    best.files.push(f);
  }
  for (const s of shards) s.files.sort();
  return shards;
}

/** Pure: seconds per spec file (desktop + phone summed) from Playwright `list` reporter lines, e.g. `✓ 12 [phone] › tests/smoke/x.spec.ts:4:1 › title (3.2s)`. */
export function timingsFromLog(text) {
  const out = {};
  const re = /\[[\w-]+\] › tests\/smoke\/([\w.-]+):\d+:\d+ › .* \((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/gm;
  for (const m of text.matchAll(re)) {
    const v = Number(m[2]) * (m[3] === 'ms' ? 0.001 : m[3] === 'm' ? 60 : 1);
    out[m[1]] = (out[m[1]] ?? 0) + v;
  }
  return out;
}

const specFiles = () => readdirSync(SMOKE_DIR).filter(isSpec).sort();
const readTimings = () => JSON.parse(readFileSync(TIMINGS, 'utf8'));

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [a, b, ...rest] = process.argv.slice(2);
  if (a === '--timings') {
    const sum = {};
    for (const file of [b, ...rest].filter(Boolean)) for (const [k, v] of Object.entries(timingsFromLog(readFileSync(file, 'utf8')))) sum[k] = (sum[k] ?? 0) + v;
    const out = Object.fromEntries(specFiles().filter((f) => f in sum).map((f) => [f, Math.round(sum[f])]));
    writeFileSync(TIMINGS, JSON.stringify(out, null, 2) + '\n');
    console.log(`wrote ${TIMINGS}: ${Object.keys(out).length} spec files (pass the logs of ONE full run: all its shards)`);
  } else if (a === '--plan') {
    planShards(specFiles(), readTimings(), Number(b)).forEach((s, i) => console.log(`shard ${i + 1}: ~${Math.round(s.seconds)} s, ${s.files.length} files: ${s.files.join(' ')}`));
  } else {
    const shard = Number(a);
    const shards = planShards(specFiles(), readTimings(), Number(b));
    if (!Number.isInteger(shard) || shard < 1 || shard > shards.length) { console.error('usage: node scripts/smoke-shard.mjs <shard> <total>'); process.exit(2); }
    const files = shards[shard - 1].files;
    if (!files.length) { console.error(`shard ${shard}/${b} has no spec files (fewer files than shards?)`); process.exit(1); }
    console.log(files.map((f) => `${SMOKE_DIR}/${f}`).join('\n'));
  }
}
