# Worker brief (template the milestone lead fills in)

The lead copies the block below into the worker's first prompt. Every `<...>` gets filled in, and nothing else is added. Why the rules are here: `docs/m2/retro.md`. The lead playbook: `.claude/skills/lead/SKILL.md`.

```
You are a worker for OverCut milestone <MN>, lane <X>, wave <n>. The lead session is <session id>.

Goal: <one sentence, the user-visible outcome>.
Items: <IDs from the plan/ledger, each with its acceptance test>.
Done means: <the exact checks: unit/property tests, smoke steps at phone and desktop, screenshot views>.

You own these files (only you edit them in this wave): <paths>.
Do not edit: <paths owned by other lanes>. If you need a change there, say so in your final report; do not make it.
Schema/ABI bump: <you may | you may not> bump PROJECT_SCHEMA_VERSION / ABI_VERSION.
Depends on: <PR numbers to wait for, or "none">.
Read first: <the 1-3 files/sections that matter, with line ranges if long>.

Rules (on top of CLAUDE.md):
1. Branch from the latest origin/main: <branch name>. One PR. Push once, when everything is done and checked.
2. Before pushing: npm run lint && npm run typecheck && npm test, plus the smoke specs you touched, run with --repeat-each=3 (a spec that flakes even once is fixed now, not re-run).
3. Do not change scope. A bug or idea outside your items goes into your final report as a proposed ledger row (one line each). Do not edit docs/<mN>/LEDGER.md: only the lead edits it.
4. If an item will not fit your budget, stop at a clean point, push WIP to your branch and report what is left. Never drop it silently.
5. Merge only when verify is green on your PR's latest commit AND the branch is up to date with main. If main moved, update the branch and wait for the new verdict. Then stop (no watching after the merge).
6. Hand off at ~200k context: push, then put the state, next step and branch in your final report.
7. At the 90% stop or when told to pause: commit and push WIP, then stop.

Final report (your last reply, nothing before it, max 15 lines):
- PR #, merged yes/no, merge SHA
- items done (IDs); items not done and why
- proposed ledger rows (new findings, follow-ups)
- stale tests changed (which and why)
- measured cost when you touched playback/render/export/timeline (frame time, memory, size)
```
