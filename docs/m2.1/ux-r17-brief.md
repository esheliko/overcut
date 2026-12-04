# UX round 17 (after M2.1): brief

## Owner's ask
2026-12-03 23:50 IST, to the polish session's choice of a single fix, issue #250, a full round or the r16 leftovers: **"everything. you are in charge"**. So this round covers all four. The lead decides scope and register-safe calls, and each lead decision stays open for the owner to overrule.

**Bar:** CapCut, the same as r14-r16. Done means the same journeys on the same media show **no P0/P1** in the re-audit, every ledger row is `done` or `moved` with a reason, and every fix has an after-shot at phone, tablet and desktop plus a smoke assertion for the exact quality.

## Scope (lead decision 2026-12-03)
1. **#250 centred phone playhead.** It was built in M2.1 (#293) and is register entry D-07. The issue gets closed. The audit re-checks how it feels.
2. **r16 leftovers** (`docs/m2/ux-r16-brief.md`, "Still open"): one waveform ink for every lane, ripple and roll trims that don't drive the preview, "Show first gap" that doesn't select the gap, no picture while exporting, kept copies stored per item instead of per hash, native selects in the Canvas dialog, hover and press states missing in places, no marker list.
3. **M2.1 U-01..U-07** (`docs/m2.1/LEDGER.md`). They were moved to the M3 backlog because the owner never decided on them, and they are pulled in now because the owner put this session in charge: canvas from the first clip, toasts and tooltips over controls, export 60 fps and 1080p/4K, music longer than the pictures, a 44 px trim zone on touch, the phone media sheet, and the tablet layout.
4. **What the baseline audit finds.** Out: anything that would reverse an entry in `docs/features/ux-decisions.md` (that goes to the owner as an ask), new features outside the current plan, and the M2.1 P2/P3 media rows (FP-5, FP-6, FF-2..7, L-01), which stay with media.

## Method
- **Audit (lane 0):** 3 Sonnet auditors drive the built `main` app with Playwright on the same media as r16: two 1080p30 clips with sound, a 1080x1920 portrait clip, a 30 s MP3 and a 2400x1600 photo.
  - **A, desktop power user:** 1440x900 and 1920x1080, mouse and keyboard.
  - **B, phone, thumbs only:** 390x844 and 360x640 with touch, plus 844x390 landscape, one pass at 4x CPU throttle.
  - **C, first-time user plus tablets:** 1280x800 with nothing stored, then 1024x768 and 768x1024 touch, in dark, light and high-contrast themes.
- Every step is timed and screenshotted. Findings go to `ux-r17-audit-{a,b,c}.md` and the ledger (`ux-r17-ledger.md`), with IDs `M2.1-UX-<n>` that never change.
- **Lanes:** at most 3 workers at a time, each with exclusive files, one PR each. They are filled in below after triage.
- **Integration and re-audit:** the same journeys and the same media. The result is a before/after table at the bottom of this file.

## Pre-delivery checklist (every lane PR)
- Before and after shots at `--phone`, `--tablet` and `--desktop` with `scripts/shot.mjs`, committed under `docs/m2.1/img/r17-*`.
- A smoke assertion for the exact quality the finding names: a distance, the same row, not covered, at least 44 px.
- Nothing regresses:
  - no toast over the transport, lanes or picture
  - touch targets of at least 44 px, handle zones included
  - no horizontal scroll at 320 px
  - no layout jump while you interact
  - axe stays clean in dark, light and high contrast
- Tokens only, with no new literal values. A collision between rules gets written into `design-system.md`.
- New feedback chrome ships at its smallest and is shown to the owner first.
- What headless can't prove goes on issue #88.

