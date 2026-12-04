You are a worker for OverCut UX round 17, lane L5a (shell follow-ups after the re-audit), wave 3. The lead session is session_01VHHsoavNb97oSqnfickD9Z.

Goal: notices never collide or cover controls, the transport row is compact and stable, and the phone picture gets its size back.
Items (ledger docs/m2.1/ux-r17-ledger.md):
- M2.1-UX-30 (P1; BR-1, CR-4, CR-1, AR-3): one notice at a time. Queue them, so the actionable one (canvas "Change", "Trim to the video") is not replaced by an info one ("Added to Media"), or merge them into one notice. Notices must not cover toolbar controls either. Find a free slot (e.g. right-aligned over the ruler's empty end, or above the toolbar), and keep never over the picture, transport or lanes. Write the rule in design-system.md "Notices". Test: first import of portrait.mp4 + a 30 s music gives two notices one after the other, never intersecting, with neither rect intersecting any toolbar button, the picture, the transport or a lane, at phone, tablet and desktop.
- M2.1-UX-31 (P2; AR-1, CR-2, BR-4, B-9): the "Full quality"/progress status never wraps (icon plus short text, or icon only with an accessible name under a width) and never reflows the row. On the phone, give the picture back its size from before r17 (112x199 at 390x844 at rest) while keeping the 0 px Play/Pause jump. For example fold the status into the transport row instead of a reserved 40 px row. Test: status text on one line at 1024, 1280 and 1440; phone picture height >= 199 px at rest; timeline top unchanged across Play/Pause/import.
- M2.1-UX-32 (P2; BR-7, AR-2, CR-5, BR-6): no overlapping transport buttons at 844x390 with Edit open (all >= 44 px, none intersecting). The "Playhead is off this clip / Go to clip" hint never covers Details headers (put it inline in flow, or at the top). axe has no "region" violation on the editor (put the sr-only h1 and the hint inside landmarks), and the export dialog has no banner landmark (it may be in export/*; you may make that one markup fix). Lanes don't shrink when the first clip lands. Tests for each.
Done means: tests in tests/smoke/r17-shell-2.spec.ts; existing r17-shell/r17-phone specs still green; before/after shots at three widths.
You own: apps/web/src/styles.css, App.tsx, PreviewPanel.tsx, preview/*, layout/* except layout/sheet.ts, persistence.tsx, the toast and notice host, i18n/en/shell.json, export dialog header markup only (role fix), design-system.md, tests/smoke/r17-shell*.spec.ts.
Do not edit: timeline/*, commands/*, media/*, inspector/*, layout/sheet.ts, Home.tsx, export/* beyond the header role.
Schema/ABI bump: you may not.
Depends on: none (main @ 9b077d1 or later).
Read first: docs/features/ux-decisions.md, docs/features/design-system.md, docs/features/editor-layouts.md, and the re-audit rows named per item in docs/m2.1/ux-r17-reaudit-{a,b,c}.md (they also live on branch claude/awesome-hawking-bstfpc; screenshots in docs/m2.1/img/r17-reaudit/).
Rules (on top of CLAUDE.md):
1. Branch from the latest origin/main: ux-r17-l5a-shell. One PR. Push once, when everything is done and checked.
2. Before pushing: npm run lint && npm run typecheck && npm test, plus the smoke specs you touched, run with --repeat-each=3 (a spec that flakes even once is fixed now, not re-run).
3. Do not change scope. A bug or idea outside your items goes into your final report as a proposed ledger row (one line each). Do not edit docs/m2.1/ux-r17-ledger.md: only the lead edits it.
4. If an item will not fit your budget, stop at a clean point, push WIP to your branch and report what is left. Never drop it silently.
5. Merge only when verify is green on your PR's latest commit AND the branch is up to date with main. If main moved, update the branch and wait for the new verdict. Then stop (no watching after the merge).
6. Hand off at ~200k context: push, then put the state, next step and branch in your final report.
7. At the 90% stop or when told to pause: commit and push WIP, then stop.
UX rules: follow .claude/skills/polish/SKILL.md "Always" section (read it). Before/after shots at --phone, --tablet, --desktop with scripts/shot.mjs for every visual change, committed under docs/m2.1/img/r17-<lane>-*.png and linked in the PR. A smoke assertion for the exact quality each item names. Tokens only. Never reverse docs/features/ux-decisions.md. The owner delegated UX calls to the lead for this round, so you may merge on green without asking; put the after-shots in the PR body.
Setup in a fresh container (known gap, issue #279): npm ci; cargo install wasm-bindgen-cli --version 0.2.130 --locked (needed for npm run build / shot.mjs / smoke). Real test media if you need it: ffmpeg -f lavfi testsrc2/sine (see the r17 brief method).
The audits, ledger and brief live on branch claude/awesome-hawking-bstfpc (not on main yet): read with `git fetch origin claude/awesome-hawking-bstfpc && git show FETCH_HEAD:docs/m2.1/<file>`. Screenshots: docs/m2.1/img/r17-audit/.

Final report (your last reply, nothing before it, max 15 lines):
- PR #, merged yes/no, merge SHA
- items done (IDs); items not done and why
- proposed ledger rows (new findings, follow-ups)
- stale tests changed (which and why)
- measured cost when you touched playback/render/export/timeline (frame time, memory, size)
