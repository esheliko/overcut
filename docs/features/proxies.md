# Proxies: a lighter copy for smooth editing (PM-05 / M2-027, PV-02 basic / M2-028, R-05)

Heavy media (4K and up, or clips that seek slowly on this device) gets a **lighter editing copy** made in the background. Once it is complete, the
preview plays and scrubs from it; **export always reads the original**. While it is being made the app says so, quietly. Decision record: ADR 0016.

## Behaviour
- **When (automatic policy, `app_media::proxy::plan`)**: a video whose long edge is > 1920 px, or whose estimated seek p95 on this device is over the
  120 ms scrub budget (the scrub-strip estimate: GOP from the demuxer index x picture size x device tier), **or whose playback was measured too slow on
  this device** (PH-01: the player saw most pictures late for 2 s with no lighter source, `ProxyManager.slowDecode`; the plan is made again with
  `seekP95Ms` >= `MEASURED_SLOW_MS` = 1000, reason `decode-cost`; Auto items only, never after Off or "Clear lighter copies"; a phone's 1080p or
  60 fps clip that the resolution rule skips). Never for stills, audio or media without
  frames. **Per item switch** on the media card, "Make a lighter copy for editing" (`role="switch"`): Off = never made and never used (files already
  made stay until cleared or evicted); On = made whatever the policy says. The choice is kept on this device only (`localStorage
  overcut.proxyModes`, by media id), never in the project file.
- **Building** (preview Worker, `apps/web/src/preview/proxy/`): one item at a time, **from the playhead outward** (the job's `focus` = the segment
  the playhead is in, reported by the player as it draws; the next segment is the first missing one from there, then wrapping to the start), so
  the part being edited becomes smooth first. **Fast path (W1-1)**: where the browser's H.264 encoder takes a frame larger than its configured
  size and scales it itself (`encoderScalesFrames`, checked once with a tiny frame; Chromium does), each decoded frame goes straight to a
  `VideoEncoder` at the proxy size (`createProxyFrameWriter`; packets muxed by the container library) and **two segments are built at once**,
  each with its own decoder run from its keyframe and its own encoder. Otherwise (the canvas path) one segment at a time, each frame drawn
  scaled onto an `OffscreenCanvas` and encoded from it. Each segment is an independent MP4 of 4 s. While a copy is being made the scrub strip
  waits (both decode the same heavy file), and once the copy is complete the strip of that item is dropped (ADR 0016 point 6). It **waits while the user plays or scrubs** (and 400 ms
  after: `Player.isIdle`), the same idle rule as the scrub strip. No H.264 encoder = no proxy (never another codec): the item says "This device
  cannot make a lighter copy." when it was switched on.
- **Partial use while building (T1-02)**: the quality ladder's rungs below "full" play from the segments finished so far
  (`ProxyManager.partial`, the same `createProxyHandle` with `has` = the job's `done` list; the original fills the gaps), so playback over the
  part already made is light at once.
- **A build that stops is visible and comes back (W3-1)**: a segment run that ends early (its decoder or encoder closed, a read error) is run
  again from its keyframe with a fresh decoder and encoder, up to 3 runs (`SEGMENT_TRIES`). A build that still fails keeps its finished segments
  (listed in the manifest) and is **retried by itself** after 3 s, 15 s and 60 s (`PROXY_RETRY_DELAYS`); meanwhile the card says "The lighter copy
  stopped at 2%. Trying again shortly…", then "The lighter copy stopped at 2%. The original plays meanwhile." with **Retry**
  (`data-testid="bin-proxy-retry"`, message `proxy-retry`), and the switch stays visible. After a reload the job resumes by itself (resume rule).
- **Root cause of W3-1** (Play right after importing the 3 min 4K clip: the copy stuck at 0%, then ended at about 2% with a 1.1 MB file, the switch
  gone, no retry): the build pauses while the user plays, **in the middle of a segment**. When playback stops the job resumes from the playhead's
  segment (`focus`, W1-1), so the job moved on to, say, `building{11}` while segment 0 was still being encoded. When segment 0 finished, its file
  was written and `done{0}` was sent, but the job refused it (it only accepted the segment it was on). The refusal became an exception, the
  build ended `failed`, and segment 0's file stayed unlisted: the 1.1 MB stub at about 2% (one segment of 45). `failed` hid the switch (it only
  showed while working or ready) and nothing retried. It was not decoder contention with the player and not a cancelled job counted as done.
  Fix: the job accepts `done` for any missing segment in range while building or waiting (it stays paused when waiting); failures retry
  (above). Unit: `a_segment_finished_after_the_playhead_moved_is_recorded_w3_1`, `starved_or_cancelled_is_not_done`; smoke: Play within 1 s
  of the import for 5 s, then Play again mid-segment, then 100%, `source: "proxy"`, never `failed` (reproduced as `failed` before the fix).
