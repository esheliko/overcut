# M4 Look: ledger

The ONE list of open M4 items. Only the lead edits it. States: `open`, `proposed`, `in PR #n`, `done #n`, `moved -> M<x> (why, who decided)`.

## Kickoff decisions (owner, 2026-12-05 IST: "All as recommended" on the kickoff card)
1. **Exit (testable):** GOLD (golden-frame test for every built-in effect, look and transition on WebGPU, WebGL2 and native wgpu, max 2/255 per channel, in CI). PERF (4 stacked effects at 1080p: 60 fps Windows laptop, 30 fps Galaxy S24, one-click "Effects check" in /diagnostics; CI keeps a calibrated estimate). FTU (automated "import, add a transition, a look and a colour tweak, export" < 3 min at desktop and phone sizes). A11Y (keyboard-only smoke on every new M4 flow). UX bar (`docs/m4/journeys.md`: no P0/P1, baseline and final).
2. **Landing branch:** `m4`; worker PRs target it; one `m4` -> `main` PR at the exit.
3. **Device runs:** Windows laptop + Galaxy S24, once after the first effects wave and once at exit (M3 device run 1 rides along).
4. **Models for sessions (owner, 2026-12-05):** Sonnet 5.5 at medium effort by default; Opus 5.5 at high effort only for broad or loosely defined creative work (the lead, the effect-format design).
5. **M3 closed:** accepted; C-08 keeps the r16 rule; Beta label + version 0.3.0 merged (#376); the `v0.3.0` tag waits for the owner (recommended after device run 1).

## Items
| ID | What | Source | Lane | State |
|---|---|---|---|---|
| S-EF | Spike: effect format EF-20 (manifest + WGSL, WebGL2 fallback) and the golden-frame harness; ADR 0022 | ADR 0007, FEATURES EF-20 | fx | in PR (ADR 0022 proposed: format 1, 3 built-ins, goldens on Vulkan/GL/WebGL2/WebGPU at 2/255) |
| T1-01 | EF-20 effect/transition format + built-in pack loader | EF-20 | fx | open |
| T1-02 | Keyframed effect params, stacking, reorder, presets | EF-21 | fx | open |
| T1-03 | Colour tools (linear-light pipeline) | EF-03 | fx | open |
| T1-04 | Looks (starter pack 20), save own | EF-01 | fx | open |
| T1-05 | Transitions (starter pack 20) | TL-18 | fx | open |
| T1-06 | Blur, sharpen, vignette, grain, glow, mosaic | EF-04 | fx | open |
| T1-07 | Blend modes | TL-15 | render | open |
| T1-08 | LUT import (.cube/.3dl) | EF-02 | fx | open |
| T2-01 | Chroma key with spill suppression | EF-05 | fx | open |
| T2-02 | Masks (no track-with-object) | TL-16 | render | open |
| T2-03 | Nested clips, adjustment layers | TL-17 | model | open |
| T2-04 | Effects (starter pack 30) | EF-08 | fx | open |
| T2-05 | Scopes: waveform, vectorscope, histogram | PV-04 | ui | open |
| T2-06 | Transparent export (WebM alpha; ProRes 4444 only if ADR 0004 allows) | EX-06 | export | open |
| T3-01 | Stabilization | EF-06 | fx | open (moves to a later milestone if time runs out) |
| T3-02 | Motion tracking, mask track-with-object | EF-07 | fx | open (same) |
| T3-03 | Speed ramps with bezier curves | TL-11 | timeline | open (same) |
| G-01 | Plan text: M4 ships a starter pack; the 40/60/50 counts are reached by 1.0 | kickoff | docs | open |
| CF-1 | FD-5 five lanes at 1280x800 (earlier attempt broke ux-r15-c and export-parity) | M3 | ui | open |
| CF-2 | C-09, W1-04, S6-4, S6-6, C3-6, C3-8, C3-9, M3 P3 polish set | M3-STATUS section 3 | various | open (carried in from M3) |
| P-1 | Process requests #344, #359, #314 | process | - | not an M4 worker's job |

## Lead handoff
**Updated 2026-12-05 IST** (lead 3). `m4` branched from main at 29e8f51 (includes #376). Next: S-EF spike alone (Opus 5.5 high, it is open-ended design), then wave 1 with Sonnet 5.5 medium workers on disjoint files. Owner asks open: none. The tag `v0.3.0` and device run 1 are the owner's.
