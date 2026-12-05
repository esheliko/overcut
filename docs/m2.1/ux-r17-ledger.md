# UX round 17: ledger

Only the lead edits this file. Each ID is `M2.1-UX-<n>` and never changes. P = severity from the audits (P0 means the user cannot finish, P1 major friction or a wrong result, P2 noticeable, P3 cosmetic). Audits: [A desktop](ux-r17-audit-a.md), [B phone](ux-r17-audit-b.md), [C first-time/tablet](ux-r17-audit-c.md). Brief: [ux-r17-brief.md](ux-r17-brief.md).

| ID | What | Source | P | Lane | State |
|---|---|---|---|---|---|
| M2.1-UX-1 | Phone: timeline jumps 44 px on every Play/Pause, and the top hops after import (the quality row and progress collapse). Desktop: the play cluster nudges 3 px, and the 9:16 canvas chip gets pushed under Details | B-1, A-18 (transport), C-8 | P1 | L1 | done #316 |
| M2.1-UX-2 | Adding the 3rd or 4th lane grows the timeline and shrinks the preview and Details (a layout jump) | A-3, C-14 | P2 | L1 | done #316 |
| M2.1-UX-3 | Tablet: the Media panel is cut off while space under the timeline is empty | C-5, U-07 | P1 | L1 | done #316 |
| M2.1-UX-4 | The Projects back link is 85x36 on touch (tablet and landscape) | C-6, B-10, U-07 | P2 | L1 | done #316 |
| M2.1-UX-5 | Toasts sit on the picture edge (desktop) and over the lanes (phone after reload). "Recovered unsaved changes" shows even when the work was saved | A-8, B-6, U-02 | P2 | L1 | done #316 |
| M2.1-UX-6 | Tooltips get clipped at the window edge or drop over the ruler and lanes | A-9, U-02 | P2 | L1 | done #316 |
| M2.1-UX-7 | System Back in the editor leaves the app instead of going to Projects | B-5 | P2 | L1 | done #316 |
| M2.1-UX-8 | Music longer than the pictures gives a black tail. Offer "Trim to the video" when it happens and in the clip menu (fade out optional) | C-1, B-3, A-4, U-04 | P1 | L3 | done #317 |
| M2.1-UX-9 | Touch trim zone is 24-34 px at cuts. Make it at least 44 px for the selected clip, mostly inside | B-7, C-7, U-05 | P2 | L3 | done #317 |
| M2.1-UX-10 | The volume line in the middle of an audio clip steals the edge trim | C-2 | P2 | L3 | done #317 |
| M2.1-UX-11 | Up/Down (cut) and Shift+Up/Down (marker) do nothing while a clip is selected. Next cut skips the end of the overlay | A-10 | P2 | L3 | done #317 |
| M2.1-UX-12 | Marker list only lives under More: add it to the palette and give it a key. Its time format differs from the transport. Marker labels overlap the ruler numbers | A-11, A-12, r16 leftover | P2 | L3 | done #317 |
| M2.1-UX-13 | A gap is not selectable (selection, Delete and Show first gap done in #317; the Details label for a gap was handed to L2) ("Show first gap" can't select it, Delete does nothing) | A-5, r16 leftover | P2 | L3+L2 | done #317 #318 |
| M2.1-UX-14 | Every sound lane shares one waveform ink (done in #317; the handle-drag history labels were handed to L2). Two history entries are just named "Edit" | A-17, A-16, r16 leftover | P3 | L3+L2 | done #317 #318 |
| M2.1-UX-15 | The first clip silently sets the canvas (portrait first gives a 9:16 project). Say so once, with an action to change it | A-1, C-9, U-01 | P1 | L4 | done #315 |
| M2.1-UX-16 | Export has no 60 fps and no 1080p/1440p/4K labels, and Advanced uses native selects | A-7, A-6, U-03 | P2 | L4 | done #315 |
| M2.1-UX-17 | Export warns about a 0.1 s trailing gap. The default option reads "sound may not play". The ETA starts at 4 min. Tab escapes the dialog | C-3, C-13, A-15, A-19 | P2 | L4 | done #315 |
| M2.1-UX-18 | The Canvas dialog shows the ratio twice (tiles plus a Shape row) | A-14, C-11 | P2 | L4 | done #315 |
| M2.1-UX-19 | Phone Edit, Speed and Crop sheets hide the clip lane, shrink the picture to 68x121, and push the fades below the fold | B-2, B-9, A-2 | P1 | L2 (wave 2) | done #318 |
| M2.1-UX-20 | Phone Media sheet covers the transport and timeline. Tiles have no preview or remove. A double tap adds silently | B-4, U-06 | P2 | L2 (wave 2) | done #318 |
| M2.1-UX-21 | Details sliders are 102 px wide on the phone, and the grab zone is 14 px of a 44 px row | B-8 | P2 | L2 (wave 2) | done #318 |
| M2.1-UX-22 | Bin card copy is technical and the card height jumps ("lighter copy") | C-12, A-18 (bin) | P3 | L2 (wave 2) | done #318 |
| M2.1-UX-23 | Hover and press gaps: bin card buttons, Details headers and tabs, the lighter-copy switch. Bin buttons are 35 px | A-13, r16 leftover | P3 | L2 (wave 2) | done #318 |
| M2.1-UX-24 | First run: nothing says how to "cut shorter" | C-4 | P2 | L2 (wave 2) | done #318 |
| M2.1-UX-25 | Small items: axe moderates (h1, banner in dialog), the bare green "saved" dot at 768, the playhead through the empty-state text, two New project buttons, no scroll hint for the cut-off third lane, the ruler and lane drag feeling different, the position cue off canvas, the mixed import landing rule | C-15, C-16, B-13, B-12, B-11, A-20, C-10 | P3 | L2 (wave 2) | done #318 |
| M2.1-UX-30 | Two notices are drawn on the same spot on the first import (canvas, then Trim to the video), and the canvas one gets replaced within 2 s. Toasts sit on the timeline toolbar controls | BR-1, CR-4, CR-1, AR-3 (re-audit) | P1 | L5a | done #321 |
| M2.1-UX-31 | The "Full quality" chip wraps and gets cut ("Fu/qualit") at 1024-1440. The phone picture shrank 23% (86x153) because the quality row is always reserved | AR-1, CR-2, BR-4, B-9 | P2 | L5a | done #321 |
| M2.1-UX-32 | Landscape 844x390 with Edit open: transport buttons overlap. "Go to clip" hint covers Details headers. axe `region` on the editor and the banner landmark inside the export dialog. Lanes shrink when the first clip lands | BR-7, AR-2, CR-5, BR-6 | P2 | L5a | done #321 |
| M2.1-UX-33 | Phone Media sheet at 200 px shows 75 px of tiles. The Edit sheet keeps the Video tab's scroll on Audio. The 320 px Edit sheet covers the picture. Bin labels get cut without an ellipsis. Hover gaps remain. No off-canvas cue. Home has two New project buttons | BR-5, BR-8, BR-9, AR-4, C-12, A-13, A-20, B-13 | P2 | L5b | done #320 |
| M2.1-UX-34 | "Drop media here" is cut by the centred playhead. The trim hint is marked seen before it shows and sits on the drop zone. The export gap banner has no "Trim to the video". Advanced opens below the fold. Zoom isn't fitted after a trim. The export tab is cut at 320. Trim gives no confirmation. History still shows "Edit" entries. Right-click on a gap shows no menu | BR-2, BR-3, AR-6, CR-6, CR-3, CR-7, CR-8, AR-5, A-16, A-5 | P2 | L5c | done #319 |
| M2.1-UX-35 | A second video import goes to the bin only while the first went to the timeline (the landing rule from r16 lane A) | C-10 | P3 | - | moved -> M3 backlog (changing the r16 landing rule needs an owner call; lead decision 2026-12-04) |
| M2.1-UX-36 | main `verify` red since #318: `ux-r15-b.spec.ts:17` (phone) fails because the toast is placed from the sheet top once and not re-placed after the Media sheet peeks | L5b trace (#320 comment) | P1 | L5a | done #321 |
| M2.1-UX-37 | `appearance.spec.ts:4` flake: the accent swatch measures 43.99 px during the popover transition on a slow runner | #320 verify | P2 | L5b | done #320 |
| M2.1-UX-38 | Phone and tablet: notices still sit on the timeline toolbar (Undo/Redo/More/Fit) for 3-6 s. Desktop is fine. A short "Saving a copy" note overlaps the canvas notice | BF-1, CR-1 (tablet), AF-1 (final audits) | P2 | L6 | done #323 |
| M2.1-UX-39 | The first-run trim hint sits on the lowest lane (over a clip or the drop zone) | BF-2 | P2 | L6 | done #323 |
| M2.1-UX-40 | When Export Advanced expands, the sticky "Export video" header and its close button paint under the format cards (no z-index) | CF-1 | P2 | L6 | done #323 |
| M2.1-UX-41 | Leftover P3s: hover gaps on bin buttons, "Clear copies" and the Keyframe graph header. The third lane shows only 16 px after a reload when zoomed. One step on the first clip. The 320 Edit sheet picture is 41x72. The phone picture at rest is 96x171 (was 112x199) | A-13, BF-3, BR-6, BR-9, BR-4 | P3 | - | moved -> next UX round (P3, L6 out of budget; lead decision 2026-12-04) |
| M2.1-UX-42 | `markers.spec.ts:4` flake: a menu row measures 43.9999 px mid-open on a slow runner | #323 verify | P2 | lead | done (closing PR: wait for animations to settle before measuring) |
| M2.1-UX-43 | Phone after a reload: "Recovered unsaved changes" and "Files are not kept after a reload" stack at the timeline's top over the lanes (saved-work notes were outside the one-notice rule) | owner screenshot 2026-12-04 | P1 | lead | done (one saved-work note at a time, placed like the notice: the timeline's foot on touch; `r17-notes.spec.ts`; [before](img/r17-UX43-notes-phone-before.png) / [after](img/r17-UX43-notes-phone-after.png)) |
| M2.1-UX-26 | #250 centred phone playhead: re-checked, fine headless (60 fps, stays centred) | issue #250, B passes | - | - | done #293 (issue closed 2026-12-04) |
| M2.1-UX-27 | r16 leftovers that are already fixed: export shows a picture, the ripple trim preview follows, the Canvas dialog uses chips | A report | - | - | done (before r17) |
| M2.1-UX-28 | Kept copies stored per item, not per content hash (duplicated projects) | r16 leftover | P2 | media | moved -> M3 backlog (not UX chrome, needs storage work; lead decision 2026-12-04) |
| M2.1-UX-29 | Real touch feel, the long-press cue strength, and phone frame timing | B (headless limit) | - | - | moved -> field validation #88 |

## Lead handoff
- **Round closed 2026-12-04.** Every row is done or moved with a reason. Code: #315 #316 #317 #318 #319 #320 #321 #323. Docs: #322 and the closing PR. The final audit shows no P0/P1.
- Left for the next round: UX-41 (P3s) and UX-35 (the import landing rule, which needs an owner call). Moved to M3: UX-28. Field validation in #88: UX-29.
- Process note for the owner: CI `verify` keeps hitting its 30-minute limit (issue #314). It cancelled 4 runs this round.
