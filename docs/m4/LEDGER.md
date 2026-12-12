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
| S-EF | Spike: effect format EF-20 (manifest + WGSL, WebGL2 fallback) and the golden-frame harness; ADR 0022 | ADR 0007, FEATURES EF-20 | fx | done #378 (ADR 0022 accepted by the lead; format 1, goldens within 2/255 on Vulkan, GL, WebGL2, WebGPU) |
| T1-01 | EF-20 effect/transition format + built-in pack loader | EF-20 | fx | done #382, #383 (schema 18, ABI 15; effects on clips and titles) |
| T1-02 | Keyframed effect params, stacking, reorder, presets | EF-21 | fx | done #382 (keyframes, presets) |
| T1-03 | Colour tools (linear-light pipeline) | EF-03 | fx | done #380, #386 (Colour panel; no per-family luminance in the mixer because of the 16-parameter limit); curves -> wave 2 (T1-03b, needs format 1.1) |
| T1-04 | Looks (starter pack 20), save own | EF-01 | fx | done #386 (20 looks, My looks; a saved look has no strength slider: W2-5) |
| T1-05 | Transitions (starter pack 20) | TL-18 | fx | done #381 (20 transitions, grouped picker), #383 (on the timeline: overlap and across a cut) |
| T1-06 | Blur, sharpen, vignette, grain, glow, mosaic | EF-04 | fx | done #390 (blur, sharpen, glow, grain, mosaic, vignette via format 1.1 passes) |
| T1-07 | Blend modes | TL-15 | render | done #389 (schema 19), #396 (blend shader, anti-aliased layer edges) |
| T1-08 | LUT import (.cube/.3dl) | EF-02 | fx | done #389, #396 (.cube/.3dl import; DOMAIN other than 0..1 refused, no remove-from-library: M5 rows) |
| T2-01 | Chroma key with spill suppression | EF-05 | fx | done #391 (chroma key + spill); eyedropper and a default that keys pure green #401 |
| T2-02 | Masks (no track-with-object) | TL-16 | render | done #398 (schema 20, ABI 17), #402 (masked PERF run); track-with-object -> M6 with T3-02 |
| T2-03 | Nested clips, adjustment layers | TL-17 | model | done #404 (adjustment layers, nested engine, schema 21, ABI 18), #409 (make, open, return), #413 (keyboard specs) |
| T2-04 | Effects (starter pack 30) | EF-08 | fx | done #391 (30 effects with goldens) |
| T2-05 | Scopes: waveform, vectorscope, histogram | PV-04 | ui | done #403 (waveform, vectorscope, histogram; RGB parade not built -> M5), #417 (corner button) |
| T2-06 | Transparent export (WebM alpha; ProRes 4444 only if ADR 0004 allows) | EX-06 | export | done #405 (VP9 WebM alpha); ProRes 4444 and alpha PNG/APNG/WebP and desktop transparent export moved -> later (ADR 0004: no encoder; lead decision 2026-12-06) |
| T3-01 | Stabilization | EF-06 | fx | moved -> M6 (lead decision 2026-12-06: needs on-device feature tracking in the engine and a stored analysis per clip, fits M6 Smart; the M4 exit does not need it; owner may overrule) |
| T3-02 | Motion tracking, mask track-with-object | EF-07 | fx | moved -> M6 (lead decision 2026-12-06: needs on-device feature tracking in the engine and a stored analysis per clip, fits M6 Smart; the M4 exit does not need it; owner may overrule) |
| T3-03 | Speed ramps with bezier curves | TL-11 | timeline | done #411 (speed ramps, schema 22, ABI 19; sound is muted on ramped clips: M5 row) |
| W1-1 | Multi-clip selection for effects; category-grouped effect picker | lane A report | ui | done #385 |
| W1-2 | Eye check: wipe across a cut on real footage (tests only so far), at 360x640 and 1280x800 | lane A report | ui | field validation (wipe across a cut on real footage: device run) |
| W1-3 | Stray remote branch claude/cut-transitions (could not be deleted from a session) | lane A report | - | owner (stray remote branches claude/cut-transitions, claude/colour-panel, claude/scopes, claude/m4-lane-e-blend, beta-label: sessions cannot delete them) |
| T1-03b | Curves (RGB + luma) on the data texture | lane C report | fx | done #390 (curves run from 16 float params, keyframable, no data texture) |
| W2-5 | Saved looks get a strength slider | lane C report | ui | done #390 |
| W2-6 | Goldens for saturation-raising effects use gentler values (3-8/255 in dark channels across backends); look into the cause | lane C report | fx | field validation (native llvmpipe is the outlier by up to 7/255; ADR 0022 amendment 2; the Effects check on the owner GPU settles it) |
| W1-4 | Second stray remote branch claude/colour-panel (and claude/cut-transitions) cannot be deleted from a session | lane C report | - | owner (see W1-3) |
| UX-1 | T-1 transition across a cut on plain clips silently does nothing (no footage past the cut): hold the edge frame, or tell the user why | docs/m4/journeys.md FD4-2/FP4-1/FT4-5 | ui+timeline | done #400 |
| UX-2 | T-2 effects, transitions, looks cannot be found (no rail/strip entry, no palette commands, no empty-state hint) | FD4-1/FP4-2/FT4-4, FD4-5 (effect search) | ui | done #400, #412, #416 |
| UX-3 | T-4 tablet: transition picker clipped at 1024x768; Edit sheet slit at 768x1024; T-5 phone Edit sheet peek too small | FT4-2, FT4-3, FP4-3 | ui | done #400, #417 |
| UX-4 | T-3 effect sliders 23 px wide at 1024/1280 | FT4-1/FD4-7 | ui | done #401 |
| UX-5 | T-6 keyboard focus drops after adding an effect/look/preset/chroma key (78 Tabs back); 23 key presses to reach the panel | FT4-6 | ui | done #401 |
| UX-6 | T-7 chroma key: eyedropper, a default that fully keys pure green, label for the overlay/PiP icon | FD4-3/FT4-12/FP4-9 | fx+ui | done #401 |
| UX-7 | Copy/paste effects between clips; preset apply appends twice; mark at a cut with a transition; look thumbnails; Colour and looks section stays open per clip | FD4-12/FT4-11, FD4-11, FD4-8/FT4-7/FP4-4, FD4-10/FP4-5 | ui | done #401, #412 |
| UX-8 | Remaining P2/P3 of docs/m4/journeys-*.md | persona files | ui | done #408, #412, #416, #417; the rest in docs/m4/journeys-final.md rows, moved -> M5 polish (FP5-3, FD5-1 check on a device, FD5-3, FP5-7, FD5-5, FD5-7, the P3s; lead decision 2026-12-06, owner may overrule) |
| UX-9 | Owner: "full uiux pass on m4 ... anything problematic gets a rethink" (2026-12-11): one home for effects/transition/colour/masks, reveal the edit, applied first, one value row, scopes docked | docs/m4/ux-rethink.md | ui | done (this PR): closes FD5-1, FD5-2, FD5-4, FD5-6, FD5-11, FP5-1, FP5-3, FP5-4, FP5-5, FP5-6, FP5-11, FH3-2, FH3-3, FH3-5 |
| G-01 | Plan text: M4 ships a starter pack; the 40/60/50 counts are reached by 1.0 | kickoff | docs | done (plan text in docs/ROADMAP.md: starter packs: 20 transitions, 30 effects, 20 looks; 40/60/50 by 1.0) |
| CF-1 | FD-5 five lanes at 1280x800 (earlier attempt broke ux-r15-c and export-parity) | M3 | ui | moved -> M5 polish (lead decision 2026-12-06: lanes stay 60 px per ux-decisions.md, five lanes scroll at 1280x800; owner may overrule) |
| CF-2 | C-09, W1-04, S6-4, S6-6, C3-6, C3-8, C3-9, M3 P3 polish set | M3-STATUS section 3 | various | moved -> M5 (C-09, W1-04, S6-4, S6-6, C3-6, C3-8, C3-9 and the M3 P3 set: none needs M4 work; lead decision 2026-12-06, owner may overrule) |
| P-1 | Process requests #344, #359, #314 | process | - | not an M4 worker's job |