## Lanes (ledger: [ux-r17-ledger.md](ux-r17-ledger.md))
| Lane | Wave | Items | Exclusive files |
|---|---|---|---|
| L1 shell and layout stability | 1 | UX-1..7 | `apps/web/src/styles.css`, `App.tsx`, `layout/*` except `layout/sheet.ts` and `layout/ToolStrip.tsx`, the preview transport and quality controls, toast and tooltip components, `i18n/en/app.json` |
| L3 timeline and editing | 1 | UX-8..14 | `apps/web/src/timeline/*`, `markers/*` and the palette command list, `i18n/en/timeline.json` (plus any `app-timeline` Rust op it needs) |
| L4 export and canvas | 1 | UX-15..18 | `apps/web/src/export/*`, `ProjectDialogs.tsx`, `i18n/en/export.json`, the canvas-from-first-clip toast call site |
| L2 phone sheets, media and Details | 2 (after L1) | UX-19..25 | `layout/sheet.ts`, `layout/ToolStrip.tsx`, `inspector/*`, `media/*`, `interaction-states.css` |

Lead decisions (2026-12-04, open to the owner): music longer than the pictures gets one toast action, "Trim to the video", plus the same command in the clip menu, and nothing happens automatically. The first clip still sets the canvas, but now with one toast that says so and a "Change" action. Export offers only the sizes up to the project size, under plain labels (4K, 1440p, 1080p, 720p, 480p), and 24/25/30/50/60 fps.

## Result (2026-12-04)
Merged lanes:
- **#315 L4, export and canvas:** canvas toast with a Change action, export chips with 4K/1440p/1080p/720p/480p and 24-60 fps, no false gap alarm, Tab trapped in the dialog, one ratio control.
- **#316 L1, shell:** nothing jumps on Play, Pause or import; stable timeline height; tablet media panel; 44 px Projects link; notices off the work; tooltips clamped; Back returns to Projects.
- **#317 L3, timeline:** "Trim to the video", 44 px touch trim zones, the volume line no longer steals trims, keys work with a selection, Marker list in the palette, selectable gaps, ink per lane.
- **#318 L2, phone:** sheets keep the clip lane, compact Details rows, tile menu, plain bin copy, first-run trim hint, hover and press states.
- **#319 L5c:** drop zone text, export gap banner "Trim to the video", fit after trim, labels.
- **#321 L5a:** one notice at a time, compact status chip, landscape transport, axe clean. It also fixed the main red left by #318.
- **#320 L5b:** media sheet tiles visible, tab scroll reset, small-picture handles, off-picture tint, one New project button.

Wave 4 (L6) is running for the last P2s: phone and tablet notices over the timeline toolbar, the trim hint over a lane, and the export header z-index.

| Audit | Baseline (main @ eab3e66) | Re-audit 1 (after waves 1-2) | Final (main @ 5f03739) |
|---|---|---|---|
| A desktop | 0 P0, 1 P1, 9 P2, 10 P3 | 14 of 20 fixed, 0 regressed, new: 2 P2 | 19 of 20 fixed or closed, new: 3 P3, axe 0 |
| B phone | 0 P0, 3 P1, 7 P2, 3 P3 | 5 of 13 fixed, 0 regressed, new: 1 P1, 5 P2 | Play/Pause jump 0 px (was 44), no notice overlap, new: 2 P2 (to L6), 2 P3 |
| C first-time + tablet | 0 P0, 2 P1, 7 P2, 7 P3 | 12 of 16 fixed, 0 regressed, new: 2 P2 | 0 hesitation points, axe 0 in 3 themes, new: 1 P2 (to L6), 2 P3 |

**Exit bar (no P0/P1 in the same journeys): met in the final audit.** The P2s left over are in L6.

| | Before | After |
|---|---|---|
| Phone 390x844 | ![](img/r17-before-phone.png) | ![](img/r17-final-phone.png) |
| Tablet 1024x768 | ![](img/r17-before-tablet.png) | ![](img/r17-final-tablet.png) |
| Desktop 1440x900 | ![](img/r17-before-desktop.png) | ![](img/r17-final-desktop.png) |

Evidence: the audits in `ux-r17-audit-*.md`, `ux-r17-reaudit-*.md` and `ux-r17-final-*.md`, with screenshots under `img/r17-audit`, `img/r17-reaudit` and `img/r17-final`. Still for field validation (#88): real touch feel, the long-press cue, and frame timing on a real phone.
