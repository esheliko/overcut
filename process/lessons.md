# Lessons ledger

What the project learned the hard way, written so the next session acts on it. Format is checked by `tests/unit/lessons.test.ts`; `node scripts/lessons.mjs <tag>...` prints the rules for a brief, `--review` lists what is due for escalation or retirement.

## The loop
1. **Capture.** Every worker's final report has `Lessons:` (0-2 lines: what cost time, the fact, tags) and `Lessons used:` (brief lessons that helped or were wrong). The lead and coordinator add incidents they see: stalls, owner nudges, red `main`.
2. **File.** At each wave end the lead folds them in here, inside the wave's ledger PR (no separate mid-wave PR). A new fact gets the next ID. A repeat of a listed lesson gets `Seen` +1 and the PR.
3. **Apply.** Every brief carries the `Rule:` lines whose tags match the lane (`node scripts/lessons.mjs <tags>`, at most 6).
4. **Escalate.** A lesson seen again after it was briefed failed as text. The next process session turns it into a check (script, test, hook, template field, CI) and moves it to Encoded. Never repeat failed text louder.
5. **Retire.** Encoded lessons shrink to one line. An active lesson neither seen nor cited in `Lessons used` for two milestones is deleted. At most 20 active: to add the 21st, encode or retire one.

## Is it working?
Each process session reviews these with `node scripts/process-metrics.mjs --base <branch> --since <date>`, and the lead pastes the summary line into the ledger at each wave end. If two waves in a row miss the same target, change the mechanism, not just the lesson.

