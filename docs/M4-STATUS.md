# M4 "Look" exit status

Written 2026-12-06 (IST) against `m4` after the final fix PRs #416 and #417. Shape copied from [M3-STATUS.md](M3-STATUS.md). Legend: **done** (merged in `m4` with a test), **moved** (to a later milestone, with who decided), **field validation** (needs the owner's devices, does not block the engineering exit). "Container" numbers come from a cloud container with software rendering (SwiftShader, llvmpipe): not device proofs. The ledger with every row and its source is [docs/m4/LEDGER.md](m4/LEDGER.md).

**Verdict: the engineering exit is met, with two items waiting on the owner's devices (PERF numbers, W2-6).** Effects, transitions, looks, colour, LUTs, blend modes, masks, adjustment layers, nested clips, speed ramps, scopes and transparent WebM export are built, with golden frames within 2/255 on four backends. Schema ends at 22 and ABI at 19 (one bump per lane, each with a migration test and fixture).

## 1. Exit criteria (docs/m4/LEDGER.md kickoff)
| Criterion | Status | Evidence |
|---|---|---|
| **GOLD** every built-in effect, look and transition within 2/255 on WebGPU, WebGL2 and native wgpu in CI | **met** | `cargo test -p app-render --test fx_golden` (Vulkan, GL) and `tests/smoke/fx-golden.spec.ts` (WebGL2, WebGPU) share the PNGs; a built-in without a scene fails the test (ADR 0022). Known: native llvmpipe is the outlier by up to 7/255 on saturation-raising scenes (W2-6: gentler golden values, amendment 2); rotated high-contrast pictures can differ about 3/255 across GPUs (blend goldens avoid rotation) |
| **PERF** 4 stacked effects at 1080p: 60 fps laptop, 30 fps Galaxy S24 | **phone met; laptop field validation** | One-click Effects check on `/diagnostics` (#397, #402 with two masks; steps in docs/features/effects-check.md). Galaxy (Xclipse 940, Chrome 158, WebGL2), 2026-12-11: 58 fps (p95 16.8 ms), with two masks 59.4 fps; GOLD WebGL2 113/113 within 2/255 (worst 2), WebGPU skipped (Chrome gives no adapter on this GPU) after #422 and #424 (ADR 0022 amendment 4). Laptop run still to do |
| **FTU** import, add a transition, a look and a colour tweak, export < 3 min at desktop and phone sizes | **met** | `tests/smoke/ftu*.spec.ts` (#407) |
| **A11Y** keyboard-only smoke on every new M4 flow | **met** | `keyboard-effects.spec.ts` and friends (#407, #413: nested clips and adjustment layers); axe serious/critical = 0 on each new panel |
| **UX bar** no P0/P1, baseline and final | **met** | baseline [journeys.md](m4/journeys.md): 0 P0, 12 P1 (7 themes), all fixed in #400, #401, #416, #417. Final [journeys-final.md](m4/journeys-final.md): 0 P0, 1 P1 (FT5-1 transition Duration/Ease sliders at 1024x768), fixed in #416 and #417. Re-check of the phone and tablet journeys after those layout changes (#419, [journeys-recheck.md](m4/journeys-recheck.md)): 0 P0, 0 P1. FH3-1 (typing into transition Duration gave the wrong number) and FH3-2 (phone scopes Move button) fixed in #420 |

## 2. M4 backlog (ledger rows)
| Item | Status | PR |
|---|---|---|
| S-EF effect format EF-20 + golden harness (ADR 0022 accepted) | done | #378, format 1.1 #387 |
| T1-01/T1-02 effects on clips, keyframes, presets | done | #382, #383, #385 |
| T1-03/T1-04 colour tools, 20 looks, My looks | done | #380, #386, #390 |
| T1-03b curves, W2-5 saved-look strength | done | #390 |
| T1-05 20 transitions, on the timeline across a cut | done | #381, #383, #400 |
| T1-06 blur, sharpen, glow, grain, mosaic | done | #390 |
| T1-07 blend modes, anti-aliased layer edges | done | #389, #396 |
| T1-08 LUT import | done | #389, #396 |
| T2-01 chroma key, T2-04 30 effects | done | #391, #401 |
| T2-02 masks | done | #398, #402 |
| T2-03 adjustment layers, nested clips | done | #404, #409, #413 |
| T2-05 scopes | done | #403, #417 |
| T2-06 transparent export | done (WebM alpha) | #405 |
| T3-03 speed ramps | done | #411 |
| UX-1..8 from the baseline audit, design round, final audit fixes | done | #400, #401, #408, #412, #416, #417 |
| Flaky specs fixed at their cause | done | #406, #415 |
| Re-check findings FH3-1, FH3-2 | done | #420 |

## 3. Moved (with who decided; the owner may overrule)
EF-06 stabilization and EF-07 tracking and mask track-with-object -> M6 (lead, 2026-12-06, ROADMAP + FEATURES edited, #410). ProRes 4444, alpha PNG/APNG/WebP and desktop transparent export -> later (ADR 0004 has no encoder; lead). RGB parade, LUT DOMAIN other than 0..1, remove-from-library, sound during speed ramps -> M5. CF-1 five lanes at 1280x800 and the M3 carry-ins (C-09, W1-04, S6-4, S6-6, C3-6, C3-8, C3-9) -> M5 polish (lead). Text and shape number fields still apply on every keystroke, FH3-3..5 (P3) -> M5. The P2/P3 rows left in the final audit (FP5-3, FD5-1 check on a device, FD5-3, FP5-7, FD5-5, FD5-7, the P3s) -> M5 polish.

## 4. Field validation (owner's devices; device run 2)
- **Effects check** on the Windows laptop (the Galaxy run passed on 2026-12-11, see PERF above): open `https://overcut-m4.vercel.app/diagnostics` (preview of draft PR #399, needs the Vercel sign-in), Run effects check, Copy, paste into the project chat. Settles PERF (including masks), W2-6 and the cost of the scopes' 1080p capture copy.
- Wipe across a cut on real footage (W1-2) and the native colour picker, spill suppression, real touch feel: eyes on a device.
- M3 device run 1 is still open (M3-STATUS section 4).

## 5. Open owner items
- Accept M4 (merge draft PR #399 `m4` -> `main`, merge method "merge").
- Process: PR #393 (lessons loop and `pr-state`) waits on the owner's choice; `process:` issue #392 (CI waiting rule); #344 (edit-during-play under CPU starvation).
- Optional: delete the stray remote branches (W1-3); the `v0.3.0` tag (recommended after device runs).
