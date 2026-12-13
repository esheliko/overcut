# Effects check (M4 lane G: PERF and the W2-6 question)

**Purpose.** One click on a real device answers two things: does the stack of four effects at 1080p play at the bar (PERF), and do the built-in golden scenes come out within 2/255 of the shared PNGs on this GPU (GOLD). The second settles W2-6 (ADR 0022 amendment 2): the goldens are native Vulkan pictures, and native llvmpipe was off by up to 7/255 on saturation scenes. If a real GPU, WebGPU and WebGL2 both, stays within 2/255, llvmpipe is the outlier.

**Owner steps (3 lines).**
1. On the Windows laptop and on the Galaxy S24 open the deployed app's `/diagnostics` in Chrome, keep the tab in front, and press **Run effects check** (about 25 s).
2. Press **Copy** (or select the text box and copy), then paste the whole text into the project chat; do this on both devices.
3. Nothing else: no files, no account; the check reads only the app's own files.

**Behaviour** (`apps/web/src/diagnostics/FxCheck.tsx`, logic `fxCheck.ts`, runs `fxRun.ts`).
- PERF: a generated 1080p picture with `overcut.blur-gaussian`, `overcut.colour-exposure`, `overcut.vignette`, `overcut.glow` (their defaults except a small blur and +0.3 stops), drawn through the production compositor into a canvas on every display frame for 10 s after a short warm-up. Reported: fps, frame time p50, p95 and max, dropped frames (more than 1.5 x the median frame), CPU submit p95, GPU errors, backend, adapter. Pass when no GPU errors and fps >= 95 % of 60 (laptop) or 30 (phone, chosen by `pointer: coarse`). The tab must stay visible: a hidden tab gets no display frames.
- PERF-MASKS (T2-02): right after, the same stack for 5 s with two masks added after the effects, as `evaluate` would write them (`overcut.mask-shape` ellipse, feather 8 %, rotated 15 degrees, then `overcut.mask-polygon`, a five-corner outline, feather 3 %). Reported as its own `PERF-MASKS` line and row with the same bar, plus how much of the fps and p95 the masks cost, so the owner sees what masks add on this GPU.
- GOLD: every scene of every effect folder (`crates/fx/effects/*/golden.json`, the same `run` as `tests/smoke/fx-golden.spec.ts`) on WebGPU and on WebGL2 (WebGPU is reported as skipped with a reason when the device has no adapter for it), max per-channel difference to the PNG in each folder. Pass when every scene is <= 2/255. A browser with WebGPU but no adapter for this GPU (Chrome on some phones) gets **skipped** for that row, not fail: nothing was compared. The goldens ship as files in the build (not inlined: `assetsInlineLimit` leaves `crates/` assets as files so the CSP lets them load) and are read only on click.
- Report (plain text): one `PERF` line, one `GOLD` line per backend naming the worst scene and any scene over 2/255, device cores, WebGPU presence and user agent.
- CI (SwiftShader, `tests/smoke/fx-check.spec.ts`, `?e2e` makes the run 2 s): only that it completes, covers all scenes on WebGL2, has no GPU errors, and writes a report. Numbers there say nothing about a real GPU.

**Edge cases.** No WebGPU, or no WebGPU adapter on this device: that GOLD row is skipped ("GOLD webgpu skip: ..."), PERF runs on WebGL2. A WebGPU run that started and then failed still fails. A tab put in the background mid-run gives few frames and a fail. Cancel stops the run and shows "Cancelled".

**Not covered.** Transitions are in the golden scenes but not in the PERF stack. Memory and power are not measured. Pass/fail bars are the M4 exit numbers; the decision about W2-6 is the lead's after the pasted results.
