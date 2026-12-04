You are a worker for OverCut UX round 17, lane L5b (panel follow-ups after the re-audit), wave 3. The lead session is session_01VHHsoavNb97oSqnfickD9Z.

Goal: the phone Media and Edit sheets show their content, bin cards read cleanly, every control reacts, and an off-canvas clip is visible as such.
Items (ledger docs/m2.1/ux-r17-ledger.md):
- M2.1-UX-33 (P2; BR-5, BR-8, BR-9, AR-4, C-12, A-13, A-20, B-13):
  - (a) Phone Media sheet: at least one full tile row visible without scrolling (collapse search into an icon, or put Import in the sheet header). Test at 390x844 and 360x640.
  - (b) Switching Edit sheet tabs resets the scroll to the top. Test.
  - (c) At 320x568 with the Edit sheet open, the picture is not fully covered by handles (smaller handles' visual, with the hit zone kept at 44 px, or a lower sheet peek). Test.
  - (d) Bin card labels and the switch label use an ellipsis and a title, never a hard cut. Test.
  - (e) Hover and press looks on the bin card tag/more/add buttons, the lighter-copy switch, "Clear lighter copies", and the Keyframe graph and Speed headers. Extend button-chrome.spec.ts.
  - (f) Position X/Y fields are tinted with a short note "Off the picture" when the clip is fully outside the canvas. Test.
  - (g) Home shows one "New project" button. Test.
Done means: tests in tests/smoke/r17-panels.spec.ts plus the button-chrome extension; before/after shots at phone, tablet and desktop.
You own: apps/web/src/layout/sheet.ts, layout/ToolStrip.tsx, inspector/*, media/*, Home.tsx, home-library.css, interaction-states.css, i18n/en/{media,inspector}.json, tests/smoke/r17-panels.spec.ts, tests/smoke/button-chrome.spec.ts. If you need CSS, put it in a module CSS file you own, not styles.css (lane L5a owns styles.css this wave).
Do not edit: styles.css, App.tsx, PreviewPanel.tsx, preview/*, other layout/*, timeline/*, commands/*, export/*.
Schema/ABI bump: you may not.
Depends on: none (main @ 9b077d1 or later).
Read first: docs/features/ux-decisions.md, docs/features/design-system.md, docs/features/editor-layouts.md, and the re-audit rows named per item in docs/m2.1/ux-r17-reaudit-{a,b,c}.md (they also live on branch claude/awesome-hawking-bstfpc; screenshots in docs/m2.1/img/r17-reaudit/).
Rules (on top of CLAUDE.md):
1. Branch from the latest origin/main: ux-r17-l5b-panels. One PR. Push once, when everything is done and checked.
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
