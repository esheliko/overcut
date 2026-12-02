# UX polish retrospective (M2 rounds r1-r16, the phone fixes after the merge, the M2.1 audits)

Written 2026-12-02. Covers only what is specific to UI/UX polish. The general milestone findings are in [retro.md](retro.md). The rules that came out of this are in `.claude/skills/polish/SKILL.md`, `process/polish-brief.md` and [docs/features/ux-decisions.md](../features/ux-decisions.md).

## How the rounds ran
- **r1-r13:** each lane audited and fixed its own surface (shell, preview, timeline, a11y, ergonomics, phone) with Playwright on the built app.
- **From r15 on, and in M2.1:** three Sonnet auditors ran personas: a desktop power user, a phone user with thumbs only at 4x CPU throttle, and a first-time user. They used real media, and every step was timed and screenshotted. M2.1 re-ran the same journeys after waves 1, 3 and 5 and at the exit.
- **Design bar:** the ui-ux-pro-max skill set the direction in r14. The bar was "CapCut, no earlier choice is sacred".
- **Priorities and evidence:** findings were ranked P0-P3. Before/after pairs at the same view and data were taken at 1440x900 and 390x844. Screenshots committed: 53 for M2 and 83 for M2.1.
- **Pace:** six rounds (r11-r16) ran in about 28 hours.

## What went wrong
1. **Audit additions were taken out by the owner or by customers.**
   - The undo toast (kept in r1, removed in r15).
   - The trim commit cue (#240, removed in r15).
   - The press ring while picking up a clip (r16-E, removed a day later in #270).
   - The 12-icon toolbar (r14, "too many controls" in r15).
   - Zoom-to-fit on new projects (rolled back in r16 integration).

   No document recorded which choices the owner had confirmed, so "no earlier choice is sacred" applied to everything.
2. **The owner found bugs on a real phone that scripted touch missed.**
   - A vertical swipe over Details changed rotation and opacity (#271).
   - The keyframe diamond wrapped onto its own line (#272).
   - r1 had already noted that "a scripted CDP touch drag changed nothing, but that may be the script".
3. **A fix was redone the next morning.** #272 merged 23 minutes after it opened, with a screenshot and a smoke test for "same row". The owner then complained about the gap: the reserved 44 px reset slot, the result of "nothing jumps" colliding with "compact row". #273 fixed it and tightened the test to "within 32 px".
4. **The same findings came back.**
   - Toasts covering controls: r1, #210, r16 FIRST-8, and still M2.1 U-02/DESK-13.
   - Touch targets under 44 px: r11 #1, and the M2.1 U-05 trim zone at about 32 px.
   - **Tablet** regressed in five rounds: the r10 toolbar, the r14 media column, the r15 zoom slider and portrait panels, and the M2.1 U-07 media panel. `shot.mjs` had no tablet preset.
5. **Tokens drifted.**
   - The focus colour used `--accent` (r12).
   - Hover and press tokens were left half done (r16-C, finished in M2.1 #299).
   - A 72 px token did not match the measured 71.4 px strip, so a sheet overlapped it by 3.4 px (#299).
6. **Visual-model changes broke smoke tests.** The centred phone playhead made about 15 specs stale (#293), and chip pickers broke 5 more (#299). Geometry helpers came only afterwards.
7. **IDs were reused with new meanings.** PHONE-1 is AAC export in r15, the overlay in r16 and ripple in M2.1. A finding could not be traced across rounds.
8. **Owner UX asks went unanswered.** U-01..U-07 were asked twice on 2026-12-01 and were still pending at the M2.1 exit. #250 waited from r14 to M2.1.
9. **Evidence was lost.** The r1 and r15-D screenshots stayed in a scratchpad.

## What worked (keep it)
- A brief per round with a design direction and a pre-delivery checklist (r14).
- Persona journeys with timings, with performance measured and kept rather than traded away.
- An integration screenshot pass with all lanes together at desktop, tablet and phone. It caught real issues in r14 and r15.
- Tests that pin the design: `a11y.spec.ts` (axe, 3 themes x 2 sizes), `theme-contrast.test.ts`, `button-chrome.spec.ts` (hover and press on every control) and layout assertions such as `insp-row.spec.ts`.
- `docs/features/design-system.md`, updated each round.
- A final audit that repeats the baseline journeys.