- **Use**: when every segment is finished, the Worker's `media(id)` hook returns a proxy-backed `MediaHandle` (`createProxyHandle` in
  `@app/engine-client`): pictures from the segment that holds the frame (same frame indices as the original), everything else (info, timing,
  rotation, audio, GOP) from the original. A segment that cannot be read (evicted) falls back to the original for that segment and the job is
  re-queued for it. The layer keeps the original's display size (`Player.layer` passes `display`), so the picture lands exactly where the original
  would. The scrub strip is still built (it is small and gives instant stand-ins while the proxy is being made); once the proxy is ready the player
  stops asking the strip for that clip (the proxy supersedes it, ADR 0016 point 6).
- **Export never sees a proxy**: the export job takes its files from the bin (`fileOf`), and the proxy exists only inside the preview Worker.
- **Status (R-05, audit DESK-1 / PHONE-4)**: while a proxy is being made, the media card shows "Making a lighter copy for smooth editing… 34%"
  (`data-testid="bin-proxy-progress"`, `role="status"`) and the player bar shows a small ring with the same sentence next to the transport
  (`data-testid="proxy-hint"`; where the player bar is narrower than 1060 px, as on a 1440 px desktop with both side panels open and on
  phones, it shows the ring and "34%", and the sentence stays its accessible name and tooltip; hidden in full screen). Never a modal, never on the picture. Progress counts frames, so it moves inside a segment.
- **Storage line**: "Lighter copies for editing: 120 MB" with **Clear lighter copies** in the media panel (shown once proxies take space). Clearing
  stops every build and deletes every proxy on this device; nothing is rebuilt in this session unless an item is switched on (the next session's
  policy makes them again).
- **Desktop (Tauri)**: the same job logic through the shell's commands (`proxy_plan`, `proxy_resume`, `proxy_step`), and a native builder,
  `native_proxy_segment` (libav decode, box-filter downscale `app_media::proxy::scale_rgba`, the platform H.264 encoder via `NativeExport`, written to
  `<n>.tmp.mp4` and renamed to `<n>.mp4` in `<app data>/proxies/<key>/` when complete), `native_proxy_files` (lists finished segments, deletes
  partial ones) and `native_proxy_clear`. Files imported by path are driven through it: see "Desktop: native proxies".
