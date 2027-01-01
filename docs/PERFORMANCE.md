# Performance

"Fast" is a requirement with numbers. Budgets are measured in CI where possible and on the device lab otherwise; a milestone cannot exit with a budget missed. Numbers are initial and are tuned by the S1-S8 spikes; changing one is a PR to this file with data.

## Reference devices (ADR 0013, accepted)
| Tier | Example | Used for |
|---|---|---|
| Low phone | Android, Snapdragon 6-series / 4 GB RAM, Chrome WebView. no physical device (owner decision): emulator (API 34, 4 GB, 720x1600) for function/memory; perf measured on the Galaxy S24 and scaled by SoC benchmark ratio (Helio G99 / Exynos 1280 class), numbers labelled "calibrated proxy" (ADR 0013) | floor for mobile budgets |
| Mid phone | iPhone 14 (owner's); high phone: Samsung Galaxy S24 (owner's) | typical mobile |
| Laptop | owner's Windows 10 laptop (assumed: i5 10th-gen class, integrated GPU, 8 GB) and Mac (assumed: M1, 8 GB) | desktop baseline |
| Desktop | discrete GPU, 16-32 GB; none yet, CI runners are "interim" | high-end, 4K |

## Budgets
| Area | Metric | Low phone | Mid phone | Laptop | Desktop |
|---|---|---|---|---|---|
| Startup | web: interactive after cached load | <= 2.5 s | <= 1.5 s | <= 1 s | <= 1 s |
| Startup | first-ever load, shell JS (gzip) | <= 250 KB | <= 250 KB | <= 250 KB | <= 250 KB |
| Startup | engine WASM download (gzip, lazy) | <= 2.5 MB | | | |
| Project | open 500-clip project | <= 1.5 s | <= 1 s | <= 0.5 s | <= 0.5 s |
| Preview | 1080p30, 3 video layers + 2 effects | 30 fps | 30-60 fps | 60 fps | 60 fps |
| Preview | 4K30, 1 layer (proxy allowed) | n/a | 30 fps | 30 fps | 60 fps |
| Scrub | first frame after seek (warm) | <= 120 ms | <= 80 ms | <= 50 ms | <= 33 ms |
| Timeline UI | pan/zoom, 1000 clips, 20 tracks | 30 fps | 60 fps | 60 fps | 60 fps |
| Editing op | apply op + patch UI, 5k clips | <= 8 ms | <= 4 ms | <= 2 ms | <= 1 ms |
| Input | pointer-to-visual response while dragging | <= 33 ms | <= 20 ms | <= 16 ms | <= 16 ms |
| Input | tap / click to the first paint of what it opens (a dialog, a menu, a sheet; Event Timing `duration`) | <= 150 ms | <= 100 ms | <= 100 ms | <= 100 ms |
| Export | 1080p30 H.264, real-time multiple | >= 0.7x | >= 1.5x | >= 3x | >= 5x (HW) |
| Export | 4K30 | n/a | >= 0.5x | >= 1.5x | >= 3x |
| Memory | 30 min 4K project (with proxies) | no OOM at 4 GB | | <= 3 GB | <= 4 GB |
| Battery | 10 min editing session | <= 8% drain on mid phone (indicative) | | | |
| Size | native install (no models) | <= 80 MB mobile | | <= 150 MB desktop | |

Interaction budget (M5P-55, M5 lane AH, 2026-12-14): the pro audit found Export the one control over 100 ms (128 ms laptop, 176 ms phone). The dialog asked
the browser's encoder about transparency again on every render; asked once per size now, opening Export measured in the container (headless Chromium,
software): phone 360x640 128-160 ms before, 64-88 ms after; 4x CPU slowdown 456-528 ms before, 168-280 ms after. To confirm on the S24.