| Signal | Target | Baseline: M4 waves 1-2 (2026-12-05) |
|---|---|---|
| Stalls over 30 min (a PR waiting on its session, not on CI) | 0 | 1 (#389, 284 min) |
| Red `verify` runs per PR | ≤ 0.2 | 0.4 |
| `verify` runs per PR | ≤ 1.5 | 1.8 |
| Pushes per PR | ≤ 1.5 | 2.3 |
| Owner nudges needed to unstick work | 0 | 1 |
| Repeats (a lesson seen again after it was briefed) | 0 | before the ledger: L-03 3x, L-10 4x |
| Mechanism health: final reports with a `Lessons:` line; lessons encoded per milestone | all; ≥ 1 | new |

## Active

### L-01 · ci, waiting, merge-train · Seen 2 (#389, M5 #456 waited 135 min with no CI run)
Rule: After every push, have a check-in scheduled and run `node scripts/pr-state.mjs <pr>` on every wake; do what its NEXT line says. A PR that conflicts with its base gets no CI run, so a verdict wake never comes.
Why: 2026-12-05 #389 conflicted after #390 merged; lane E waited 4h44m for a verdict, the lead waited on E, M4 stopped until the owner asked.
Check: `scripts/pr-state.mjs`, rule `branch-pr` step 4, and `.github/workflows/pr-conflicts.yml` (comments on PRs that start to conflict, which wakes their sessions).

### L-02 · push, rust, wasm, ci · Seen 1 (#389)
Rule: Before the first push run `npm run lint` (rustfmt and clippy included) and, when `crates/` changed, `npm run build:wasm -- --dev`: it compiles the `render` feature, which `cargo test` does not.
Why: #389 had 3 red runs in 21 min (E0560 on `render::Entry`, then rustfmt), all catchable locally.
Check: idea: `npm run prepush` that picks the steps with `scripts/ci-changes.mjs`.

### L-03 · goldens, fx, render · Seen 3 (#380, lane D, lane F)
Rule: Browser (SwiftShader) and native (llvmpipe) goldens differ by up to 7/255 in dark or saturated channels while the tolerance is 2/255: keep effect amounts in golden scenes gentle and run the browser goldens locally before pushing.
Why: three M4 lanes rediscovered this one after another (C fixed #380 in a second push, D tuned grain, F spent ~10 min on W2-6).
Check: escalate: the golden harness should print the channel and frame on a mismatch.

### L-04 · tests, i18n, shared-files · Seen 3 (lanes B, C, M5 lane B #439)
Rule: New strings go in `en.ts` and `i18n.test.ts`: shared registration files, so the brief names one owner per wave. `tests/tsconfig.json` needs no edit for a new `apps/web/src` module any more; a smoke spec importing app code adds it to `tests/smoke/tsconfig.json`.
Why: lane B edited 4 shared files despite "new files only"; lane C fixed the tsconfig list again later; the last 8 PRs touching `tests/tsconfig.json` all only added includes.
Check: `process/worker-brief.md` field "Shared registration files"; tsconfig part encoded 2026-12-12 (unit tests include `apps/web/src` by glob, smoke split out because worker files load the WebWorker lib).

### L-05 · git, branches · Seen 2 (claude/cut-transitions, claude/colour-panel)
Rule: Push only to the branch you were handed; check `git branch --show-current` before the first push.
Why: sessions cannot delete a self-named remote branch, so each one became an owner chore.
Check: `process/worker-brief.md` rule 1 (this ledger's PR); if it repeats: a session-start hook line when the branch is not the handed one.

### L-06 · briefs, scope · Seen 1 (M4 wave 1)
Rule: Fill `process/worker-brief.md` for every lane: each item with its acceptance test, owned files, merge order and lessons. No short custom formats.
Why: wave 1 briefs had IDs but no acceptance tests; the plain cut transition (TL-18) was missed and fixed through 3 follow-up PRs and ~6 relays.
Check: `process/worker-brief.md` fields.

### L-07 · briefs, files · Seen 1 (wave3-briefs.md)
Rule: Before naming a file in a brief or message, `ls` it (trailing slash for `/mnt/project-files/`).
Why: 2026-12-05 the lead sent lanes to `wave3-briefs.md` before it existed.
Check: `process/worker-brief.md` lead checklist.

### L-08 · lead, waves · Seen 1 (M4 wave 3)
Rule: Start a lane as soon as its dependencies have merged; never hold an independent lane for a slow one.
Why: lanes G and H were independent of E but started 4h20m late, after the owner's nudge.
Check: `.claude/skills/lead/SKILL.md` section 2.

### L-09 · merge-train, docs · Seen 1 (#379, #384, #388)
Rule: Batch ledger and docs updates into one PR at the wave end. A base that moved only by docs needs no new verdict (`pr-state` says MERGE).
Why: every base move made each open lane PR update and re-run CI (#382 ran 3 times).
Check: `scripts/pr-state.mjs` docs-only rule.

### L-10 · container, setup, smoke · Seen 5 (#279, M4 lead, lanes A, E, M5 lane F)
Rule: In a fresh container: `cargo install wasm-bindgen-cli --version 0.2.130 --locked` (check the pin in `crates/wasm/Cargo.toml`) and use Chromium at `/opt/pw-browsers/chromium` (set `PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium` on each smoke or shot command).
Why: every fresh worker spends 5-10 min on this; issue #279 open since 2026-11-30.
Check: escalate: #279 (environment setup script).

### L-11 · lanes, follow-ups · Seen 2 (lanes A, B)
Rule: Before resolving, a lane lists the follow-ups it could take while its context is warm; the lead answers in the same wake.
Why: a follow-up reached lane A after it resolved and the coordinator nearly re-planned it.
Check: `process/worker-brief.md` final report.

### L-12 · process, mechanisms · Seen 1 (scripts/stale-red-prs.mjs)
Rule: Every mechanism names who runs it and when, and a test or check that breaks when that link breaks. Before adding a rule, check it against the tools sessions really have.
Why: a stuck-PR finder (2026-11-20) lost its runner and nobody noticed until the stall it was built for happened; a 2026-12-05 memory note asked lanes for `gh pr checks --watch`, which this environment refuses.
Check: this ledger's tests; process session review.

### L-13 · lead, branches, merge-train · Seen 1 (M5 lane B #439, #448)
Rule: A milestone branch cut from another branch merges its parent again as soon as the parent gets a process, test-config or CI fix, before the next lane merges.
Why: m5 was cut from m4 at 15:30 IST; #438 (tsconfig by glob, the L-04 fix) landed on m4 an hour later, so lane B on m5 still hit the one-line include list: 4 conflicts and 4 CI restarts (#439, 8 pushes).
Check: the lead's check-in runs `git log origin/<milestone>..origin/<parent>` and syncs when it is not empty.

### L-14 · tests, behaviour, merge-train · Seen 7 (M5 lane I #451, lane H #452, #461, lanes L #465, N #470, Q #468, Z #492)
Rule: A PR that replaces a behaviour or moves a control greps `tests/` for the old test ids and strings and fixes those specs in the same PR; a strip, shell or hit-area change runs the whole phone AND desktop smoke projects locally before the first push. A parent sync first runs the parent's new specs.
Why: BL-4 replaced the "Sound runs past" offer; lane I then fixed a dozen stale specs over several pushes, and the m4 sync (#461) brought in a new m4 spec that still expected the offer (plus a layout change that pushed a lane G check 4 px over the fold): one red run each.
Check: the lead's sync step; escalated after 3 repeats in wave 3b (briefed, still red runs): process-request #475 for `scripts/stale-testids.mjs` (lists spec test ids no source renders) in the pre-push checks.

### L-15 · tests, smoke, timing · Seen 3 (M5 #456, #460, #474)
Rule: A spec of short-lived UI (a notice that lasts a few seconds, a hint shown once) polls for its first sighting and records it, instead of fixed waits before a check; `getByRole` cannot see an element under `display: none`, so check hidden UI with a test id and `toBeHidden`.
Why: r17-timeline-2 (b) waited 3 s on a Close button and missed the 3 s trim hint (#456); the notices-lanes spec failed on a notice not placed yet (#460); button-chrome swept a 4 s toast's button after it left and waited out the test timeout (#474).
Check: review of new smoke specs; lane briefs.

### L-16 · lead, brief, lanes · Seen 3 (M5 lanes T #477, U #478, V #481)
Rule: A brief gives a time box and a backlog longer than it, and says the finish line is the time box: when one item merges, take the next; report done only when the backlog is empty or the box ends.
Why: lanes T and U had a day each and reported done after about 40 minutes with items left; V stopped after one PR until told the box was the finish line, then merged four more.
Check: lead briefs (`process/worker-brief.md` idea: a "Finish line" field).

### L-17 · ci, mobile, debugging · Seen 2 (M5 lane S #473, lane W #488)
Rule: A job that only runs in CI (emulator, simulator, signing) prints every diagnostic it may need in one run (logcat, screenshots, page console, versions) and uploads them, so each push answers several questions.
Why: lane S needed 15 pushes to get the Android emulator smoke green, mostly one question per push; lane W lost 2 label runs because `dumpsys meminfo` kills this WebView app (try a measurement tool on the target once before gating CI on it).
Check: review of mobile.yml changes; lane briefs.

### L-18 · lead, merge-train, waiting · Seen 4 (M5 lane Y #490, lead #504, lane AI #509-#513, lane AH #516)
Rule: When parallel lanes near their merges, the lead names the merge order in each lane's brief or by message, and a lane whose PR is next holds other merges until it is in; a green verify is stale once the base moves by code.
Why: lane Y's green verify went stale three times while lanes Z and AA merged into m5 (13 min of CI each, about 40 min lost).
Check: lead briefs; idea for a process session: `pr-state.mjs` prints the open PRs into the same base and who is ahead. Worked overnight: update every behind branch at once and merge them in a row; stack a lane's follow-ups on its PR already in CI (one run, not three).

### L-19 · lead, reassigning, lanes · Seen 1 (M5 wave 6, AH #516)
Rule: Before moving items from one lane to another, the lead reads the first lane's open PRs and commits; a lane told to drop items says so at once.
Why: the lead moved M5P-53/55/56 from lane AH to lane AI while they were already done in AH's open PR 516; caught by AH within minutes, nothing redone.
Check: lead messages that reassign work.

### L-20 · tests, touch, phone · Seen 2 (M5 #498 phone-multi-select, lane AG #515)
Rule: A spec taps points taken from real elements (a bounding box of the target or of the gap between two named controls), never fixed fractions or offsets of a bar.
Why: a new toolbar button (Mark) and a moved grab bar made fixed-point taps land on More, which reopened a menu, twice in two days.
Check: review of new smoke specs.

### L-21 · tests, mobile, harness · Seen 2 (M5 #508 Voice-over step, APK 6 HEVC step)
Rule: A new step in a CI-only device script starts from a known UI state (open the panel it needs, close sheets) and is run once in a dispatch before the build that matters; it never assumes what the previous step left on screen.
Why: the Voice-over step needed two runs to learn about taps and the explanation phase; the HEVC step looked for the Media input while the Audio sheet was still open, so APK 6's run showed a red step that never reached the app.
Check: review of scripts/android-*.mjs changes.

## Keep (worked; do not lose)
- A spike first (ADR plus golden harness) before parallel lanes: 7 M4 lanes built on it with goldens within 2/255.
- Exclusive files per lane and one schema owner per wave: no schema conflicts in M4.
- Lanes leave format facts in project memory; later lanes used them.

## Encoded (enforced elsewhere; one line each)
- 2026-11-23 usage limits hit twice: max 3 workers, handoff at ~200k, never wake a big idle session (rule `orchestration`).
- 2026-11-30 M2 retro: kickoff ask, one ledger, waves with exclusive files, one-at-a-time merges, one exit claim (`/lead`, `process/worker-brief.md`, `docs/m2/retro.md`).
- 2026-12-02 UX polish retro: reproduce the owner's view, three widths, decisions register, stable IDs (`/polish`, `docs/m2/ux-retro.md`).
