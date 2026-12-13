# M4 journeys: final audit (lane H2)

Run 2026-12-06 against `m4` at `9b6e4d5` (adds masks, adjustment layers, nested clips, scopes, transparent WebM export, speed ramps, effects tool/discovery, lane R design round, lane P polish). Same method and media as the baseline ([journeys.md](journeys.md), lane H). Three Sonnet auditors, built app served with `vite preview`. **Container numbers**: software GL, software decode, so step times are pessimistic. Nothing was fixed. The transparent-WebM switch was checked on desktop (an exported file has real alpha, checked with ffmpeg) and only toggled on phone and tablet.

| Persona | File | New P0 | New P1 | New P2 | New P3 |
|---|---|---|---|---|---|
| Desktop 1280x800 | [journeys-final-desktop.md](journeys-final-desktop.md) | 0 | 0 | 5 | 3 |
| Phone 390x844 (+360, 320, 4x CPU) | [journeys-final-phone.md](journeys-final-phone.md) | 0 | 0 | 6 | 5 |
| Tablet 1024x768 / 768x1024 + keyboard-only | [journeys-final-tablet-keyboard.md](journeys-final-tablet-keyboard.md) | 0 | 1 | 4 | 8 |

Each file also carries the baseline rows still open (carried, with their old ID) as P2/P3 rows.

## Headline
- **P0: 0 before, 0 after. P1 (raw rows): 12 before, 1 after.** All three baseline P1 themes seen on desktop and phone (T-1 transition, T-2 discovery, T-3 sliders on desktop, T-5 phone sheet, T-7 chroma) are fixed. Keyboard focus (T-6) went from about 140 key presses to 27 to reach a new effect's slider; a remainder stays P2.
- **Baseline P1+P2 rows**: desktop 8 fixed, 5 changed, 1 not fixed (spill, the test clip cannot show it). Phone (FP4-1..10) 5 fixed, 4 changed, 1 not fixed (look thumbnails: text chips on phone). Tablet/keyboard (FT4-1..13) 9 fixed, 4 changed, 0 not fixed.
- **The one P1 still open: FT5-1.** Transition Duration and Ease sliders are 21 px wide at 1024x768 (41 px at 1280, none usable by touch) with no number field; a 10 px drag jumped 1.0 s to 0.1 s. It is the same family as the old T-3, now left only on the transition picker.
- All new journeys (mask, adjustment layer, nested make/open/return, speed ramp preset, scopes, alpha export switch, saved look strength, effect discovery, copy/paste effects, preset replace) complete on all personas, by keyboard too. axe: 0 violations on every new surface. No console errors beyond the carried FD4-17; no horizontal overflow at 320, 360, 390.

## Three slowest steps (container, software GL)
1. Phone: reaching transition Duration after picking a transition, about 4.5 s and 4 to 8 swipes (FP5-2: the card list stays open).
2. Make nested clip through the palette: 2.5 to 2.6 s on phone and desktop (palette only on phone, FP5-5).
3. Overlay icon plus pick the green screen on desktop, and clip select plus palette Paste effects: 2.1 s each; adding any effect 1.4 to 1.8 s (shader compile).

## Themes in the new rows (for the lead's ledger)
- Transition Duration/Ease slider width and no number field (FT5-1, FD5-11).
- New M4 tools are below the fold or palette-only: masks, speed ramps, make nested, copy/paste effects, no palette entries for mask/ramp (FD5-4, FP5-4/5/6/9, FT5-7/11).
- Scopes panel floats over the timeline (desktop, tablet) and over the whole Effects sheet (phone); may not refresh while paused (FD5-1/2, FP5-3, FT5-12).
- Transparent export: no checkerboard visible in the editor (FD5-3, FP5-7).
- Nested clip hides its sound on the parent timeline (FD5-5).
- Touch targets under 44 px (FT5-5, FP4-13), effect slider travel on phone (FP5-1), focus still drops after Save look/preset/Add mask (FT5-2), chroma eyedropper pointer-only (FT5-3), 768 portrait time readout and Fit button (FT5-4).
