#!/usr/bin/env node
// What is this PR waiting for, and what should its session do next? One deterministic answer instead of judgment (process/lessons.md L-01).
//   node scripts/pr-state.mjs <pr>                 one PR: one line, then `NEXT: <CODE> <what to do>`
//   node scripts/pr-state.mjs --base m4            every open PR into m4 (the lead's sweep)
//   node scripts/pr-state.mjs --base m4 --notify   CI (pr-conflicts.yml): comment once on each PR that now conflicts, so its session wakes
// Pure parts first (tests/unit/pr-state.test.ts); only `load*`/`notify` talk to GitHub.
import { execFileSync } from 'node:child_process';
import { classify } from './ci-changes.mjs';

const REPO = 'esheliko/overcut';
export const NO_RUN_AFTER_MIN = 15; // a push normally gets a verify run within a minute or two
export const LONG_RUN_MIN = 45; // verify takes ~10 min since the CI split (#327)
export const MARKER = 'pr-state:conflict';

// Pure: a commit's check runs -> { verdict: 'none'|'pending'|'red'|'ok', at, url }. `verify` only appears once the jobs it needs finish,
// so CI jobs still running without a `verify` run count as pending. A cancelled verify counts as none (superseded run).
export function verifyVerdict(checkRuns) {
  const runs = checkRuns.filter((r) => r.name === 'verify').sort((a, b) => Date.parse(b.started_at ?? 0) - Date.parse(a.started_at ?? 0));
  const r = runs[0];
  if (!r) {
    const running = checkRuns.filter((c) => c.status !== 'completed').map((c) => c.started_at).filter(Boolean).sort();
    return running.length ? { verdict: 'pending', at: running[0] } : { verdict: 'none' };
  }
  // cancelled or skipped (ci.yml skips verify on a cancelled run): no verdict for this commit
  if (r.status === 'completed' && ['cancelled', 'skipped'].includes(r.conclusion)) return { verdict: 'none' };
  if (r.status !== 'completed') return { verdict: 'pending', at: r.started_at, url: r.details_url };
  return { verdict: ['success', 'neutral'].includes(r.conclusion) ? 'ok' : 'red', at: r.completed_at, url: r.details_url };
}

const mins = (from, now) => Math.round((now - Date.parse(from)) / 60000);

// Pure. s = { number, base, state: 'open'|'closed', merged, mergeableState, pushedAt, verify: {verdict, at, url}, behindBy, baseFiles: [paths base gained since the branch point] }
// Returns { code, text }. Codes: DONE, CLOSED, CONFLICT, WAIT, NO_RUN, SLOW, FIX, UPDATE, MERGE.
export function nextAction(s, now = Date.now()) {
  if (s.merged) return { code: 'DONE', text: 'merged. Stop (no watching after the merge).' };
  if (s.state === 'closed') return { code: 'CLOSED', text: 'closed without merging.' };
  if (s.mergeableState === 'dirty')
    return { code: 'CONFLICT', text: `conflicts with ${s.base}: CI does not run on a conflicted PR, so no verdict will ever come. git fetch origin ${s.base} && git merge origin/${s.base}, resolve, run the local checks, push once, then wait again.` };
  const v = s.verify ?? { verdict: 'none' };
  if (v.verdict === 'none') {
    const age = mins(s.pushedAt, now);
    if (age < NO_RUN_AFTER_MIN) return { code: 'WAIT', text: `no verify run yet, ${age} min after the push. Check again in ${NO_RUN_AFTER_MIN} min.` };
    return { code: 'NO_RUN', text: `no verify run ${age} min after the push (mergeable: ${s.mergeableState ?? 'unknown'}). Start one: gh api -X POST repos/${REPO}/actions/workflows/ci.yml/dispatches -f ref=<head branch>, then check again in ${NO_RUN_AFTER_MIN} min.` };
  }
  if (v.verdict === 'pending') {
    const age = mins(v.at, now);
    if (age < LONG_RUN_MIN) return { code: 'WAIT', text: `CI running for ${age} min. Check again in 15 min (or when its verdict wakes you).` };
    return { code: 'SLOW', text: `CI running for ${age} min, longer than it should: open the PR's checks.` };
  }
  if (v.verdict === 'red') return { code: 'FIX', text: `verify is red: open ${v.url}, fix the cause on this branch (never skip a test), run the local checks, push once.` };
  if (s.behindBy > 0 && !classify(s.baseFiles ?? []).docs)
    return { code: 'UPDATE', text: `green, but ${s.base} gained ${s.behindBy} commit(s) with code since this was tested: update the branch (update_pull_request_branch), wait for the new verdict.` };
  return { code: 'MERGE', text: s.behindBy > 0 ? `green; ${s.base} moved only by docs since, which needs no re-run: merge now (squash).` : 'green and up to date: merge now (squash).' };
}

