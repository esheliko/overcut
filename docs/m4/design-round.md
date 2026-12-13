# M4 design round (lane R, 2026-12-06)

Scope: the larger P2 rows of the journeys audit that lanes I, J and P left because they need a design call, not a quick fix (`docs/m4/LEDGER.md`, lane P table). Nothing in `docs/features/ux-decisions.md` changes; D-08 ("fewer controls beat more") is the rule the changes lean on.

## What was wrong (before, m4 at `107779c`)
- **FD4-6, density at 360 and 1024.** Every effect shows all its controls, two rows per value (name, then slider). Three effects fill the 1280x800 rail panel and the 1024x768 one several times over; the card being tuned, Add effect and Presets are always a scroll away. At 768x1024 the panel is 650 px wide and still spends two rows per value.
- **No timeline marks for effects, masks or their keyframes.** A clip with a look, a key or a mask looks like a plain one; the selected clip's diamonds are transform keys only, so an animated vignette shows no key.
- **FP4-7, the catalogue is slow to browse.** About 70 px per entry on a phone (two-line descriptions), so a half sheet shows four; no memory of what was used, so the same stack on the next clip is a search or a scroll again.
- **FP4-10 and FP4-5, empty states and order.** Presets shows "Saved presets stay on this device." with nothing to say what a preset is for, even on a clip with no effects. In Colour the 20 looks (the thing most people come for) sit below eight colour-tool chips and their cards.

![before, 1280x800](img/r-before-stack-1280x800.png) ![before, picker at 360x640](img/r-before-picker-360x640.png)

## The four changes
1. **The effect stack folds.** Each effect is one 44 px row: a fold button (chevron and name; a diamond when any of its values is animated), on/off, remove. One effect is open at a time: the last one when the panel opens, then the one just added, tapped or brought by a preset. The open card shows its controls with Move up / Move down under them. In a panel at least 440 px wide (768 portrait, a wide Details) a value's name sits on its slider's row. Narrow panels keep lane J's name-above layout (UX-4: the slider keeps 120 px), phones keep lane I's inline name. *Why an accordion and not one effect per screen:* the order of effects is part of the result, so the whole stack stays visible.
2. **Marks on the timeline.** A chip on every picture with effects: "fx", or "fx 3", plus a half-disc when it has a mask; dimmed while every effect is off. It sits after the speed chip. The selected clip's diamonds now include effect and mask keyframes. (Tapping the chip to open the Effects tool is left for later: it needs a hit zone in the gesture code.)
3. **A quicker catalogue.** A "Recently used" group first (the last six effects this device added; device-local like presets), descriptions on one line (the whole text is still searched and is the tooltip), two columns in a panel at least 440 px wide.
4. **Empty states and order.** No Presets block on a clip with no effects and no presets; when it shows with none saved it says what a preset does ("Save this clip's effects as a preset to put the same stack on another clip in one tap."). The Colour tab shows Looks first, then the colour tools, then My looks.

![after, 1280x800](img/r-after-stack-1280x800.png) ![after, picker at 360x640](img/r-after-picker-360x640.png)

Full before/after sets at 360x640, 768x1024, 1024x768 and 1280x800 are attached to the PR.

## Left as ledger rows
FD4-14 / FP4-11 / FT4-17 (a second import goes to the bin, putting it above a clip is 5 steps: a flow change), FP4-8 (multi-select is two levels down; its sheet covers the timeline), FP4-12 (the timeline re-zooms when the sheet opens), FP4-14 (small preview on small phones with the sheet open), FT4-15 (three tab stops per value), FD4-18 (rename presets, preset thumbnails), FP4-10 second half (built-in presets need content), FD4-16, FD4-17, FD4-19, and the fx chip as a tap target.
