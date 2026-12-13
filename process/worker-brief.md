# Worker brief (template the milestone lead fills in)

The lead copies the block below into the worker's first prompt. Every `<...>` gets filled in, and nothing else is added. Why the rules are here: `docs/m2/retro.md` and `process/lessons.md`. The lead playbook: `.claude/skills/lead/SKILL.md`.

**Before sending, the lead checks** (each line is a lesson that cost a wave before): every item has an acceptance test (L-06); every path in the brief exists, `ls` it, trailing slash for `/mnt/project-files/` (L-07); owned files do not overlap another lane's, shared registration files have one owner (L-04); the merge order is written; the lessons block is filled from `node scripts/lessons.mjs <tags>` (at most 6 lines).

```
You are a worker for OverCut milestone <MN>, lane <X>, wave <n>. The lead session is <session id>.

Goal: <one sentence, the user-visible outcome>.
Items: <IDs from the plan/ledger, each with its acceptance test>.
Done means: <the exact checks: unit/property tests, smoke steps at phone and desktop, screenshot views>.

You own these files (only you edit them in this wave): <paths>.
Do not edit: <paths owned by other lanes>. If you need a change there, say so in your final report; do not make it.
Schema/ABI bump: <you may | you may not> bump PROJECT_SCHEMA_VERSION / ABI_VERSION.
Shared registration files (i18n en.ts and i18n.test.ts, main.tsx, smoke fixtures, tests/smoke/tsconfig.json): <owner lane>. Others list what they need there in the final report.
Depends on: <PR numbers to wait for, or "none">. Merge order: <first | after #n>.
Read first: <the 1-3 files/sections that matter, with line ranges if long>.
Lessons (from process/lessons.md; they cost earlier lanes time):
<output of node scripts/lessons.mjs <tags>>

Rules (on top of CLAUDE.md):
1. Branch from the latest origin/<base>: <handed branch name>. Push only to that branch (git branch --show-current before the first push). One PR. Push once, when everything is done and checked.
2. Before pushing: npm run lint && npm run typecheck && npm test, plus npm run build:wasm -- --dev when crates/ changed, plus the smoke specs you touched, run with --repeat-each=3 (a spec that flakes even once is fixed now, not re-run).
3. Do not change scope. A bug or idea outside your items goes into your final report as a proposed ledger row (one line each). Do not edit docs/<mN>/LEDGER.md: only the lead edits it.
4. If an item will not fit your budget, stop at a clean point, push WIP to your branch and report what is left. Never drop it silently.
5. Waiting on CI: subscribe_pr_activity and a send_later check-in ~20 min out, then end the turn. On every wake run node scripts/pr-state.mjs <pr> and do its NEXT (it catches a conflicted PR, which never gets a verdict). Until merged, always keep one check-in scheduled. Your work ends only when merged, when you report a failure you cannot fix, or when you need the owner.
6. Merge only when pr-state says MERGE (verify green on the latest commit, base not moved by code). Then stop (no watching after the merge).
7. Hand off at ~200k context: push, then put the state, next step and branch in your final report.
8. At the 90% stop or when told to pause: commit and push WIP, then stop.

Final report (your last reply, nothing before it, max 18 lines):
- PR #, merged yes/no, merge SHA
- items done (IDs); items not done and why
- proposed ledger rows (new findings, follow-ups)
- stale tests changed (which and why)
- measured cost when you touched playback/render/export/timeline (frame time, memory, size)
- Lessons: 0-2 lines, each "<what cost time, roughly how long> -> <the fact or rule> [tags]"; none is a fine answer
- Lessons used: brief lesson IDs that helped, and any that were wrong or stale
- Follow-ups I can take now, while my context is warm (or "none")
```
