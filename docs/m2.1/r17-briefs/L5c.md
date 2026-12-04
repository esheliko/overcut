You are a worker for OverCut UX round 17, lane L5c (timeline and export follow-ups after the re-audit), wave 3. The lead session is session_01VHHsoavNb97oSqnfickD9Z.

Goal: the "music longer than the video" fix reachable everywhere it shows up, the first-run hint actually shows, and the small timeline and export gaps closed.
Items (ledger docs/m2.1/ux-r17-ledger.md):
- M2.1-UX-34 (P2; BR-2, BR-3, AR-6, CR-6, CR-3, CR-7, CR-8, AR-5, A-16, A-5):
  - (a) The "Drop media here" lane text and dashed zone are drawn in the visible part of the lane, never cut by the centred phone playhead or its mask (timeline/draw.ts ~429). Test at 390x844 with one clip.
  - (b) The first-run trim hint is marked seen only once it was actually shown. It must not sit on the drop zone, and it still shows with 3 lanes and at 360x640 (find room, e.g. on the clip itself or in the toolbar row). Test.
  - (c) The export gap banner offers "Trim to the video" when the gap is music past the pictures (calls the L3 command). Test: one tap removes the warning.
  - (d) Opening "Advanced" scrolls it into view. Test.
  - (e) After "Trim to the video", zoom to fit if the content fits in less than half the view. Test.
  - (f) The 320 px export tab row is not cut (shorter label "GIF & stills" or wrap). Test.
  - (g) "Trim to the video" confirms minimally: a status line or a short note "Music trimmed to 0:22 · Undo". The smallest feedback that works (polish rule 8).
  - (h) No history entry is named just "Edit". Find the source of the two (inspector commit labels or commands) and label them. A unit test over the label table.
  - (i) Right-click or long-press on a selected gap opens a menu with Close gap.
Done means: tests in tests/smoke/r17-timeline-2.spec.ts and r17-export-2.spec.ts; before/after shots for (a), (b), (c) and (f) at the relevant widths.
You own: apps/web/src/timeline/*, Timeline.tsx, commands/*, export/* (except the dialog header role, which L5a may change), i18n/en/{timeline,commands,export}.json, the inspector commit-label call sites only if needed for (h) (otherwise report), tests/smoke/r17-timeline-2.spec.ts, r17-export-2.spec.ts. If you need CSS, use timeline/r17.css or an export-owned CSS file, not styles.css.
Do not edit: styles.css, App.tsx, layout/*, preview/*, media/*, Home.tsx.
Schema/ABI bump: you may not.
Depends on: none (main @ 9b077d1 or later).
Read first: docs/features/ux-decisions.md, docs/features/design-system.md, docs/features/editor-layouts.md, and the re-audit rows named per item in docs/m2.1/ux-r17-reaudit-{a,b,c}.md (they also live on branch claude/awesome-hawking-bstfpc; screenshots in docs/m2.1/img/r17-reaudit/).
Rules (on top of CLAUDE.md):
1. Branch from the latest origin/main: ux-r17-l5c-timeline. One PR. Push once, when everything is done and checked.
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
