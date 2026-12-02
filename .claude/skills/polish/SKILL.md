---
name: polish
description: Run UI/UX polish for OverCut, either as a polish round (a lead with audits and up to 3 lane workers) or as a single owner-driven UX fix ("this looks wrong on my phone"). Use when the owner says /polish, "UX round", "polish", "make the UI better", or sends a UX complaint or screenshot.
---

# UI/UX polish

Use this together with the standing rules in CLAUDE.md. A round with workers also follows `/lead` (`.claude/skills/lead/SKILL.md`) for waves, the ledger, the merge train and quota. This file adds what is specific to UX. Why each rule exists: `docs/m2/ux-retro.md`.

## Always (round or single fix)
1. **Read first:** `docs/features/ux-decisions.md` (owner-confirmed choices) and `docs/features/design-system.md` (tokens and how rules interact). Do not reverse a decision in the register on your own. Propose the reversal to the owner instead (a batched `🔴`).
2. **Reproduce before changing.** Screenshot the owner's exact device class, viewport, theme, data and state. Put the owner's words next to the shot. If you cannot reproduce the view, say so and show the closest one.
3. **Three widths for every visual change.** Take before/after at phone (`--phone`, 390x844 touch), tablet (`--tablet`, 1024x768 touch) and desktop (`--desktop`, 1440x900), all with `scripts/shot.mjs`. Tablet regressed in five M2 rounds, so it is never skipped.
4. **The after-shot must answer the complaint in the owner's words**, not your reading of the bug. Add a smoke assertion for that exact quality: a distance, the same row, not covered, at least 44 px. "It renders" is not enough.
5. **Do-not-regress checks** run on every changed view:
   - no toast or note over the transport, lanes or picture
   - touch targets of at least 44 px (measure handle zones too)
   - no horizontal scroll at 320 px
   - no layout jump while you interact
   - axe stays clean in all three themes
6. **Tokens only.** No new literal colour, size, radius, z-index or duration. A size measured at runtime goes in a CSS variable, not a constant. When two rules collide (for example "nothing jumps" against "compact row"), write down in `design-system.md` which one wins.
7. **Real touch, not only scripted taps.** Phone checks cover scrolling over every panel you touched, swiping over sliders, long press, pinch and drag. Anything a headless browser cannot prove (real touch feel, iOS storage, audio level) goes on the owner's device checklist (issue #88). Never claim it is verified.
8. **Start new feedback minimal.** A new animation, ring, cue, toast or sound added only because an audit asked for it ships at its smallest, and the owner sees it in the screenshot before anything more is stacked on it.
9. **Commit the evidence.** Put the before/after images under `docs/<milestone>/img/` and link them from the PR. A scratchpad alone loses them. Send the after-shots to the owner with `SendUserFile`.

## Single owner fix (no workers)
Reproduce it (rule 2), fix it, then take the three-width before/after.

**Ask before merging if the result is your interpretation of what the owner wants.** A spacing, a size, a placement or "feels better" counts. Send the screenshot and ask `🔴 NEEDS YOU: OK to merge <one line>?`. #272 merged 23 minutes after opening and was redone the next morning.

You may merge on green without asking only when:
- the owner dictated the exact result, or
- the fix is a plain bug with no visual choice in it.

Add a row to `ux-decisions.md` when the owner settles a choice.

## Polish round (lead)
1. **Brief:** write `docs/<milestone>/ux-r<N>-brief.md` with:
   - the owner's ask, quoted, and the bar (for example "CapCut")
   - the design direction
   - the personas and journeys
   - the lanes with their exclusive files (see the `/lead` rules on shared CSS and fixtures)
   - the pre-delivery checklist (the Always rules above)
2. **Audit:** up to 3 auditors (cheap model, they count toward the cap) run the persona journeys on the built app with real media:
   - desktop power user
   - phone, thumbs only, at 4x CPU throttle
   - first-time user, plus tablet portrait and landscape

   Each step is timed and screenshotted at the same data each time.
3. **IDs:** every finding gets a ledger ID that never changes, in the form `<milestone>-UX-<n>`. Never reuse PHONE-1/DESK-1 across rounds. A finding carries its ID from the audit to the PR title or body, the re-audit and the status doc.
4. **Triage:** P0-P3, against the register.
   - A finding that would reverse a register entry goes on the owner's ask list and is not fixed.
   - A finding that adds feedback chrome follows rule 8.
5. **Owner asks** go out in one batch per round. Each ask has your recommendation, a deadline in IST and a default: "if there is no answer by <time>, the recommendation ships, marked `proposed` in the register". At the exit no ask may be left unanswered without a default.
6. **Smoke tests:**
   - A lane that changes the visual model (playhead, zoom, picker type, panel layout) updates the shared geometry helpers (for example `tests/smoke/timeline-geometry.ts`) in the same PR. No pixel literals.
   - Stale specs are updated with a reason, never loosened.
7. **Integration pass:** after the lanes merge, take one screenshot set of the combined app at all three widths on the brief's views, and run the do-not-regress checks. Fix what the lanes broke together before re-auditing.
8. **Re-audit:** run the same journeys and the same data as the baseline. A finding closes only with an after-shot plus a test. Record the outcome as a before/after table in the brief.
9. **Report to the owner:** one `🔴`/`🟢` per round with the after-shots for desktop and phone (tablet on request), any open asks, and the register rows that were added.