## Lead handoff
**Updated 2026-12-05 IST** (lead 3). Done: wave 1, #387, #390, #391, #389 (schema 19), baseline audit #394 (0 P0, 12 P1 -> themes UX-1..7). Running: lane E (blend shader, AA edges, LUT UI), lane G (Effects check on device). Next: lane I (UX-1..3, Opus high) now; lane J (UX-4..7) when G merges; then masks (T2-02, schema 20) after E, nested/adjustment (T2-03), scopes (T2-05), transparent export (T2-06). Owner asks open: none (device steps follow lane G). Owner-only: `v0.3.0` tag, device run 1, delete stray branches W1-3/W1-4 (claude/cut-transitions, claude/colour-panel).

### Lane P (UX-8 polish round, 2026-12-06)
Fixed: FD4-15 (effect name no longer cut at the 1280 rail panel), FT4-9 (announcements for on/off, remove, transition chosen, preset saved), FT4-10 (Alt chords work from a select), FD4-13 (second Strength slider names the look). Already fixed by lanes I/J (checked on m4): FT4-13 (no overlap at 768), FP4-15, FT4-16, FT4-14/FP4-13 effect rows (44 px boxes), UX-5/6/7 rows.
| ID | What | Why not done | Lane | Status |
|---|---|---|---|---|
| CF-1 | five lanes at 1280x800 | needs smaller lanes or Details spanning both rows: owner decision (timeline-view.md) | ui | moved -> M5 polish (see CF-1 above) |
| FD4-6, FP4-7, FP4-8, FP4-10, FD4-14, FD4-16..19, FP4-11/12/14, FT4-15, FT4-17 | larger layout/flow rows | not cheap; need design or model work | ui | FD4-6, FP4-7, FP4-10 (empty state), timeline marks for effects/masks/keys, Colour order (FP4-5): done in lane R (docs/m4/design-round.md); the rest stay open, listed there |

## Exit (2026-12-06 IST)
Final audit #414, re-check #419 (0 P0, 0 P1), FH3-1/FH3-2 fixed #420; FH3-3..5 and the text/shape number-field commit behaviour -> M5 polish (lead decision, owner may overrule). Exit claim in docs/M4-STATUS.md. Owner: accept M4 (merge draft PR #399, merge method "merge"), device run 2 (Effects check), stray branches, `v0.3.0` tag.
