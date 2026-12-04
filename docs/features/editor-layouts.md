# Editor layouts (M1-030, UX-01)

One component set, five deliberate arrangements. The shell (`.editor`) is a CSS **size container**; `styles.css` re-arranges `.workspace` with `@container editor (...)`, so the layout follows the space the app really has (split view, foldable, embedded), not the window. `src/layout/profiles.ts` holds the same breakpoints and `profileFor(w, h)`; `useShellProfile` observes the shell and sets `data-profile` on `.editor` (used by React for what CSS cannot do: docked vs sheet tool panel, details column, compact top bar).

## Profiles
| Profile | Shell size | Arrangement |
|---|---|---|
| phone-portrait | < 720 px wide | preview / timeline / tool bar (bottom); tool panel is a bottom sheet; details via the Edit tool |
| phone-landscape | landscape, height <= 500, width <= 1000 | slim tool rail (left) \| preview over timeline; tool panel is a side drawer over the preview; compact top bar and lanes |
| tablet | 720-1099 wide | rail \| docked tool panel \| preview, timeline full width below; portrait gives the preview more height and a narrower panel |
| desktop | >= 1100 wide | rail \| tool panel \| preview \| details, timeline full width below |
| ultrawide | >= 1900 wide and >= 2:1 | desktop plus wider side panels (360 / 380) and a taller timeline |

The preview transport bar stacks (time + ratio over controls) when the preview itself is narrower than 640 px (`@container stage`), whatever the profile.

## Rules
- No horizontal page scroll from 320 px up; touch targets >= 44 px (tool bar and rail buttons, transport); safe-area insets on the shell, the landscape drawer, sheets and toasts; no hover-only controls.
- Profile is derived from the shell size, never from the user agent.
- The landscape threshold (height <= 500, width <= 1000) keeps a short desktop window (e.g. 1280x480) a desktop layout.

## Edge cases
- Resizing across a profile boundary keeps UI state (tool, zoom); only the arrangement changes. A sheet left open on a phone is simply docked on a tablet.
- 667x375 phones (below 720 wide) are landscape, not portrait.
- Foldables: unfolded inner screens land in tablet/desktop; folding re-runs the observer.
- Gaps: no dual-screen hinge-aware layout (see issue backlog), no user-resizable panels yet.

## Test plan
- `tests/unit/layout-profiles.test.ts`: `profileFor` for common devices and every breakpoint edge; CSS container queries match `BREAKPOINTS`; the grid is only re-arranged in container queries; safe-area insets present.
- `tests/smoke/smoke.spec.ts` ("layout profile ..."): seven viewports (320x568, 390x844, 844x390, 820x1180, 1024x768, 1280x800, 3440x1440): `data-profile`, preview / timeline / tools inside the viewport and not overlapping, inspector only >= desktop, docked panel vs sheet, landscape drawer, tool buttons >= 44 px, no horizontal overflow.
- Visual: `node scripts/shot.mjs "/" --w <w> --h <h>` per profile (screenshots in the PR).