## M1 exit criteria and where each is measured
| Exit criterion (ROADMAP M1) | Metric (`tests/perf/metrics.mjs`) | Budget | Measured today |
|---|---|---|---|
| 1080p preview 60 fps on the reference laptop | `device.decode_fps`, `device.fill_layers_at_60fps` (+ `preview.fps`) | decode >= 60 fps, >= 3 layers at 60 fps | **container only** (software decode, 320x180 clip): trend. Windows laptop: decode 720 fps, 11 layers at 60 fps (pass); `/diagnostics` has no end-to-end preview test, so 60 fps preview itself is still unproven on a device; Mac pending |
| Export >= 1x realtime on the reference phone browser | `export.speed_x` | low phone >= 0.7x, mid >= 1.5x | **container only**: 1080p30 5 s synthetic project, H.264 via software WebCodecs, about 0.16x, which says nothing about a phone with a hardware encoder. Phone numbers need an in-app export on the S24 and iPhone 14 (not in `/diagnostics` yet) |
| Activation test (import, trim, export) < 90 s | not automated | 90 s | **manual** (a person with a stopwatch on a first-time user, script in [ACTIVATION-TEST.md](ACTIVATION-TEST.md)); no harness number |
| Startup | `startup.warm_ms`, `startup.cold_ms`, `size.*` | table above | **container** (headless Chromium, no throttle): trend; sizes are exact |
| Budgets measured in CI | `npm run perf` + `perf:compare` | warn +10%, fail +25% | the CI job is requested separately (`process: perf job`), not wired yet |

## M2.1 exit criteria E3 and E4 (docs/features/vfr-drift.md "Device run", ADR 0017)
| Exit criterion | Metric (`tests/perf/metrics.mjs`) | Bar | Measured today |
|---|---|---|---|
| **E3** 30 min 4K edits smoothly with proxies | `e3.dropped_pct`, `e3.scrub_first_p50_ms`, `e3.op_latency_p95_ms`, `e3.peak_js_heap_mb` (+ process total read in the OS task manager), `e3.late_p95_ms` | dropped < 1 %, scrub first picture <= 50 ms (laptop), drag/op <= 16 ms, memory <= 3 GB laptop, no OOM at 4 GB low phone | **not yet**: on the device, open `/diagnostics` and press **Heavy-media check (E3)** (in-app, nothing to install: the 4K clip is made on the device, the project built through the edit ops, pass/fail against these bars, copyable report). Alternative: `node tests/perf/e3.mjs --channel chrome` (project generated at run time: 30 min, 3840x2160, GOP 60 + B-frames, overlay, sound). The Windows laptop and Galaxy S24 runs are the owner's |
| **E4** A/V drift < 1 frame over 2 h | export: `cargo test -p app-export` (every frame of 2 h, exact); preview: `tests/unit/drift-e4.test.ts` (real player, virtual clock); device: `e4.drift_max_frames`, `e4.drift_p99_frames` | max < 1 frame (33.3 ms at 30 fps) | export: within half a sample at every frame (pass, by construction). Preview, virtual clock, 2 h: max 0.2 frame, p99 0.2 (pass; a 1-frame injected drift is detected). Container browser, 30 s, software decode: max 1.5 frames, all frame lateness (trend; `preview.drift_*` in `npm run perf`). **Device 2 h run: pending** (`node tests/perf/e3.mjs --e4 --channel chrome`) |

