# Feature: VFR media and A/V drift (M2.1 T1-03, R-07, T1-04; ADR 0017)

## Behaviour
- **Variable frame rate** (phone clips, screen recordings): every picture is shown for its real duration. Which picture is on screen at source time `t` is decided by the track's pts table, never by `t x fps`: the last picture whose timestamp is not after `t + tolerance` (a quarter of the median frame step, at most 4 ms, so container rounding of 1/30 s to 33/67/100 ms does not make a picture "late"). Frame step, scrub, playback, the scrub strip, proxies' source mapping and export all use it.
- Fixed (audit FMT-5): frame step on a 30 fps clip with a millisecond timescale repeated the previous picture every third step, in the preview and in the exported file.
- **A/V sync**: the audio output is the master clock; the picture is chosen from it, and audio chunks are scheduled from the sample count since playback started (no running sum). The player records one drift sample per presented frame (`stats.drift`): the timeline time of the sound heard at that moment minus that of the picture shown, in ticks.
- **Export** has no drift by construction: frame `n` starts at `n x TPS x den / num`, the audio before it is `n x rate x den / num` samples (rounded), both computed from `n` (`app-export::timing`).

## Data model
- Rust: `app_media::FrameTable` (`crates/media/src/vfr.rs`): sorted pts (`Time`), tolerance, end. `frame_at(t)`, `duration(i)`, `cfr_frame(start, n, fps)`, `cfr_frame_count`. `HostDecoder::frame_at` / `frame_table` expose it to native decode scheduling.
- TypeScript: `engine-client` `decode/vfr.ts` (`vfrTolerance`, `frameAt`, caps in ticks and microseconds); `FrameTable.tolUs` on the web decoder's table; `frameIndexAtTicks(pts, ticks, tol)` (desktop handle), `frameIndexIn` (desktop preview Worker). Exported as `vfrFrameAt`, `vfrTolerance`, `VFR_TOLERANCE_CAP_*`.
- Contract: `tests/fixtures/vfr-contract.json` (pts in microseconds, multiples of 5 so exact in ticks; queries on the 30 fps grid with the expected picture). Rust and TypeScript tests both read it.
- Drift: `apps/web/src/preview/drift.ts` (`AudibleLog` = what was scheduled when, `driftReport` = max / p99 / mean in ms and frames, `samplesToTicks` exact over hours).
- No project or ABI change (no schema bump; the Engine interface is unchanged).

## Edge cases
- One-picture tracks: tolerance 0. Empty tracks: index 0.
- Decode-order (B-frame) input is sorted into presentation order first.
- A gap in a VFR clip (no pictures for seconds) holds the last picture until the next one (its duration is the gap).
- A source slower than the sequence (24 fps on 30) shows each picture for its real time: the drift sample includes that hold (up to one source frame), so the E4 bar is measured with media at the sequence rate.
- The tolerance can switch to the next picture up to 4 ms early (0.12 frame at 30 fps), never late.
- Reverse play and speed != 1 are not drift-sampled (`stats.drift` is only written while playing forward at 1x with audio output).

## Test plan
- `crates/media/src/vfr.rs` unit tests (ms timescale 30 -> 18.75 fps, 60 and 24 fps sources, clamps, durations, contract vectors).
- `crates/media/tests/vfr.rs` on `tests/fixtures/vfr-step.mp4` (`tests/fixtures/make.sh`: 320x180, 30 fps for 5 s then 18.75 fps, ms timescale, picture number in 8 binary stripes, 66 KB) against `vfr-step.json` (ffprobe pts and durations): table = ffprobe picture for picture, stream duration, grid frame N -> right picture, 100 random seeks, `HostDecoder` plans by time.
- `tests/unit/vfr.test.ts`: every TypeScript lookup against the contract; the FMT-5 regression.
- `tests/smoke/vfr-step.spec.ts`: frame step 15 times across the rate change (and grid frames 2, 5, 8), reading the stripes from the preview canvas; a real 8 s export checked with ffprobe (stream starts, packet count, lengths) and its pictures decoded at frames on both sides of the change. Both fail on the old rule (checked: grid 143, 146, 149 showed 142, 145, 148; exported frame 2 showed 1).
- E4: `crates/export/src/timing.rs` (2 h, every frame, 6 frame rates x 2 sample rates; a naive exporter is caught) and `tests/unit/drift-e4.test.ts` (the real `Player`, 2 h on a virtual clock; injected 1-frame drift detected on both sides).
- E3/E4 fixtures: `tests/unit/perf-projects.test.ts` (project shapes, integer ticks, no overlaps, device-report mapping).

## Device run (E3 and E4 on the Windows laptop and the Galaxy S24)
The proof for E3 and the 2 h E4 playback number comes from a real machine (ADR 0013).

