# M2 retrospective (how the milestone was run)

Written 2026-11-30 from the git history, PRs #100-#273, issues #84-#273 and the M2 briefs. This file covers how the work was run, not what was built. For what was built, see [M2-STATUS.md](../M2-STATUS.md). The rules that came out of it are in `.claude/skills/lead/SKILL.md` (lead) and `process/worker-brief.md` (workers).

## Shape
- **Dates:** 2026-11-24 to 11-29 (merge of #120). PRs merged into `m2`: 98, plus 50 into `main` in the same window (M1 polish, hotfixes). Five PRs were closed unmerged (#159, #160, #164, #165, #167, replaced by the batch #169).
- **Merges into `m2` per day:** 44, 0, 39, 14, 1. On 11-26 nothing was opened for about 26 hours; the cause is not recorded.
- **Phases:**
  - Feature lanes A/B/C, 11-25.
  - A first closeout (#196) and the owner's scope cut (#189).
  - A UX rewrite (#200, #202-#205), which turned `m2` red (#206).
  - Waves W3/W5/W9 and the S24 device fixes (#220-#233).
  - A second exit claim (#218) and the lead's scope decision (#219).
  - UX rounds r11-r16 (about 25 PRs).
  - The closeout (#266) and the merge (#120).

## What went wrong (evidence)
1. **"Done" was claimed three times** (#196, #218, #266). About 25 UX PRs landed after the second claim, once the owner set the bar: "CapCut is the bar, no earlier choice is sacred". That bar was not written down at the start.
2. **Journey audits came late.** Simulated user journeys in r15 and r16 found 70 and 49 items that audits r1-r13 had missed. Examples: black gaps on V1, "Add music" failing silently, and media gone after a reload.
3. **Open items were not tracked in one place.** They were found again in later rounds:
   - the selection counts (#216, #224, DESK-12, r16)
   - media after a reload (r15, then #263, then #266)
   - #250, deferred twice
4. **Parallel merges broke the branch.** Five UX PRs merged within about 2 hours and turned `m2` red (#206). Every multi-lane round needed an integration PR (#254, #257). In r16, lane E's zoom-to-fit broke 8 smoke tests, and lane D's schema bump broke 19.
5. **Lanes shared files.** `styles.css`, the toolbar and the smoke fixtures were shared. #257 needed two merge commits, and its toolbar change dropped buttons another lane relied on.
6. **A long-lived branch caused drift.** The M1 freeze kept M2 on `m2` for 4 days. That cost 5 sync merges and 2 ports, and one hotfix was done twice (#230 on `main`, #232 on `m2`, reconciled in #234).
7. **Scope grew after it was fixed.** #219 fixed the scope. Later rounds still pulled in clip volume (AU-01, #260), MP3/WAV import (#256) and OPFS persistence (#263). Each had the owner's OK, but none was planned.
8. **Quota ran out.** The Actions minutes quota stopped CI (#91), and the Vercel cap was hit by "3 workers plus the lead" (#166). That forced batching (#169) and label-only previews (#188).
9. **Smoke tests flaked.** The #107 stills flake took 4 PRs over 3 days. #266 found two more races.
10. **Device problems surfaced late.** The S24 export crash (P0) and 11 fps playback were found on 11-27, after the first exit claim. Fixing them took about 8 PRs.
11. **Work was cut to fit the budget.** In r15, lane A left 8 items undone "for lack of budget". The 26-hour stall was not explained. A decision about the landing branch (#89 A/B/C) stalled the spikes for a day.

## What worked (keep it)
- Evidence-first UX rounds with before/after screenshots and a brief per round (`docs/m2/ux-r1x-*.md`).
- Exclusive file ownership per lane in the plan (4b.1), and only one lane allowed to bump the schema or ABI.
- E1 and E2 were automated in CI before the exit, and the export parity test ran in `verify`.
- Scope cuts were written down with a reason (plan 4b.4a), so M2.1 starts with a clear list.
- No reverts. Stale tests were updated with a reason and never loosened.