## Editing while playing (T2-07, PV-06, M2-029; `tests/smoke/edit-during-play.spec.ts`, measured 2026-12-01 in the container, headless Chromium, software decode)
A 20-track project (4 video tracks with overlays, 16 audio tracks, 3 clips each, 9 s) plays while three edits land 0.7 s apart (move a clip later, as a timeline drag commits it; ripple-trim a clip; move it back). Decoders are paced to 30 pictures/s (`decode-pace`), so the numbers do not depend on the runner's speed. Sound is measured on the Web Audio output itself (every scheduled chunk and stop), not only the player's counter.
Before = #299 (3 runs) and a re-run on main 58c54b5 (3 runs, desktop); after = A-02 (M2.1 wave 6), 10 runs (desktop and phone, `--repeat-each=5`).
| Metric | Bar | Before | After (A-02) |
|---|---|---|---|
| **Hole in the sound per edit** | 0 (asserted) | **90-200 ms per edit (FAIL)**: `Player.reconfigure` paused and played again; not counted as an underrun | **0 holes in 30 edits (pass)**: the clock keeps running, the new sound is swapped in at the next 200 ms chunk boundary >= 150 ms ahead, 5 ms crossfade (docs/features/preview.md "Editing while playing") |
| Audio underruns (player counter, #287; now also counts a non-contiguous chunk and a stop-restart while playing) | 0 | 0 (the hole was not counted) | 0 (pass, asserted) |
| Edits swapped in without a restart (`audioSwaps`) | 3 of 3 (asserted) | 0 | 3 of 3 |
| Holes in the sound away from an edit | none | none | none (pass, asserted) |
| Presented-frame lateness p95 | <= 1 frame (33.3 ms) | 17-23 ms; 6-10 of ~80 frames dropped | 10-26 ms (pass, asserted); 0-4 of ~94 frames dropped (no pause: more frames presented) |
| Edit apply time (store, while playing) | <= 16 ms (drag/op) | 2-23 ms | 2-17 ms (store side, unchanged by A-02) |
| Time from an edit to hearing it | none set | ~0.1-0.2 s (the restart) | 0.15-0.35 s (next chunk boundary past the 150 ms swap lead) |

## Phone clip playback (PH-01, 2026-12-02; `tests/smoke/phone-clip-play.spec.ts`)
Owner, Galaxy S24, Chrome 158: "android phone preview play is super slow and janky for a normal phone-shot short video"; in-app E3 check the same day:
414 presented / 148 dropped in 40 s (26 %), late p95 37 ms, ladder **"light (down 5, up 2)"**, source "original (no lighter copy)". M2 (2026-11-27)
played 3 stacked 1080p30 layers at 26.6 fps on the same phone, so one phone clip should be smooth.

**Root cause (M2.1 quality ladder, #287 / #292 / #306).** The ladder stepped down whenever half-second windows went bad, including when no lower
rung could help: frames skipped so the sound could be mixed (`yieldedToAudio`), or a decoder slower than the clip with no lighter copy and no scrub
strip. Its rungs `half` and `light` then resized **every decoded picture** (`createImageBitmap` with `resizeWidth`) before the compositor. For a
GPU-backed `VideoFrame` handed to WebGL as it is (the S24's `frame` upload path) that is pure extra work, a GPU copy or readback per frame on
Android, so the lower rungs made playback slower, the windows stayed bad, and the ladder sank to `light` and stayed (kept between plays).
The container reproduces the S24's exact ladder signature ("light, down 5, up 2") with a decoder paced below a 60 fps clip's rate.

**Bisect by measurement** (container, headless Chromium, Pixel 7 emulation, **4x CPU throttle**, software decode, upload path `frame`, lighter copies
off as on the S24, 10 s plays, 2 runs each; `decode-pace` 12 ms = an S24-like budget of ~80 1080p pictures/s, from M2's 3 x 1080p30 at 26.6 fps). M2 =
02b19f4 (the commit before #276) with the `decode-pace` hook ported; decode, feed and upload code are otherwise unchanged in M2.1 (`git diff`), and
main-thread long tasks were 0-1 per play in every build, so the regression is the ladder's per-frame work, which the container measures as counts
(the readback cost itself is device-only).

| Clip, decoder pace | M2: dropped, late p95, stalls | M2.1 main before: dropped (for sound), late p95, rung, stalls | After (PH-01): dropped (for sound), late p95, rung, resized pictures |
|---|---|---|---|
| 1080x1920 (rot 90) 30 fps VFR GOP 30, 12 ms | 16-24, 49-51 ms, 0 | 20-22 (20-21), 46-50 ms, down 2-3 to `half` | 9 (16-18 not drawn for sound), 38-44 ms, `full` (0 downs), 0 |
| same, 25 ms (decoder a little slow) | 7-9, 45-46 ms, 256-261 | 3-5, 32-41 ms, `light` (down 4-6), 52-107 | 4-12, 42-47 ms, `light` with strip pictures (the strip exists here), 0 |
| 1920x1080 rot 90 = portrait, 60 fps VFR, 22 ms (decoder slower than the clip) | not run | 0-3, 16-29 ms, **`light` (down 5, up 2)**, 285-288 of ~294 | with a strip: same rungs, strip pictures, 0 resized; without (smoke fixture): `full`, 0 resized, copy queued (`decode-cost`) |

**Fix**: (1) a smaller picture is made only where it is cheaper (`scaledPicturesHelp`: the CPU upload path, where pixels are copied anyway);
(2) the ladder steps down only when a lower rung can make the playback lighter (a lighter copy's segments, a smaller picture on the CPU path, or
scrub-strip pictures), and otherwise stays on (or returns to) `full`; (3) frames skipped for the sound no longer count as picture drops;
(4) **proxy by measured decode cost**: 4 windows in a row with most pictures late and no lighter source report the clip (`onSlowDecode`), and an Auto
item the resolution and estimate rules skipped gets its lighter copy (reason `decode-cost`), built while paused as usual.
**Smoke (deterministic, counts only)**: the phone fixture (`phone-portrait60.mp4`, portrait by rotation, 60 fps VFR) with the decoder paced to 45 of
60 pictures/s and the `frame` upload path: most draws late (the decoder really is too slow), 0 ladder downs, rung `full`, 0 resized pictures, 0 light
pictures, 0 sound holes, copy queued for `decode-cost`. The old ladder fails it (3 downs). **Owner re-check on the S24**: same clip, play 10 s: the
"Lighter preview" chip should not appear; `/diagnostics` E3 line should not show `light`. If the decoder itself is too slow for the clip (4K, 60 fps),
the first play now queues a lighter copy; pause until the copy ring completes, then play again.

## Real-device results (from `/diagnostics`, 2026-11-23; files in `tests/perf/devices/`)
| Metric | Budget (laptop / mid) | Windows laptop (UHD 630, Chrome 157; 12 cores, 32 GB: **not** the assumed i5 8 GB) | Galaxy S24 (Xclipse 940, Chrome 157) |
|---|---|---|---|
| 1080p H.264 decode | >= 60 fps | 720 fps (pass) | 234 fps (pass) |
| Random seek p50, GOP 30 | <= 50 / 80 ms | 37.6 ms (pass) | 58.5 ms (pass) |
| Random seek p95, GOP 150 | no budget | 201.7 ms | 376.2 ms |
| Full-HD layers at 60 fps | >= 3 | 11 (pass) | not measured: no WebGPU in this Chrome |
| VideoFrame to GPU, best path p50 | no budget | 5.9 ms (copy; direct import 22.8 ms is slower here) | not measured (no WebGPU) |

Findings: seek on long-GOP media is the weak spot on both (200-380 ms p95 against a 50-80 ms scrub budget for GOP 30), so proxies or a keyframe cache matter for long-GOP sources. The S24's Chrome exposes no WebGPU, so the compositor needs its WebGL2 path there (WebGL2 is available). The Mac and the iPhone 14 are not measured yet.

### Low-end Android (Galaxy A15-class), calibrated proxy

**Calibrated proxy, not a measurement** (ADR 0013; file `tests/perf/devices/galaxy-a15-proxy.json`). Galaxy S24 report scaled with `npm run perf:device -- --tier low --name galaxy-a15-proxy --proxy-ratio 3.333`. Target: Galaxy A15 (MediaTek Helio G99, Mali-G57 MC2, 4 GB) vs Galaxy S24 (Exynos 2400, Xclipse 940). **Ratios are conservative estimates to verify** against published figures (not yet cited): CPU about 0.30 (Geekbench 6 multi-core class), GPU about 0.15. The tool takes one slowdown factor, so every metric below uses the CPU one (1 / 0.30 = 3.333: times x 3.333, rates / 3.333). The GPU ratio (0.15, slowdown 6.7) applies to the fill-rate and upload metrics, which have no S24 number (no WebGPU), so none is produced. Hardware decode speed does not really scale with CPU, so the decode figure is a pessimistic bound.

| Metric | Budget (low) | Calibrated proxy |
|---|---|---|
| 1080p H.264 decode | >= 30 fps | 70 fps (pass) |
| Random seek p50, GOP 30 | <= 120 ms | 195 ms (**fails**) |
| Random seek p95, GOP 150 | no budget | 1254 ms |

Update (seek decode change, `docs/features/preview.md`): the proxy numbers above are from before it and are **not re-derived**; the ratios are still estimates, and the change only helps streams with B-frames (about -25 % p50 on a container B-frame GOP-150 clip, ~0 on IPPP and GOP 30). Re-run `/diagnostics` on the S24 before claiming the low-tier budget.

Finding: scrubbing long-GOP media on a low phone misses budget on the proxy, so automatic proxies / a keyframe cache are required for low-tier devices.

**Scrub strip (done, `docs/features/preview.md` "Smooth scrubbing")**: clips the rule flags (estimated or measured seek p95 > 120 ms) get a background-built strip of small JPEGs, and the first picture of a scrub is the strip's picture of the exact frame (<= 1 frame off), so "first frame after seek <= 120 ms" is met by the strip while the exact frame still decodes in 200-380 ms (laptop/S24) or ~1.2 s (low proxy) and replaces it. The exact-frame time is unchanged by design (playback and export use the original). Container numbers on a 1280x720 GOP-150 fixture: stand-in distance p50/p95 12/83 -> 0/1 frames; exact frame ~95/175 ms before and after. **Not measured on a device**: re-run `/diagnostics` plus a real phone clip on the S24 before claiming the low-tier budget.

**Proxies (S10, `docs/adr/0016-proxies.md`, container, software, not a device)**: 4K30 45 Mbps GOP-150 source -> 720p/540p GOP-30 no-B H.264 proxy: transcode 2.3-2.6x realtime on 4 vCPU (0.7x on one), size 0.9-1.5% of the source (synthetic, optimistic; budgeted by bitrate cap), random seek p50/p95 28/58 ms (720p) and 9/25 ms (540p) against 2003/4473 ms on the original (single thread). Laptop (~25/33 ms) and low-tier proxy (~76/128 ms at 720p, ~49/79 ms at 540p) are **calibrated estimates** from the seek model, not measurements; transcode speed on the laptop is unverified. Resume after `kill -9`: byte-identical output, lost work one 4 s segment.

## Measurement status per metric and tier
`C` = measured in the container harness (trend number: shared Xeon CPU, software decode, no real GPU; compare only with a baseline from the same kind of machine). `D` = real-device number from `/diagnostics` (Windows laptop and Galaxy S24 so far, table above). `P` = calibrated proxy (S24 number scaled by the SoC benchmark ratio, ADR 0013; always labelled). `-` = not measured anywhere yet.

| Metric | Low phone | Mid phone (iPhone 14) | Laptop (i5 / M1) | Desktop |
|---|---|---|---|---|
| Startup, cached load | `C` | `-` | `C` | `C` |
| Shell JS gzip, engine WASM gzip | exact (build output) | | | |
| Open 500-clip project | `-` | `-` | `-` | `-` |
| Preview fps, dropped frames | `-` (decode: `P` from `D`) | `D` decode, fill rate | `D` decode, fill rate; `C` playback | `-` |
| Scrub, first frame after seek | `C`, `P` | `D` (random seek) | `D`, `C` | `-` |
| Timeline pan/zoom (1000 clips x 20 tracks) | `C` (4x throttle, dpr3 phone viewport) | `C` (4x throttle) | `C` (desktop) | `C` |
| Editing op, 5k clips (Rust) | `C` x CPU ratio only | `C` | `C` | `C` |
| Input, drag pointer-to-paint | `C` (throttled) | `C` (throttled) | `C` | `C` |
| Export 1080p30 speed | `-` | `-` | `-` | `-` |
| Memory, battery, native size | `-` | `-` | `-` | `-` |

The 4x CPU throttle approximates a phone but is not one; a throttled-container number never replaces a device number.

## How we measure
- **One command: `npm run perf`** (`tests/perf/run.mjs`) builds once, then runs everything headless and writes `tests/perf/perf-results.json` with the environment (CPU, cores, Node, browser, commit). Metrics and their budgets live in `tests/perf/metrics.mjs` (keep it in step with the tables above). `--no-build` reuses the last build; `--out <file>` writes elsewhere. About 2 minutes. Needs the Rust toolchain, the `wasm-bindgen` CLI and Playwright's Chromium (`PLAYWRIGHT_CHROMIUM_PATH` if it is installed elsewhere).
  - Timeline pan/zoom fps and drag input-to-paint at desktop, desktop 4x throttle, and phone 390x844 dpr3 4x throttle: `tests/perf/timeline-bench.mjs` (S8), reduced to the worst phase / worst drag p95.
  - Preview: 2 s of playback of `crates/media/tests/fixtures/flash_click.mp4` (presented fps, dropped frames, lateness p95); the 2 s window opens once playback is running (first frame advanced), and press-to-running start-up is reported separately as `startupMs` and 40 random seeks (scrub p50/p95), same method as `tests/smoke/preview.spec.ts`.
  - Export: 5 s 1080p30 synthetic project through the export harness (H.264 if the browser can encode it, else VP9); `export.speed_x` = video seconds per wall second.
  - Startup: cold (empty cache) and cached load until the engine badge says `(wasm)`. Sizes: gzip of the built shell JS/CSS, engine glue JS and the largest `.wasm`.
  - Rust: `cargo run --release -p app-timeline --example bench` (apply one op and evaluate one frame on 5000 clips, best of 5 rounds; no extra dependency).
- **Compare** (`npm run perf:compare -- [new.json] [baseline.json]`, defaults `perf-results.json` vs the checked-in `tests/perf/baseline.json`): prints the table, exits 1 at +25% worse, warns at +10%; "worse" follows each metric's direction; changes below an absolute noise floor are ignored. The baseline was taken in a container (`environment` in the file): refresh it in a PR when a deliberate change moves a number, never to hide a regression. Runs in CI as the non-blocking `perf` job (below).
- **CI** (`perf` job in `.github/workflows/ci.yml`, issue #51): after `verify` it downloads the `web-dist` build, runs `npm run perf -- --no-build --out perf-results.json`, compares with `tests/perf/baseline.json` (table in the job summary) and uploads `perf-results` (30 days). It is `continue-on-error` and nothing requires it, so a red perf job never blocks a merge; read the summary. Runner numbers differ from the container baseline, so expect warnings until the baseline is refreshed from CI.
- **Refreshing the baseline from CI**: download the run's `perf-results` artifact, copy `perf-results.json` over `tests/perf/baseline.json`, commit it in a PR that says why (a deliberate change or a new machine kind), never to hide a regression.
- **Fuzz** (`fuzz` job): `cargo +nightly fuzz run` for 60 s each on `crates/media` `demux` (seeded with the fixtures) and `crates/model` `project_file`. Non-blocking; a crash uploads its `fuzz-<target>` artifact. Reproduce: `cd crates/<crate> && cargo +nightly fuzz run <target> fuzz/artifacts/<target>/<file>`.
- **Devices** (`npm run perf:device -- --tier <low|mid|laptop|desktop> [--name <slug>] <pasted /diagnostics line or file>`): stores `tests/perf/devices/<slug>.json` and prints the numbers against that tier's budget. For the low tier pass the Galaxy S24 report with `--proxy-ratio <SoC ratio>`: the file is marked "calibrated proxy" with the ratio used. Device files are the record that a hardware bar was proven (plan section 4a).
- **Frame-time instrumentation** is compiled in (preview stats: presented, dropped, late); a debug overlay is still to come.
- **Microbenchmarks** for render graph, DSP and cache follow with those modules; add them to `tests/perf/run.mjs` and `metrics.mjs` in the PR that adds the module.

## E2 gate: editing ops (M2-011, measured 2026-11-25 in the container, 4-core Xeon 2.3 GHz, release)
- **Property run** (`npm run test:e2` = `PROPTEST_CASES=10000 cargo test -p app-timeline --release`): all 34 op kinds in the S7 (29 at the time of the first run; the five marker ops of M2-007 joined later) generator, 10,000 random sequences each for the two properties, 0 failures. Whole `app-timeline` suite 3.7 s wall; 100,000 cases (the S7 bar) 33 s, 0 failures.
- **Op bench** (`cargo run --release -p app-timeline --example bench`, JSON keys `mix_20x250_*` and `mix_20x1000_*`; `BENCH_KINDS=1` prints each op kind): the compound edit mix (move, trim, split, ripple trim incl. all-tracks, slip, slide, transform, delete, each undone after) on 20 tracks.
  | Project | mean per op | worst op | budget |
  |---|---|---|---|
  | 20 tracks x 250 = 5k clips | 0.016 ms | 0.76 ms (all-tracks ripple trim from the start) | <= 2 ms |
  | 20 tracks x 1000 = 20k clips (stress) | 0.22 ms | 12.9 ms (same ripple, moves 20k clips) | none (4x the budget size) |
  Single-clip ops stay under 0.2 ms even at 20k clips. Before this gate a ripple over n clips was O(n^2) (each step prepended its inverse): 3.3 ms worst at 5k and 35 ms at 20k. What is left is one linear `find_clip` per shifted clip; an id index is the next lever if a UI test needs it.

## Edit latency (M2 UX P-4, ADR 0020)
- The engine reports what an edit changed (`EditOutcome.patch`); the UI no longer re-reads and re-parses the whole project after each edit, and the preview Worker's project JSON is built from cached per-clip and per-track strings. Cost of the patch itself: `ops_apply_patch_ms` in the op bench (apply one op, diff against the shadow copy, advance the shadow) 0.18 ms native at 5k clips on 5 tracks, against 0.003 ms for the bare apply; the budget is <= 8 ms apply + patch on the low phone.
- Measured in the browser (`/?sample=2h`, 2300 clips, split then undo, key press to the Undo button state and a painted frame, median of 10, container Chromium with software GL): see the PR for the before/after table; what is left at 4x is mostly React commit, layout and paint, not project size.

## Background blur (TL-19, `docs/features/background.md`)
- Cost: three passes over a 128 x 72 (or 72 x 128) target and one full-canvas textured draw, i.e. about one extra layer's fill; no per-frame allocation (targets are built once per output shape and size). It is skipped when the bottom layer already covers the canvas.
- Measured 2026-11-27 in the container (4 shared vCPU, **software rasteriser** llvmpipe, GL backend, release; `cargo test -p app-render --test golden --release blur_background_cost -- --ignored --nocapture`): one 1080p layer on a 1080 x 1920 canvas, GPU work only: black 21-23 ms, colour 20-22 ms, **blur +4 to +8 ms** (27-29 ms; run-to-run noise on a shared machine). Round 10 (quality rewrite: 10 x 10 prefilter, cubic enlargement, dim, dither; targets 48 texels): same machine and harness, **blur +20 to +22 ms** (vulkan 43 ms, GL 50 ms against black 23-28 ms), almost all of it the full-canvas draw with four fetches and the dither on 2 million pixels in software; the passes over the 48 x 27 target are noise. Still one full-canvas pass, so a GPU pays a fraction of a millisecond. A software rasteriser is orders of magnitude slower per pixel than the reference laptop's GPU and the blur's share is one extra full-canvas pass, so on the laptop it is a fraction of a millisecond; **the 60 fps bar (16.7 ms) for one layer with blur is a laptop field number, not proven here** (same status as the other 60 fps rows: field validation).
- The 3-layer compositor bench (`bench` in the preview Worker) is unchanged: it draws on a black background.

## Design rules that keep it fast
1. Nothing heavy on the UI thread; engine in a Worker (web) / dedicated threads (native).
2. GPU-resident frames end to end where the platform allows; avoid CPU readbacks except at export.
3. Decode ahead of the playhead with a byte-budgeted cache; proxies for large media on weak devices (automatic).
4. Timeline and waveforms are canvas/GPU, virtualized, with level-of-detail; no DOM node per clip.
5. Allocation-free hot paths (frame evaluate, mixer callback); arenas and ring buffers.
6. Quality adapts before smoothness does (drop preview resolution, then effects quality, never audio).
7. Every long operation is a cancellable, resumable job.

## Memory (M5 lane A, MB-07; docs/features/memory.md)
Rebuildable RAM caps per device tier (one table, `apps/web/src/memory/policy.ts`; tier = `deviceTier` + iOS counts as mid):
| Cache | Low phone (4 GB) | Mid phone | Laptop/desktop |
|---|---|---|---|
| Decoded scrub frames | 48 MB / 4 frames | 96 MB / 12 | 192 MB / 12 |
| Filmstrip bitmaps (page) | 150 | 300 | 600 |
| Preview thumbnail copies (Worker) | 80 | 200 | 300 |
| Waveform tiles | 16 MB | 32 MB | 64 MB |
| Strip cache (disk) / memory-store fallback | 128 MB / 32 MB | 256 MB / 64 MB | 512 MB / 128 MB |
| Sum of the RAM caps above | ~100 MB | ~200 MB | ~360 MB |

Measured 2026-12-12, **container only** (headless Chromium, software decode, 1080x1920 portrait 60 fps clip, 80 scrubs + 3.2 s play, `?mem=` forced; not a phone, labelled as such):
| Tier forced | Peak decoded-frame cache | Peak main-thread JS heap |
|---|---|---|
| high (before = the old fixed cap) | 12 frames, 94.9 MB | 33 MB |
| low (after) | 4 frames, 31.6 MB | 34.2 MB |
Undo history: ~113 bytes per op serialized, 1000 simple steps well under 1 MB (Rust test `undo_step_cost_is_small_enough_to_report`); caps 300 / 1000 / unlimited steps per tier, journal never trimmed.

The 5 min 1080p phone journey (peak process memory, wasm heap) needs the S24 / 4 GB emulator device run; the frame cache was the largest rebuildable RAM holder in the container (the page JS heap is small because frames live in the Worker). Not measured yet: wasm heap and undo history (state, never shed).

## The Workers' engine build is built for size (2027-01-01)
A first visit waits for the compositing Workers' package (`wasm-pkg/gpu`) before the first picture shows: 12.5 s after an import on slow 4G (1.6 Mbit/s,
4x CPU), 26 s on 3G (impatient-persona pass; the stage says "Getting the picture ready…", PR 570). `scripts/build-wasm.mjs` now builds that package at
`opt-level = "z"` except the per-frame crates (app-render, app-fx, app-audio, app-media, app-timeline, app-export, app-text stay at 3), in its own target
dir (`target/gpu`). Raw 7.56 -> 6.30 MB; brotli 11 1.73 -> 1.51 MB (-13%). First picture after the import: slow 4G 12.5 -> 11.0 s, 3G 26.5 -> 23.2 s.
`npm run perf` twice each side: preview fps, drops, late p95, scrub, export speed and timeline fps unchanged within run-to-run noise; export parity,
fx golden, transition pixels smoke unchanged (no fast-math, the same pixels). The UI thread's package is unchanged. Undo: remove `sizeFirst` from
the build script. Bigger cuts need an ADR (a WebGPU-only package without naga and wgpu-core, about 1.8 MB raw of 6.3; or the preview Worker
without the export encoders and CapCut import).