**E3, the one-click way (any device, nothing to install):** open the deployed app's `/diagnostics` (menu > Device check), press **Heavy-media check (E3)**, keep the page in front (about 2 to 3 minutes on a laptop; tick "Also play the original file" to add a second run for comparison), then **Copy results**. It runs the steps of `tests/perf/e3.mjs` in the page (`apps/web/src/diagnostics/e3.ts`): makes the 4K test clip on the device with the platform encoder (3840x2160, 30 fps, 10 s, a keyframe every 2 s, a 330 Hz tone; `makeTestClip` in engine-client), builds the 30 min project through the engine's edit ops (`e3Ops`, the same ops as `tests/perf/projects.mjs`, unit-tested to be identical), **makes (or reuses) the clip's lighter copy** and waits until the preview reads from it ("Making the lighter copy… n%", `t_proxy_ms`; docs/features/proxies.md), then drives the real preview (Worker, decoders, compositor, quality ladder) on a hidden canvas: 20 s of play from the start, 20 seeks, 10 s in the middle, 10 s before the end, then times 20 edit ops. With the original option the same timed steps run again with the copy switched off. Each run shows dropped frames, lateness p95, first picture after a seek p50 (and the exact-frame p50/p95), op latency p95 and the page's peak JS heap, each with pass/fail against the `e3.*` bars of `tests/perf/metrics.mjs` (tier guessed from the device, changeable), plus sound gaps and the ladder's rung, and an **E3 line as the exit criterion is worded**: 0 dropped frames at 30 fps and edit response p95 <= 100 ms, pass/fail on the laptop (and desktop) tier for the proxy run, information on the phone tiers and for the original run (E3 is a laptop criterion with proxies). The copied line is an `overcut_device_report` with `tests.e3` (`source: "proxy"`, what `npm run perf:device` imports as below) and, when asked, `tests.e3_original` (`source: "original (no lighter copy)"`). Differences from the script: the heap is `performance.memory` (Chrome) instead of CDP, and the op latency is apply to the engine's answer (the script's goes through the editor's store; neither times the preview redraw after the edit). Earlier runs (before E3-FIX, 2026-12-02) played the original: Windows laptop 2 dropped of 1197 (0.17%), Galaxy S24 148 of 562 (26%, ladder "light"). Smoke: `tests/smoke/e3-inapp.spec.ts` (`/diagnostics?e3=quick`: a 1 min project of a 640x360 clip, copy switched on, playback scaled by 0.1, both runs; asserts `source: "proxy"`).

**The script (alternative, and for E4):** on the laptop, in a checkout of the repository with Node 22 and ffmpeg on PATH (`winget install ffmpeg`):
1. `npm ci`, then `npm run build` (needs Rust and `wasm-bindgen-cli` 0.2.130; or copy `apps/web/dist` from a build machine and pass `--url` to a server of it).
2. **E3** (about 2 min): `node tests/perf/e3.mjs --channel chrome --headed --out e3.txt`. It renders the 4K long-GOP source once into a temp folder, opens the app in the installed Chrome (hardware decode), builds the 30 min 4K project (V1 180 cuts, V2 overlay every minute, A1) through the same edit ops the UI sends, plays 20 s from the start, makes 20 random seeks, plays 10 s in the middle and 10 s before the end, then times 20 edit ops. Keep the window in front. Watch Task Manager's Chrome total while it runs: the E3 memory bar (<= 3 GB) is the process total; the script only reports the page's JS heap.
3. **E4** (2 h): `node tests/perf/e3.mjs --e4 --channel chrome --headed --out e4.txt`; leave the machine on mains power with the window visible (a background tab is throttled). `--minutes 10` gives a shorter run, labelled as such in the report.
4. Import each: `npm run perf:device -- --tier laptop --name windows-laptop-uhd630 e3.txt` (and `e4.txt`); it prints the numbers against the bars (`e3.*`, `e4.*` in `tests/perf/metrics.mjs`) and stores `tests/perf/devices/windows-laptop-uhd630.json`. Commit that file (and the numbers in `docs/PERFORMANCE.md`) in a PR.
`/diagnostics` keeps its component tests (decode, seek, fill rate, upload) and has the in-app E3 check above; E4 (2 h) still uses the script. In a container the script runs (it is smoke-checked there) but software decode makes its numbers trend-only.

## Measured cost
- Lookup: 55 ns before and 54 ns after on the 300-frame 1080p fixture table (10 s, GOP 30, B-frames), 131 / 142 ns on a 216,000-frame (2 h) table: noise. The 1080p decode itself is unchanged (same packets, same decoder; only which index is asked for changed).
- Open: tolerance computed once, 0.03 ms (300 frames) and 8 ms (216,000 frames).
- Playback: no new allocation per frame (one number pushed to `stats.drift`, capped at 16,384 entries); the audio loop does the same work with one division instead of a running sum.
- 2 h E4 virtual-clock test: about 11 s of `npm test`.