- **Desktop: native proxies (D-01)**: a file opened by path (a `PathFile`, decoded by the shell's libav through the UI thread) gets the same
  copy, built natively. The preview Worker's `ProxyManager` registers it with its path (`media-native` now carries the fingerprint and size) and
  runs **the same job**: the same Rust planner, the same `buildProxy` loop (order from the playhead outward, waiting while the user plays or
  scrubs, 3 runs per segment, automatic retries, Retry), the same resume rule, the same cap. Only the I/O differs (`NativeProxyStore`,
  `packages/engine-client/src/proxy-native.ts`): each segment is one `native_proxy_segment` call (the shell opens the original once per build
  with `native_media_open` and closes it after), the manifest is `m.json` in the proxy's folder (`native_proxy_manifest` /
  `native_proxy_save_manifest`, written after the segment file is complete and replaced atomically), the resume rule's `drop` and an unreadable
  segment delete files (`native_proxy_drop`), the cap evicts whole proxy folders least recently written first and never the one being built
  (`native_proxy_evict`, after each segment and on start), and "Clear lighter copies" also runs `native_proxy_clear`. No H.264 encoder in the
  shell (`desktop_codecs` says `none`) = no proxy. The player reads the finished `<n>.mp4` files through the same remote native decoder as the
  original (`openPath`). The Worker cannot call `invoke`, so these calls are `proxy-native` requests answered on the UI thread
  (`apps/web/src/preview/proxy/native.ts`). Differences from the web: one segment at a time (one native call per segment); a segment already
  started keeps running while the user plays (at most 4 s of source; the build then waits before the next one); no progress inside a segment;
  no scrub strip for path files (as before). Disk logic in Rust: `apps/desktop/src-tauri/src/proxy_store.rs`.

## Data model (nothing in the project file; `PROJECT_SCHEMA_VERSION` unchanged)
- **Plan** (`ProxyPlan`, Rust): `build`, `reason` (`resolution`, `decode-cost`, `forced`, `off`, `fast-enough`, `none`), `shape`, `key`.
- **Shape** (ADR 0016): H.264, no B-frames, closed GOP of 30, constant frame rate, short edge **720** (**540** on the low tier or <= 4 GB of device
  memory), never upscaled, rotation stays metadata. Bitrate cap 3.5 Mbps (720p) / 2 Mbps (540p), at most 10% of a source under 35 Mbps, floor
  0.3 Mbps. Segments of `round(4 x fps)` frames; proxy frame `i` = source frame `i`.
- **Storage**: OPFS directory `overcut-proxies` (a `MediaCache`, LRU, memory where OPFS is missing). Keys `proxy/<fingerprint>-<size>/v1-<short
  edge>p-g30-avc/<segment>` and `.../m` for the manifest. Keyed by content, so the same file in another project reuses its proxy.
- **Manifest = the job** (`ProxyJob`, JSON): `v`, `segments`, `segFrames`, `frames`, `done` (finished segments), `state`.
- **Cap**: 2 GB, and never so much that proxies plus kept copies (ADR 0021) pass half of the browser's storage quota:
  `cap = min(2 GB, quota x 0.5 - kept bytes)` (computed on the UI thread, sent with `proxy-config`). A proxy whose estimated size (bitrate x
  duration) is over 80% of the cap is not made. Least recently used segments are evicted first.

## Job state machine and resume (`crates/media/src/proxy.rs`, unit-tested)
States `idle -> queued -> building{segment} <-> waiting{segment} -> ready`, plus `failed` and `cancelled`; events `queue`, `begin`, `yield`,
`done{segment}`, `evicted{segment}`, `interrupted`, `cancel`, `fail`. An invalid transition is an error and leaves the job unchanged. `done{s}` is
valid while building or waiting for **any** segment in range (a second lane, or the playhead moved while `s` was encoded, W3-1); only `done`
adds to the finished list: waiting, `interrupted`, `cancel` and `fail` never do, and `queue` after them resumes at the first missing segment.
**Resume rule (ADR 0016 point 5)**: a segment is finished only when its file exists **and** the manifest lists it. On start the host lists the
segment files present and loads the manifest; `resume` keeps the intersection, drops unlisted files (a segment cut short by a reload), ignores a
manifest of another version or shape, and the build continues at the first missing segment. The manifest is written after each segment's file
(OPFS `createWritable` commits on close, so a half-written file is never visible). Lost work after a reload or crash: at most one segment (4 s).

