# M4 UX rethink (2026-12-11)

Owner's ask: "Do a full uiux pass on m4 with the usual prompt do nothing is considered sacred and anything problematic gets a rethink".
Scope: everything M4 added (effects, transitions, colour, looks, LUTs, masks, chroma key, scopes, nested clips, adjustment layers, speed ramps,
alpha export), audited at 360x640 and 1280x800, plus 1024x768 and 768x1024 for the tab row. Shader code is out of scope (a separate thread).
Rules kept: `docs/features/ux-decisions.md` D-01..D-08 are untouched (D-06: the phone diamond stays on the value's row after the number).

## What was wrong (findings that drove the rethink)

| # | Problem | Evidence |
|---|---|---|
| R1 | Two homes: Effects, Colour and Masks were sections in Details **and** tabs in the Effects tool, and a "More" tab collected the rest (copy/paste, nest, masks, speed ramp). A person had to learn which one to use; the keyboard path went through both. | FD5-4, FP5-4, FP5-5, FP5-6, FH3-3 |
| R2 | An edit could not be seen: adding a look or a transition to a clip the playhead was not over changed nothing on screen. | audit E2/E3 at both sizes |
| R3 | What is applied came last: a look's Strength sat under 20 look cards (and its slider ran under the trash button); a transition's Duration sat under the card list behind "Close the list". | FD5-6, FD5-11, FH3-5 |
| R4 | Phone sliders had about 89 px of travel (number box over the track). | FP5-1 |
| R5 | Scopes floated: over the timeline on desktop (400x327), over the whole Effects sheet on a phone, with a Move button that did nothing there; they did not refresh after an edit while paused. | FD5-1, FD5-2, FP5-3, FH3-2 |
| R6 | The phone sheet spent its small peek on a title row, and opening Effects at "half" hid the timeline toolbar (Undo). | 360x640 audit |
| R7 | Speed ramp presets were at the bottom of the Speed tab, under freeze/backwards/loop, the Speed field and the hold/loop settings. | FP5-11 |

## What changed

1. **One home.** The Effects tool has four tabs: Effects, Transition, Colour, Mask. Details keeps one row, "Effects, transition, colour and masks",
   with what the clip has ("2 effects · Dissolve in · 1 mask"); it opens the tool. "More" is gone: Copy and Paste are icons beside Add effect,
   Make nested clip stays in the timeline's clip menu (More, where the other clip actions are) and the palette, the speed ramp sits in Speed right after Freeze / Backwards / Loop
   (FP-3 keeps those three above the fold), above the Speed field.
   Palette: "mask" opens the Mask tab, "ramp" opens Speed.
2. **See what you change.** Adding or changing an effect, look, colour tool, mask or transition on a clip the playhead is not over moves the
   playhead into it (`effects/reveal.ts`): just past the transition for a look, mid-transition for a transition. A playhead already on the clip stays.
3. **Applied first.** Colour: "On this clip" (the look's "Strength of <look>" and the colour tool cards) comes before the looks. Transition: the
   current transition (name, remove) and its Duration, Ease and parameters come before the always-open card list; no "Choose" / "Close the list".
4. **One value row.** Every effect, transition and colour value: name, number, unit and diamond on one line, the slider under them across the
   whole width (phone travel 89 px -> about 300 px). Number boxes are 56x36.
5. **Scopes docked.** Scopes are a card inside the Effects tool under the tabs (Colour opens with them), never over the timeline or the sheet;
   no Move button; they refresh after every edit (FD5-1). The tab row (and the scopes on desktop) stay in view while the tab scrolls.
6. **Phone sheet.** The tab row is the sheet's header beside the close button (the "Effects" title is for screen readers); the sheet opens at
   the peek so Undo stays visible; a newly added effect's first row is scrolled under the tabs, not behind them.
7. **Tablet.** At 1024x768 the four tabs share one row (they wrapped, FH3-3).

Decisions taken here (owner may overrule): Effects opens at the peek on phones; Copy/Paste are icon-only (name in the tooltip and accessible name);
Make nested clip lives in the clip menu, not the Effects tool; scopes scroll away with the tab on a phone (the sheet is shorter than the card).

## Before / after

| View | 360x640 | 1280x800 |
|---|---|---|
| Effect added (vignette) | ![](img/ux-rethink-fx-added-vignette-360x640.png) | ![](img/ux-rethink-fx-added-vignette-1280x800.png) |
| Transition picked | ![](img/ux-rethink-transition-picked-360x640.png) | ![](img/ux-rethink-transition-picked-1280x800.png) |
| Look applied | ![](img/ux-rethink-colour-look-360x640.png) | ![](img/ux-rethink-colour-look-1280x800.png) |
| Scopes | ![](img/ux-rethink-scopes-360x640.png) | ![](img/ux-rethink-scopes-1280x800.png) |
| Details with a clip | (no change on the phone's first screen) | ![](img/ux-rethink-details-scrolled-1280x800.png) |

## Tests

`tests/smoke/ux-rethink.spec.ts` (one home, reveal, applied first, palette words, scopes docked; desktop and phone), `tests/unit/reveal.test.ts`,
`tests/smoke/fx-open.ts` (the helper the M4 specs use to reach a tab). Specs that opened the old Details sections now go through the tool;
`more-tools.spec.ts` is removed with the More tab (its checks moved to `ux-rethink.spec.ts`).
