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