## Edge cases
- Reload, tab closed, Worker restarted: resume as above (smoke test). A finished proxy from an earlier session is used at once.
- Media removed from the project: its build stops; its files stay (another project may use them) until evicted or cleared.
- Storage refuses the write (quota, private mode): the build fails for that item; the original keeps playing.
- Switching an item off while it builds cancels the build; finished segments are kept (switching on again resumes).
- VFR sources: proxy frames are indexed like the source frames, and the original's pts table still picks the frame (`frameIndexAt`), so timing
  never comes from the proxy.
- Export, poster, thumbnails and waveforms never read a proxy.

## Test plan
- Rust `cargo test -p app-media proxy`: policy (4K yes, HD no, slow seek yes, portrait 4K, user switch wins), shape (720p/540p, never upscaled,
  bitrate caps, 29.97 segments), key, the state machine front to back with progress and `covers`, invalid transitions rejected, **resume after an
  interrupt** (partial segment dropped, continues at the first missing one), listed-but-missing segments rebuilt, other shape/version ignored,
  eviction and cancel, the JSON doors, the RGBA box filter.
- Unit `tests/unit/proxies.test.ts`: the proxy handle (segment frames with the original's indices, fallback to the original for a missing or
  unreadable segment, latest seek wins across segments, a stream across segment boundaries and through a missing segment, no leaked frames); the
  manager (a finished proxy on disk is used at once and the switch turns it off, an interrupted build resumes with the unlisted segment dropped and
  progress never back to 0, HD gets none unless switched on, "Clear" deletes everything and does not rebuild); the hint's percent.
- Smoke `tests/smoke/proxies.spec.ts` (desktop and phone): import the 4K-class fixture, see the hint and the card progress (no modal, no horizontal
  scroll), reload once the first segment is finished, see the job **resume** (first report after the reload >= the finished segments) and finish,
  the preview reports `source: "proxy"` and answers seeks; then (desktop viewport) a 1080p export of the first 2 s through the export dialog,
  decoded in the page, keeps the fixture's 2-px stripes (mean contrast between neighbouring pixels > 60; 251 measured, ~5 when the same 1080p
  picture is made from a 720p copy): **export read the original**.
- **In-app E3 check (E3-FIX)**: `/diagnostics` "Heavy-media check (E3)" (`apps/web/src/diagnostics/e3.ts`) sends its test clip with a fingerprint,
  switches its copy **On** (`setProxyMode`, reset to Auto afterwards), waits until the preview reports `state: "ready"`, `source: "proxy"` (the
  panel shows "Making the lighter copy… n%"; an `unsupported` or finally `failed` copy stops the check with that message), and only then times
  the play. "Also play the original file" then switches it **Off**, waits for `source: "original"` and times the same steps again. Report:
  `tests.e3` (`source: "proxy"`, `t_proxy_ms`) then `tests.e3_original`. A copy left from an earlier run of the same clip is reused.
  Unit `tests/unit/e3-proxy.test.ts` (order: copy ready before the timed play, proxy run first, source recorded); smoke
  `tests/smoke/e3-inapp.spec.ts` asserts `source: "proxy"`.
- Fixture `tests/fixtures/uhd4k.mp4` (3.3 MB, `tests/fixtures/make.sh`): 3840x2160, 15 fps, 12 s (three proxy segments), GOP 60 with B-frames,
  a stripe patch for the export check, a 440 Hz tone.

