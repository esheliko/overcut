#!/usr/bin/env node
// Process metrics from GitHub, so a process change is judged by numbers (process/lessons.md "Is it working?", process/CHANGELOG.md).
//   node scripts/process-metrics.mjs --base m4 [--since 2026-12-05T17:00Z] [--json]
// Prints one row per PR, then one summary line the lead pastes into the milestone ledger at each wave end.
// A stall is time a PR waited on its session, not on CI: from a verdict (red or green) to the next push or the merge, and from a push
// that never got a CI run to the next push. Pure parts first (tests/unit/process-metrics.test.ts).
import { execFileSync } from 'node:child_process';

export const STALL_MIN = 30; // targets: process/lessons.md "Is it working?"
const minutes = (a, b) => (Date.parse(b) - Date.parse(a)) / 60000;

// Pure. commits = [{ sha, at }] in push order; runs = [{ sha, completedAt, conclusion }] (verify runs, completed); end = merged/closed/now (ISO).
// Returns [{ minutes, from, kind: 'after-red'|'after-green'|'no-run', sha }].
export function stalls(commits, runs, end) {
  const nextPush = (t) => commits.find((c) => Date.parse(c.at) > Date.parse(t))?.at ?? end;
  const out = [];
  for (const r of runs) {
    if (!['success', 'failure', 'timed_out'].includes(r.conclusion)) continue;
    const i = commits.findIndex((c) => c.sha === r.sha);
    if (commits.slice(i + 1).some((c) => Date.parse(c.at) <= Date.parse(r.completedAt))) continue; // superseded before its verdict
    out.push({ minutes: Math.max(0, Math.round(minutes(r.completedAt, nextPush(r.completedAt)))), from: r.completedAt, kind: r.conclusion === 'success' ? 'after-green' : 'after-red', sha: r.sha });
  }
  for (const c of commits) {
    if (runs.some((r) => r.sha === c.sha)) continue;
    out.push({ minutes: Math.max(0, Math.round(minutes(c.at, nextPush(c.at)))), from: c.at, kind: 'no-run', sha: c.sha });
  }
  return out.sort((a, b) => b.minutes - a.minutes);
}

// Pure. prs = [{ number, commits, runs (all verify runs incl. cancelled), merged, stalls, v2m }] -> summary.
export function summarize(prs) {
  const med = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const n = prs.length || 1;
  const red = prs.reduce((s, p) => s + p.runs.filter((r) => ['failure', 'timed_out'].includes(r.conclusion)).length, 0);
  const worst = prs.map((p) => ({ number: p.number, ...(p.stalls[0] ?? { minutes: 0 }) })).sort((a, b) => b.minutes - a.minutes)[0];
  return {
    prs: prs.length,
    pushesPerPr: +(prs.reduce((s, p) => s + p.commits, 0) / n).toFixed(1),
    verifyPerPr: +(prs.reduce((s, p) => s + p.runs.length, 0) / n).toFixed(1),
    red, redPerPr: +(red / n).toFixed(2),
    cancelled: prs.reduce((s, p) => s + p.runs.filter((r) => r.conclusion === 'cancelled').length, 0),
    stallsOver: prs.reduce((s, p) => s + p.stalls.filter((x) => x.minutes > STALL_MIN).length, 0),
    maxStall: worst && worst.minutes ? { pr: worst.number, minutes: worst.minutes, kind: worst.kind } : null,
    medVerdictToMerge: med(prs.map((p) => p.v2m)),
  };
}

export const summaryLine = (base, since, s) =>
  `metrics ${base}${since ? ` since ${since}` : ''}: ${s.prs} PRs, ${s.pushesPerPr} pushes/PR, ${s.verifyPerPr} verify runs/PR, ` +
  `${s.red} red (${s.redPerPr}/PR), ${s.cancelled} cancelled, ${s.stallsOver} stalls >${STALL_MIN} min` +
  `${s.maxStall ? ` (worst #${s.maxStall.pr} ${s.maxStall.minutes} min ${s.maxStall.kind})` : ''}, median verdict-to-merge ${s.medVerdictToMerge ?? '-'} min`;

const REPO = 'esheliko/overcut';
const gh = (p) => JSON.parse(execFileSync('gh', ['api', p], { encoding: 'utf8', maxBuffer: 64e6 }));

function load(base, since) {
  const pulls = [];
  for (let page = 1; page <= 5; page++) {
    const got = gh(`repos/${REPO}/pulls?base=${encodeURIComponent(base)}&state=all&per_page=100&page=${page}&sort=created&direction=desc`);
    pulls.push(...got);
    if (got.length < 100 || (since && got.at(-1).created_at < since)) break;
  }
  const now = new Date().toISOString();
  return pulls
    .filter((p) => !since || (p.merged_at ?? p.closed_at ?? now) >= since)
    .filter((p) => p.merged_at || p.state === 'open')
    .map((p) => {
      const commits = gh(`repos/${REPO}/pulls/${p.number}/commits?per_page=100`).map((c) => ({ sha: c.sha, at: c.commit.committer.date }));
      const runs = commits.flatMap((c) => gh(`repos/${REPO}/commits/${c.sha}/check-runs?check_name=verify&per_page=100`).check_runs
        .filter((r) => r.status === 'completed').map((r) => ({ sha: c.sha, completedAt: r.completed_at, conclusion: r.conclusion })));
      const green = runs.filter((r) => r.conclusion === 'success').map((r) => r.completedAt).sort().at(-1);
      return {
        number: p.number, commits: commits.length, runs, merged: !!p.merged_at,
        stalls: stalls(commits, runs, p.merged_at ?? p.closed_at ?? now),
        v2m: p.merged_at && green ? Math.round(minutes(green, p.merged_at)) : null,
      };
    });
}

function main() {
  const argv = process.argv.slice(2);
  const arg = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
  const base = arg('--base') ?? 'main', since = arg('--since');
  const prs = load(base, since);
  const s = summarize(prs);
  if (argv.includes('--json')) { console.log(JSON.stringify({ base, since, summary: s, prs })); return; }
  for (const p of prs.sort((a, b) => a.number - b.number)) {
    const red = p.runs.filter((r) => r.conclusion === 'failure').length;
    const st = p.stalls[0];
    console.log(`#${p.number} ${p.merged ? 'merged' : 'open  '} pushes=${p.commits} verify=${p.runs.length} red=${red} stall=${st ? `${st.minutes}m ${st.kind}` : '-'} v2m=${p.v2m ?? '-'}`);
  }
  console.log(summaryLine(base, since, s));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
