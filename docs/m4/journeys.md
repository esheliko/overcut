# M4 journeys: baseline audit (lane H)

Run 2026-12-05 (IST) against `m4` at `99a1e0d` (effects, transitions, colour tools, looks, curves, blur/sharpen/glow/grain/mosaic, chroma key and the 30-effect pack all merged), built locally and served with `vite preview`. Three Sonnet auditors, r16 method (`docs/m2/ux-r16-brief.md`). **Container numbers**: no GPU (software WebGL), software decode, emulated devices, so frame rates and step times are pessimistic. Media: two 1080p30 clips with sound, a green-screen clip, an MP3 (all synthetic). Nothing was fixed; the lead turns the rows below into ledger rows.

| Persona | File | P0 | P1 | P2 | P3 |
|---|---|---|---|---|---|
| Desktop power user, 1280x800 (E1-E7) | [journeys-desktop.md](journeys-desktop.md) | 0 | 3 | 11 | 5 |
| Phone thumbs, 390x844 (+360, 320, 4x CPU) | [journeys-phone.md](journeys-phone.md) | 0 | 3 | 6 | 6 |
| Tablet 1024x768 / 768x1024 and keyboard-only at 1280x800 | [journeys-tablet-keyboard.md](journeys-tablet-keyboard.md) | 0 | 6 | 7 | 4 |

Totals before merging duplicates: P0 0, P1 12, P2 24, P3 15. After merging the same finding seen by several auditors, the P1s are the six themes below. Screenshots are in `img/` (`base-d-*`, `base-p-*`, `base-t-*`).

## What works
No P0: nothing loses data and every journey can finish except the transition one (T-1). Chroma key works on defaults on a phone, four stacked effects played without visible lag, looks and presets apply, there were no console errors on the phone or the keyboard runs, axe found 0 violations on the effects panel and the transition picker, every keyboard stop has a focus ring, and there is no horizontal overflow at 320 or 360 px.

## The P1 themes (each finding is a row in the persona files)
| Theme | Rows | In one line |
|---|---|---|
| T-1 Transition does nothing | FD4-2, FP4-1, FT4-5 | On two plain imported clips there is no footage past the cut, so a transition silently is not stored (grey line only). The most common first try fails with no feedback. |
| T-2 Effects cannot be found | FD4-1, FP4-2, FT4-4 | No rail tab or bottom-strip entry for Effects, Transitions or Looks, nothing in the palette (20 queries, 0 hits), no empty-state hint. The way in is: select a clip, open Details/Edit, scroll to a collapsed Effects heading (about three sheet heights down on a phone). |
| T-3 Sliders unusable | FT4-1 (FD4-7) | Effect sliders are 23 px wide at 1024 and 1280: a 60 px drag moves 60 to 100. |
| T-4 Tablet layouts | FT4-2, FT4-3 | At 1024x768 the transition picker is clipped by the Details column; at 768x1024 the Edit sheet leaves a 130 px scroll slit. |
| T-5 Phone sheet at peek | FP4-3 | About 115 px visible, so parameter names scroll away and a slider shows with no label (the preview does stay visible). |
| T-6 Keyboard focus | FT4-6 | After adding an effect, a look, a preset or Chroma key, focus drops to the page start: 78 Tab presses back to the slider. Reaching the effects panel at all takes about 23 key presses. |
| T-7 Chroma key start | FD4-3 | No eyedropper, and the default key colour only half-keys a pure green screen (58 % still opaque). |

## Three slowest steps (container, software GPU)
1. Desktop E4: open Effects, Add effect, pick Chroma key: 2.2 s (3 clicks, a scroll through 63 entries; the pick alone about 1 s).
2. Keyboard: getting back to a new effect's slider: 78 Tab presses (focus loss, T-6). Time-wise, picking any effect costs 0.7 to 1.1 s on first shader compile.
3. Phone: "select clip 2 and apply my look": 1.9 s and 4 taps plus a scroll; the Colour and looks section closes again for each clip (also desktop E3, 1.7 s). At 4x CPU the transition duration drag was 1.1 s against 0.8 s, the largest slowdown, and no step failed.
Time is not the main cost: gestures, key presses and scrolling are.

## Where a first-time user would not find the controls
- **Rail / bottom strip, nothing selected**: Media, Audio, Text, Captions, Voice-over, Overlay, Split, Canvas, Edit. No Effects, Filters or Transitions; "Edit" is named for position, not content.
- **Details with nothing selected** says "Click a clip... to change its position, size, speed and more": effects are not mentioned.
- **Palette (Ctrl+K)**: no command for effects, transition, look, blur or chroma.
- **Details at 1280x800** is a ~350 px scroll area: Effects is a collapsed heading below the fold; Transition in sits in the second clip's panel; looks are in a closed "Colour and looks" section that closes again per clip.
- **Transition on the first clip** shows "Transition in" with a note about tracks above, which reads as the way to transition but is not.
- **The timeline** shows no mark at a cut with a transition, no keyframes of effects, and nothing to click to edit a transition.
- **Chroma key** needs a second clip on a track above (the PiP icon has no label, only a tooltip) and a native colour picker.
- **Copy effects**: no copy/paste of effects; Ctrl+C copies the clip. Preset apply appends, so a clip gets its stack twice (FD4-11).

## Missing or not verifiable here
Spill suppression (the test clip had no spill), the native colour picker, real touch feel, a real GPU preview and frame rates, screen reader speech. These stay with the device run.

## Ledger-ready rows
Every P1 and P2 row is already in ledger format (`| ID | What | Source | Lane | open |`) at the end of each persona file: FD4-1..19, FP4-1..15, FT4-1..17. Suggested merges for the lead: FD4-2 = FP4-1 = FT4-5; FD4-1 = FP4-2 = FT4-4; FD4-12 = FT4-11 (copy effects); FD4-3 = FT4-12 = FP4-9 (chroma key start); FD4-5 = FT4-8 = FP4-7 (effect search); FD4-8 = FT4-7 = FP4-4 (no mark at the cut); FD4-10 = FP4-5 (look thumbnails); FD4-7 = FT4-1 (slider width).