## Measured cost (container: 4 shared vCPU, headless Chromium, software decode and encode, SwiftShader GL; NOT representative of a device)
Fixture `tests/fixtures/uhd4k.mp4` (3840x2160, 15 fps, 12 s, GOP 60 with B-frames, 2.2 Mbps); proxy 1280x720, GOP 30, 3 segments. Two runs each,
30 seeded random seeks waiting for the exact frame, then 4 s of playback from frame 0 (same page, same method; "before" = the item switched off).
| | Original (before) | Proxy (after) |
|---|---|---|
| Seek p50 / p95 (ms) | 301 / 828, 272 / 416 | 54 / 165, 53 / 77 |
| Play (fps of a 15 fps clip; dropped frames in 4 s) | 9.3 (17), 9.7 (16) | 14.5 (0), 14.5 (0) |
| Build time / size | n/a | 10.3 s for 12 s of 4K (~1.2x realtime, waits while playing) / 596 KB (300 kbps floor: the fixture is only 2.2 Mbps) |
Memory: the proxy reader keeps at most 3 segment decoders open (each a 720p decoder); the builder holds one 720p canvas and one encoder. No
per-frame allocation added to playback (`createProxyHandle` wraps each frame in one small object, as the native bridge does). Startup: nothing
(the planner loads with the Worker's wasm module the first time a video is registered).

## Build speed (W1-1; container: 4 shared vCPU, headless Chromium, software decode and encode: NOT a device)
30 s 4K clip (3840x2160, 30 fps, GOP 60 with B-frames, 20 MB, made like the E3 source), proxy 1280x720, time from import to `ready`:
| | Time | x realtime |
|---|---|---|
| Before (canvas draw per frame, one segment at a time, scrub strip decoding the same file at the same time) | 47.9 s | 0.63x |
| Encoder scales the decoded frame (no canvas draw) | 19.3 s | 1.55x |
| + two segments at once | 17.4 s | 1.73x |
| + the scrub strip waits while the copy is made (after) | 11.1 s, 11.3 s | 2.7x |
Where the time went before (per frame): 36 ms drawing the 4K frame onto the 720p canvas (YUV to RGB at 4K, then scale), 28 ms waiting for the
decoder, 1.4 ms encoding; the encoder scaling an I420 4K frame and encoding it costs 6.6 ms. The owner's 3 min 4K clip (278 s in the container
before) is therefore about 67 s here. **Device expectation**: phones and laptops decode and encode H.264 in hardware, which is the part that
dominates here, so expect several times realtime on the Windows laptop and the S24. The in-app E3 check (below) now makes the copy of its 10 s
4K test clip first and reports how long it took (`t_proxy_ms`), so the next device run measures it.

## Measured cost of W3-1 (container, same caveats; `uhd4k.mp4`, import to `ready`, lint and tests running alongside)
| | Idle after import | 5 s of Play right after import |
|---|---|---|
| Before | 10.3 s (wave 2 table) | never: ended `failed` (smoke reproduction) |
| After | 8.6 s, 7.5 s | 10.8 s, 12.0 s (the build waits while playing) |
No new per-frame work in playback; the retry timers and one more manifest field read are negligible.

## Desktop: what was and was not run (D-01)
- Run: `tests/unit/desktop-proxies.test.ts` (the Worker's manager through the real UI-thread round trip and the real Tauri store, `invoke`
  mocked by a fake disk: a build runs to `ready` segment by segment with the manifest written after each, resumes after an interrupt with the
  unlisted segment and the partial file dropped and only the rest built, a finished proxy from an earlier session is used at once, Clear deletes
  the native files, no builder or no encoder = no proxy, a failing segment is tried 3 times and never listed, the decoder is always closed);
  `proxy_store.rs` unit tests (key folder, atomic manifest, drop, LRU eviction keeping the current proxy), compiled and run with
  `rustc --test` on its own (it is plain `std`).
- Not run: the Tauri crate itself (the container could not install the webview libraries: the package mirrors answered 503), so the new
  commands are compile-checked only by CI's `desktop-check` / `desktop-native` jobs; no real window, no real libav build, no measured build
  time or seek on a desktop.

## Not done
- Per-clip "used range only", measured-seek input to the policy (the estimate decides today; measured playback decode cost does since PH-01), an audio proxy (never planned: audio always comes
  from the original), a strip for an item whose copy later fails or is switched off (it is not rebuilt in that session).
