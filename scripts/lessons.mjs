#!/usr/bin/env node
// The lessons ledger (process/lessons.md) as data.
//   node scripts/lessons.mjs <tag>...   Rule lines of the active lessons with any of these tags, for a brief's "Lessons:" block
//   node scripts/lessons.mjs --review   what a process session must act on: seen twice or more but not encoded, over the cap
// Pure parts first (tests/unit/lessons.test.ts).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MAX_ACTIVE = 20;
const HEAD = /^### (L-\d{2,}) · ([^·]+) · Seen (\d+) \((.+)\)\s*$/;

// Pure: the "## Active" section -> [{ id, tags, seen, evidence, Rule, Why, Check }].
export function parseLessons(md) {
  const active = md.split(/^## /m).find((s) => s.startsWith('Active')) ?? '';
  const out = [];
  for (const block of active.split(/^(?=### )/m).slice(1)) {
    const [head, ...lines] = block.trim().split('\n');
    const m = head.match(HEAD);
    const l = m ? { id: m[1], tags: m[2].split(',').map((t) => t.trim()).filter(Boolean), seen: Number(m[3]), evidence: m[4] } : { id: null, head };
    for (const line of lines) { const f = line.match(/^(Rule|Why|Check): (.+)$/); if (f) l[f[1]] = f[2]; }
    out.push(l);
  }
  return out;
}

// Pure: problems (empty when the ledger is well formed).
export function validateLessons(lessons) {
  const p = [];
  if (lessons.length > MAX_ACTIVE) p.push(`${lessons.length} active lessons, over the cap of ${MAX_ACTIVE}: encode or retire one`);
  const ids = new Set();
  for (const l of lessons) {
    if (!l.id) { p.push(`bad heading "${l.head}" (want "### L-NN · tag, tag · Seen N (evidence)")`); continue; }
    if (ids.has(l.id)) p.push(`${l.id} used twice`);
    ids.add(l.id);
    if (!l.tags.length) p.push(`${l.id} has no tags`);
    for (const f of ['Rule', 'Why', 'Check']) if (!l[f]) p.push(`${l.id} is missing "${f}:"`);
    if (l.Rule && l.Rule.length > 320) p.push(`${l.id} Rule is over 320 characters: a brief line must stay short`);
  }
  return p;
}

// Pure: active lessons with any of the tags, most seen first.
export const selectLessons = (lessons, tags) => lessons.filter((l) => l.tags.some((t) => tags.includes(t))).sort((a, b) => b.seen - a.seen);

// Pure: the process session's to-do. A lesson seen twice or more whose Check is still an idea must become a check.
export function reviewLessons(lessons) {
  const todo = lessons.filter((l) => l.seen >= 2 && /^(idea|escalate)\b/i.test(l.Check ?? '')).map((l) => `ESCALATE ${l.id} (seen ${l.seen}): ${l.Check}`);
  if (lessons.length > MAX_ACTIVE - 3) todo.push(`CAP ${lessons.length}/${MAX_ACTIVE} active: retire lessons not seen or cited for two milestones`);
  return todo;
}

function main() {
  const file = fileURLToPath(new URL('../process/lessons.md', import.meta.url));
  const lessons = parseLessons(readFileSync(file, 'utf8'));
  const args = process.argv.slice(2);
  const problems = validateLessons(lessons);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  if (args.includes('--review')) { const t = reviewLessons(lessons); console.log(t.length ? t.join('\n') : 'lessons: nothing to escalate'); return; }
  const picked = args.length ? selectLessons(lessons, args) : lessons;
  for (const l of picked.slice(0, args.length ? 6 : undefined)) console.log(`${l.id}: ${l.Rule}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