## M2 UX pass (layout shell)
- **Phone portrait**: the stage is as tall as its picture (the canvas is capped at 38 dvh); the bar under it is one 52 px row (shape chip | transport | full screen), the playhead time rides on the picture's corner, the loop button on the other. The timeline takes all remaining height (about 350 px of canvas at 390x844). Bottom-bar tabs share the width.
- **Phone preview / timeline grab bar (UX r15 D7)**: in phone portrait a 44 px grab bar (`layout/PhoneSplitter.tsx`, `role="separator"`, arrows, Home/End, Enter or double tap resets) sits on the seam and sets `--pv-h`, the picture's height, on the workspace; the timeline takes the rest. The whole preview keeps >= 30 % of the workspace height and the timeline >= 260 px (`clampPicture` in `split.ts`, unit-tested); the size is kept as a share of the workspace height (`overcut.layout.phonePreview`). Projects with 3 or more tracks start with a smaller picture (26 dvh, 22 dvh on short phones; `data-tracks="many"`) so every track shows.
- **Phone app menu (UX r15 D8)**: "Saved on this device" is the only status line (no engine words; an engine failure still shows in the top bar), the theme is ONE row "Theme: Dark" whose choices and accent swatches show only while it is open, and the rest is a two-column grid of 44 px rows with no group headings; it is about 57 % of a 640 px phone and never scrolls. On touch phones the full screen button uses the app's own overlay (`stage[data-fs="overlay"]`), never `requestFullscreen` (Chrome's "press and hold to exit" notice covered the controls); desktop and tablets keep real fullscreen.
- **Phone landscape**: tool rail | preview | timeline side by side (48 / 52). The picture keeps the full height; the timeline toolbar hides the zoom -/+ and slider (pinch zooms).
- **Tablet portrait**: the tool panel is capped (26 dvh, max 300 px) and scrolls with a fade cue; the timeline row is `clamp(260px, 38%, 460px)`.
- **Splitter** (tablet and up, `layout/Splitter.tsx`): `role=separator`, drag, Up/Down (Shift = 96 px, Home/End), double-click or Enter resets; 44 px hit area on touch; the size is stored in `localStorage` (try/catch) and applied as `--tl-row` on the workspace.
- **Phone shell (UX r15)**: the Edit/Speed/Crop sheet opens at a **30 % peek** so the timeline ruler and playhead stay visible; opening it moves the playhead onto the selected clip when it is elsewhere (the picture shows what is being edited). The clip strip is `Back (compact chevron) | Split | Delete | Speed | Edit | Crop | Duplicate | Detach | Keyframe`; Edit always opens the Video tab, Speed the Speed tab, and the button that opened the sheet is the highlighted one. System **Back** steps out one level: clip selected -> deselect, sheet open -> close it, Projects (reached from the editor) -> back to the editor; it never leaves the app from the editor. The canvas dialog starts with a row of **ratio tiles** (16:9, 9:16, 1:1, 4:5, 21:9): one tap applies. The app is hardened like a native one: `overscroll-behavior: none`, `touch-action: manipulation`, no text selection or callout on chrome, no 1 px page scroll, apple-touch-icon and PNG manifest icons.
- **Portrait tablet (720-1099 px, portrait)**: the empty Media drop zone is one compact row so it fits the short panel above the preview; the timeline toolbar drops its zoom slider and scrolls inside itself instead of clipping; the timeline status chip is hidden below 1100 px.
- **Smooth-scrubbing progress** is a small ring in the player bar (after 0.9 s, only above 0 %), never on the picture; a full-screen preview hides it and the editing handles. **Toasts**: see UX r17 below.
- **Collapse**: Media and Details fold to a 52 px strip (chevron in the header, state remembered). Details with no selection shows the canvas, length and clip count.
- **Phone sheet detents** (`layout/SheetHandle.tsx`, `sheet.ts`): small / half / full. Drag the handle (snaps by velocity; a flick down from small closes), tap steps up, Up/Down keys, Escape closes. Edit opens small with a mini transport (time, play, previous / next keyframe); Media opens at half. The height animates (not during a drag; none with reduced motion).
## UX r17 (M2.1, lane L1: shell stability)
- **Phone player bar** (M2.1-UX-1): two 44 px rows, always: shape chip | transport | full screen, then time | status slot | loop. The status slot holds the lighter-copy ring, "Full quality" and the scrub-prep ring; it is reserved even when empty, so Play, Pause, an import and a finished copy never move the timeline. The time and loop button no longer sit on the picture (the earlier "fade while handles are up" rule is gone with them). Desktop: the status items shrink first and "Full quality" is its ring only below 1060 px of preview width, so the shape chip never moves or slides under Details (C-8).
- **Timeline default height** (M2.1-UX-2, UX-3): never depends on the track count (a new lane scrolls inside the timeline, as in CapCut). Desktop: about 40 % of the workspace, at least three lanes, at most 50 %. Tablet: exactly toolbar + ruler + three lanes (two lanes and the drop zone take the same height), so no empty band sits under the last lane; the tablet-portrait Media panel cap is 34 dvh (max 360 px), one full row of cards.
- **Notices** (M2.1-UX-5): the toast and saved-work notes sit on the timeline's toolbar and ruler rows (the timeline box is measured into `--toast-top`, `--toast-x`, `--toast-max`), under the transport and above the first lane, never on the picture; a phone sheet that covers the timeline puts them above the sheet. "Recovered unsaved changes" shows only when the last session left unsaved work: a reload while "Saved on this device" is quiet (`overcut.durable.<id>` in `localStorage`; a dropped log line always shows it).
- **Tooltips** (M2.1-UX-6): fixed to the window, above their button (never on the ruler or a lane), below when there is no room above, 8 px inside the window edges (`layout/tipPlace.ts`).
- **Back** (M2.1-UX-7): the open editor is a history entry, so the system Back from the editor goes to Projects (sheets and dialogs above it close first). The Projects link is `--target` tall (44 px on touch, UX-4).
- Gaps: no vertical splitter between panels and preview; the sheet height transition animates `height` (short, one element).

## UX r16 (lane C): sheets that keep the work visible, default timeline height, Back for menus
- **Phone portrait sheets reflow the shell** (`SheetHandle.tsx` copies `--sheet-h` to the workspace; `styles.css` `.workspace[data-sheet]`): the picture and the timeline shrink into the room above the sheet and are never covered. The peek sheet is about 34 % of the screen and shows its first controls (the old duplicate Play row, `MiniTransport`, is gone: the player bar is the only Play). Full leaves 130 px for the picture. In phone landscape the sheet docks in its own column on the right (`--sheet-w`), beside the picture and the timeline. The picture is as large as the layout allows (`--pv-h` 38 / 32 dvh).
- **Tool strip height (I-01)**: everything that sits on the phone tool strip (the Media sheet's bottom edge, its dim backdrop, the room left above an Edit sheet `--above`, notes and refusals) reads `--strip-h`, the strip's real height measured by `ToolStrip.tsx` (ResizeObserver; 71.4 px at 360 and 390 px wide; token default 72 px), never an assumed 68 px. Before, the sheet and backdrop overlapped the strip by 3.4 px. `tests/smoke/phone-r12.spec.ts` checks the sheet and backdrop end on the strip at 360x640 and 390x844.
- **Direct editing on the picture (phone):** a selected visual clip shows its gizmo with no sheet open; one finger drags it, two fingers scale and rotate it (`TransformHandles.tsx`, capture-phase pointer listeners on the stage view), a tap outside the frame deselects (`PreviewPanel.tsx`). A pinch on an empty preview does nothing (no clip selected, no gizmo, no listener).
- **Back** closes the app menu and the timeline More menu (`backStack.ts`; a layer opened while another one's `history.back()` is still travelling waits for it).
- **Timeline height (tablet and up):** until the splitter is dragged the timeline is 40 % of the workspace, growing with the track count up to 50 % (`autoTimelineRow`, `--tl-auto`); a dragged height wins. The splitter pill is always drawn, wider on hover, accent while dragging.