// Pure: the one line per PR.
export const stateLine = (s, a) => `#${s.number} -> ${s.base} head ${String(s.head).slice(0, 7)} verify=${s.verify?.verdict ?? 'none'} mergeable=${s.mergeableState ?? '?'} behind=${s.behindBy ?? '?'}  NEXT: ${a.code} ${a.text}`;

const gh = (path, ...extra) => JSON.parse(execFileSync('gh', ['api', path, ...extra], { encoding: 'utf8', maxBuffer: 64e6 }) || 'null');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GitHub computes mergeability lazily after a base moves: ask again a few times while it says null/unknown.
async function loadPull(n) {
  let p;
  for (let i = 0; i < 6; i++) {
    p = gh(`repos/${REPO}/pulls/${n}`);
    if (p.state !== 'open' || (p.mergeable !== null && p.mergeable_state !== 'unknown')) break;
    await sleep(5000);
  }
  return p;
}

export async function loadState(n) {
  const p = await loadPull(n);
  const head = p.head.sha;
  const commit = gh(`repos/${REPO}/commits/${head}`);
  const verify = verifyVerdict(gh(`repos/${REPO}/commits/${head}/check-runs?per_page=100`).check_runs);
  let behindBy = 0, baseFiles = [];
  try {
    const c = gh(`repos/${REPO}/compare/${head}...${p.base.ref}`); // what the base has that the head lacks
    behindBy = c.ahead_by;
    baseFiles = (c.files ?? []).map((f) => f.filename);
  } catch { behindBy = 1; baseFiles = []; /* unknown: treat as a code change, i.e. update */ }
  return {
    number: p.number, base: p.base.ref, branch: p.head.ref, head, state: p.state, merged: !!p.merged_at,
    mergeableState: p.mergeable_state, pushedAt: commit.commit.committer.date, verify, behindBy, baseFiles,
  };
}

async function notify(base) {
  for (const p of gh(`repos/${REPO}/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`)) {
    const s = await loadState(p.number);
    if (s.mergeableState !== 'dirty') continue;
    const mark = `<!-- ${MARKER}:${s.head} -->`;
    const comments = gh(`repos/${REPO}/issues/${s.number}/comments?per_page=100`);
    if (comments.some((c) => c.body?.includes(mark))) continue;
    const body = `⚙️ AUTO: this PR now conflicts with \`${base}\`, so CI will not run on it and no verdict will come.\nNext: \`node scripts/pr-state.mjs ${s.number}\` (merge \`origin/${base}\`, resolve, run the local checks, push once).\n${mark}`;
    gh(`repos/${REPO}/issues/${s.number}/comments`, '-X', 'POST', '-f', `body=${body}`);
    console.log(`#${s.number}: conflict notice posted`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const bi = argv.indexOf('--base');
  if (bi >= 0) {
    const base = argv[bi + 1];
    if (argv.includes('--notify')) return notify(base);
    const prs = gh(`repos/${REPO}/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`);
    if (!prs.length) console.log(`no open PRs into ${base}`);
    for (const p of prs) { const s = await loadState(p.number); console.log(stateLine(s, nextAction(s))); }
    return;
  }
  const n = Number(argv[0]);
  if (!n) { console.error('usage: node scripts/pr-state.mjs <pr> | --base <branch> [--notify]'); process.exit(2); }
  const s = await loadState(n);
  console.log(stateLine(s, nextAction(s)));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(`pr-state: ${e.message}`); process.exit(1); });
