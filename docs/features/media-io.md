# Media I/O: decoder traits, frame cache (M1-011), MP4/MOV + WebM demux (M1-012)

Crate: `crates/media` (`app-media`); web backend in `packages/engine-client/src/decode`. Policy per platform: ADR 0004.

## Behaviour
- `Source`: random-access bytes (`len`, `read_at`). `Decoder`: `info()`, `video_frame(index)`, `audio(start_sample, count)`.
  Methods are std `async fn`s (no runtime dependency, WASM-safe); futures are intentionally not `Send` because web hosts wrap JS promises.
- Frames and samples are addressed by integer index; convert from `Time` with `frame_index` / `sample_index` (ADR 0010). A `VideoFrame` carries `data: FrameData::{Cpu(RgbaFrame), Gpu(GpuFrameHandle)}` (see Frame variants); audio is interleaved i16.
- Hosts implement the traits: WebCodecs (web), libav/OS codecs (desktop), WebView or MediaCodec/VideoToolbox plugins (mobile). The engine tests with `FakeDecoder` (numbered frames, integer-only triangle tone, bit-identical on every platform).
- `FrameCache`: one per source, LRU, hard byte budget. `get_or_decode(decoder, index, lookahead)` returns a hit or decodes, then prefetches up to `lookahead` frames, clamped to what fits in the budget and to the end of the stream; the requested frame is never evicted by its own prefetch.

## Frame variants (S1 recommendation, ADR 0004)
- `FrameData::Cpu(RgbaFrame)`: RGBA8 in a shared `Arc<[u8]>` (software decoders, tests, export readback).
  `FrameData::Gpu(GpuFrameHandle)`: opaque, shared, **close-on-drop** reference to a frame in GPU or decoder memory: a JS `VideoFrame` on the web, a platform texture / hardware buffer natively.
  The host implements `GpuResource` (a one-method `Any` trait) and releases the resource in its `Drop` (`VideoFrame.close()` on the web), so an evicted or dropped frame frees GPU memory at once. The renderer imports it by `downcast_ref::<HostType>()`; the engine never looks inside. Handles are `Rc`-based, deliberately not `Send`.
- A decoder advertises `frame_kinds()` (`FrameKinds::{CPU, GPU, BOTH}`; default CPU only) and the caller picks one with `set_frame_kind(kind)` (`Unsupported` if not offered). Hosts that cannot do GPU frames need change nothing.
- `FrameCache` charges `VideoFrame::byte_size()`: pixel bytes for CPU, the handle's `est_bytes` for GPU (`GpuFrameHandle::estimate_bytes(w, h)` = 4 B/pixel, conservative; a host that knows better passes its own). One budget covers both variants; eviction, `set_budget` and `clear` drop the frame, which closes the GPU resource.
- `FakeDecoder` offers both (`set_frame_kind`), and `live_gpu_frames()` counts fake GPU frames not yet closed so tests can assert release.

## Edge cases
- A frame larger than the whole budget is returned but not stored. `set_budget` evicts immediately (memory-pressure hook).
- Out-of-range index -> `MediaError::OutOfRange`; missing codec -> `Unsupported` (UI states it plainly).
- Budget choice (default per device class) is a host decision, not made here; proxies are not planned for M1.

## Tests (`crates/media/tests/cache.rs`)
Determinism, hit skips decode, look-ahead and its clamps, LRU order, oversize frame, **budget never exceeded across 5000 random accesses (incl. shrinking the budget mid-run)**, hit-path timing.

## Results
Cache hit path (debug build, includes LRU touch): ~1.2 us/op; test asserts < 20 us to stay stable on slow CI. Release is far lower.

## Demux and probe (M1-012)
`app_media::probe(&impl Source) -> Probe` (`crates/media/src/demux/`). Detects the container by magic bytes, reads the index (MP4 `moov`) or walks cluster headers
(WebM; payloads are never read, only each block's 4-byte header) and returns, per track: WebCodecs codec string, `codec_description` bytes
(avcC / hvcC / AudioSpecificConfig / OpusHead), coded size, `rotation` (0/90/180/270 clockwise, from the `tkhd` matrix), sample rate / channels, container
timescale, duration, `nominal_fps`, `vfr`, and the **packet table** (`pts`, `dts`, `duration`, `offset`, `size`, `keyframe`) in decode order.
`Probe::media_info()` gives the `MediaInfo` summary the `Decoder` trait uses. `MemSource` wraps a byte slice (tests, fuzzing, small files).
- **Hand-rolled, no dependencies.** `mp4`/`re_mp4`/`matroska-demuxer` read through blocking `Read + Seek`; our `Source` is async (browser Blobs, network ranges), so adapting them
  means buffering whole files. A read-only parser for just the index is ~1600 lines with comments, adds no licence or wasm-size surface, and is simple to bound. Revisit if lacing turns out to matter.
- **Time (ADR 0010).** Every timestamp is `Time` ticks: `value * 705_600_000 / timescale` in 128-bit, rounded to nearest, computed from the *absolute* dts (no accumulated drift).
  30 fps in a 15360 timescale gives exactly `23_520_000` ticks per frame; WebM's millisecond timestamps stay whole milliseconds (33, 33, 34 ms) because that is what the file says.
  The first `elst` edit is applied (leading empty edit delays, first real `media_time` is subtracted), so B-frame files start at pts 0 with negative dts, like ffprobe.
- **VFR.** Video `vfr = true` when any frame step differs from the most common step by more than max(1 timescale unit, 1%) (final sample excluded; MP4 from `stts`, WebM from sorted pts).
  Then `nominal_fps` is `None`; otherwise it is the exact rational (MP4: timescale / step; WebM: `DefaultDuration`, else average), snapped to a standard rate within 0.1%.
- **Codec strings.** `avc1.PPCCLL`, `hvc1.<space><profile>.<compat>.<tier><level>.<constraints>`, `vp09.PP.LL.DD`, `av01.P.LLT.DD`, `vp8`, `mp4a.40.<aot>`, `mp3`, `opus`, `vorbis`, `flac`; unknown codecs
  return their lowercase fourcc / Matroska id and the host decides (`Unsupported`).
- **Fragmented MP4** (phones, screen recorders, browser `MediaRecorder`, `frag_keyframe+empty_moov`): when `moov` has `mvex`, or a `moof` appears, the probe walks the top-level boxes and reads each `moof` (header bytes only, never `mdat`, 256 MiB cap in total).
  Per `traf`: `tfhd` (base offset, default duration/size/flags), `tfdt` (base decode time; without it the previous fragment's end), `trun` (data offset, first-sample flags, per-sample duration/size/flags/composition offset v0 and v1); defaults fall back to `trex`.
  A sample is a keyframe unless its flags have the non-sync bit. Sample offsets are relative to the `tfhd` base-data-offset, else the start of the `moof` (every real muxer writes `default-base-is-moof`; the legacy "end of the previous traf" rule is not implemented).
  `sidx`/`mfra` are ignored (the probe reads every `moof` anyway). VFR, nominal fps and duration are computed from the fragment samples (a fragmented file has no `mvhd`/`mdhd` duration). A fragmented muxer writes no negative composition offsets, so a B-frame file starts at pts = the reorder delay, not 0.
  **Cut short:** unlike a plain MP4 (no `moov` = error), a fragmented file whose tail is missing keeps every complete fragment before the cut (a crashed recording is still importable); a `moof` or sample reaching past the end of the file ends the walk.
- **Matroska lacing (Xiph, EBML, fixed-size) is not supported** and stays a plain `Unsupported`: block timecodes are whole container units (ms), a laced block needs sub-unit timestamps from `DefaultDuration`, and it is
  essentially never used for video or for Opus/Vorbis in files from current muxers. Revisit if a real file needs it (follow-up issue).
- **Not supported (plain errors):** QuickTime sound entry v2, Matroska lacing, encrypted tracks, tracks other than video and audio (ignored). Matroska rotation (Projection) is not read: `rotation` is 0 for WebM.
- **Hostile input.** Never panics; returns `MediaError::Invalid` (malformed/truncated) or `Unsupported`. Counts are checked against bytes present, packets per track are capped (`MAX_PACKETS_PER_TRACK` = 2 M), `moov`
  at 256 MiB, tracks at 64, a sample outside the file is an error. A file cut anywhere before its index or inside its media data is an error, not a partial result.
- **WASM-safe.** `std` only, no threads/fs/time; `cargo build -p app-media --target wasm32-unknown-unknown` is clean. A host `Source` may return short reads.

### Tests (`crates/media/tests/demux.rs`)
Fixtures in `tests/fixtures/` (~70 KB total, regenerate with `make.sh`; needs ffmpeg with libx264, libvpx-vp9, libopus): H.264+AAC MP4 and MOV, display-rotated MP4, VFR MP4, VP9+Opus WebM.
Expected values were cross-checked against `ffprobe` (packet pts/dts, offsets, sizes, keyframes, rotation). Tests: exact tick timestamps, keyframes, codec strings and descriptions, MOV `wave/esds`, rotation, VFR positive and negative,
7-byte-at-a-time source, **every truncation of every fixture**, 7500 random byte corruptions (xorshift, deterministic), forged 4-billion-sample tables, unknown formats.
Fragmented MP4 (`frag.mp4`, `frag_legacy.mp4`, ffmpeg `frag_keyframe+empty_moov`, with and without `default_base_moof`): same sizes, keyframes, steady durations and sample bytes as the plain file, every truncation never panics and never loses frames as more data arrives, a 70% cut keeps the complete fragments, 3000 random corruptions, a forged 4-billion-sample `trun`.
### Fuzzing
`crates/media/fuzz` (cargo-fuzz layout, own workspace, run 60 s in CI by the non-blocking `fuzz` job): `cd crates/media && cargo +nightly fuzz run demux` (seed the corpus with the fixtures, see the target's header).

## Web decoder (M1-016)
`HostDecoder<H: PacketDecoder>` (`crates/media/src/host.rs`) is the `Decoder` for every host that decodes compressed packets itself. **Rust plans, the host decodes.**
- **Rust** (native-testable, `crates/media/tests/host.rs`): frame index to packet (presentation order), the **pre-roll** (latest keyframe at or before the target whose pts is not after it, so an open-GOP leading frame starts one GOP earlier), the packets from there through the target in decode order (`VideoRequest`), and for audio the packets covering `[start, start+count)` plus up to 4 priming packets (`AudioRequest`). Timestamps given to the host are unique microseconds (`ticks_to_us`).
- **Host** = `WebCodecsHost` (`packages/engine-client/src/decode/host.ts`, runs in the engine Worker; only engine-client touches WebCodecs): reads packet bytes with `Blob.slice` (`blob-source.ts`; a contiguous GOP is one range read, far-apart packets separate reads, a 64 MB file opens by reading a sliver), `reset` + `configure` + feed + `flush`, keeps the frame whose timestamp is the target and `close()`s every intermediate. Wasm glue: `crates/wasm/src/media.rs` (`MediaFile`, `FrameRef`); TS entry `Engine.media.open(file)` -> `MediaHandle`.
- **Frame kinds.** `gpu: true` (default) returns `DecodedFrame{kind:"gpu", frame: VideoFrame}`; `frameKind` is `"cpu"` when the host has no `VideoFrame` or `gpu:false` (RGBA via `VideoFrame.copyTo`, visible rect only). The GPU frame sits in the host's id table behind a `GpuFrameHandle` whose `Drop` calls `release(id)` = `VideoFrame.close()`; `DecodedFrame.release()` drops it. Whether the renderer can import it (`importExternalTexture`) is the render crate's capability probe (S1), not decided here.
- **Cancellation.** `Handle.videoFrame` is latest-wins: a new call bumps a ticket and calls `host.cancel()` (decoder `reset()`, generation counter), so the running seek rejects at once with `MediaDecodeError` kind `cancelled` (Rust: `MediaError::Cancelled`), queued older ones reject without running, outputs of the stale generation are closed on arrival. Callers treat `cancelled` as "ignore". All calls on one file are serialised (the wasm object is borrowed across an await).
- **Back-pressure.** At most 8 packets (`decodeQueueSize`) wait in the decoder; the feeder waits on `dequeue` and re-checks the generation each time.
- **No leaks.** `Handle.stats()` = `{received, closed, open}`; `open` is 0 once every returned frame is released (the test asserts it after seeking every frame of every fixture in random order, a 24-call scrub burst with cancellations, and GPU frames held then released).
- **Audio** returns **f32 interleaved at the project rate** (`openMedia(..., {audioRate})`, default 48000): AudioDecoder output is placed by timestamp, resampled by linear interpolation when the rate differs (identity, bit-exact, when equal), silence where nothing decoded. The Rust `Decoder::audio` still narrows to i16 for the existing trait; `HostDecoder::audio_f32` and `MediaFile.audio` keep f32. **Opus pre-skip:** Chrome drops the pre-skip from the first output after every `configure`, which mid-stream would shift audio 6.5 ms early; the host adds it back unless the request starts at the stream's first packet (`AudioRequest.from_start`). Found by the test (83 vs 88 zero crossings), fixed.
- **Errors.** Unsupported codec fails at `open` (`VideoDecoder.isConfigSupported`), kind `unsupported`, message names the codec in plain words and by string ("This device cannot decode H.265 (HEVC) video (hvc1...)"); garbage is `unsupported`/`invalid`, a decoder fault is `io`. The Tauri backend returns `unsupported` ("not available yet, native decoder M1-015").
- **Playback (M1-033):** `MediaHandle.stream(startIndex)` is a sequential decode (one decoder run, each frame decoded once, back-pressured) and `frameIndexAt(ticks)` picks frames by timestamp (VFR-correct); see `preview.md`. `videoFrame` still restarts at the keyframe per call (scrub/step).
- **Not done (follow-ups):** a decoded-frame cache around the playhead for scrubbing (M1-013), frames are returned in coded orientation (the preview applies `rotation` in the compositor; the timeline thumbnails apply it in `engineMediaHost.thumbnail`), higher-quality audio resampling than linear, VFR-to-CFR mapping (`frame_count` = packets), hardware-decode preference (`hardwareAcceleration` left at the browser default).

### Test (`tests/smoke/decode.spec.ts`, runs in `npm run smoke`; needs `npm run build:wasm`)
Headless Chromium, the harness (`decode-harness.ts`) bundled with esbuild and run in a **Worker**, on H.264/AAC MP4, MOV, fragmented MP4, VFR MP4 and VP9/Opus WebM. Frame identity: every frame of every file fetched by a **random-order seek** (seeded) is byte-identical to the same frame from an **independent linear decode** (a bare `VideoDecoder`, packets front to back, no seeking), indices and pts are right and strictly increasing, and all frames of a file are distinct (so a neighbour swap cannot hide). Plus: cancellation burst, zero open frames, GPU handle lifetime (`instanceof VideoFrame`), audio length / 440 Hz crossings at 48 and 44.1 kHz, 64 MB file read < 1 MB, unsupported-codec message. Unit tests: `tests/unit/decode.test.ts` (errors, range grouping, stale abort, resample/assemble).
**Numbers (headless Chromium 1243 in a 4 vCPU sandbox, software decode, no GPU; 160x120 fixtures, GOP 15 so not representative of 1080p):** seek p50 about 3-4 ms, p95 about 4-6 ms. The 1080p budget (S1: < 50 ms warm) is NOT judged here; it needs reference hardware (ADR 0004 "must be confirmed").

## Waveform peaks and thumbnails (M1-013)
**Rust: `app_audio::peaks`** (`crates/audio/src/peaks.rs`; PCM in, no I/O). `PeaksBuilder::push(&[i16])` takes interleaved PCM in any chunk size and keeps the min/max envelope across all channels per **256-frame bin**; `Peaks` derives a power-of-two pyramid above it (512, 1024, ... frames per bin, up to level 20). `Peaks::columns(start_frame, frames_per_px, count)` returns one `[min, max]` per pixel column from the coarsest level not wider than a pixel (`min > max` = no data yet), so drawing costs O(pixels) however long the clip is.
- **File format** (`peaks/<fingerprint>.bin`, header in the module docs): `OCPK`, version 1, flags (bit 0 = complete), base 256, sample rate, frames, then `[i16 min, i16 max]` per bin. Only level 0 is stored (4 B per 256 frames, about 2.6 MB per hour of audio at 48 kHz, 1/64 of mono PCM); upper levels are derived on load in one pass. The reader checks every length, refuses newer versions, never panics (tested with every truncation, forged counts, bit flips). The container keeps the reserved `peaks/<media id>.bin` entry for a later bundling of this file (project-file.md); the cache is the source of truth for now.
- **Partial and resumable**: `snapshot()` is a valid file flagged incomplete (the partial bin included); `PeaksBuilder::resume(bytes)` drops a trailing partial bin and continues from `next_frame()` (a multiple of 256), so an interrupted job costs at most one chunk.
- **Speed**: 60 s of 48 kHz stereo in 1.8 ms (about 34,000x realtime, release, `cargo test --release -p app-audio throughput -- --ignored --nocapture`). The real cost is the decoder, not this.
- **Engine API**: `Engine.peaks.begin(sampleRate, channels, resume?) -> PeaksJob {nextFrame, push, snapshot, finish, dispose}` and `Engine.peaks.open(file) -> PeaksView {sampleRate, frames, complete, columns(), close()}`; wasm classes `PeaksJob` / `PeaksView`, Tauri commands `peaks_job_*` / `peaks_view_*`. (Tauri currently receives PCM as JSON number arrays; once the native decoders land, decoding and extraction should stay in Rust and never cross IPC: follow-up.)

**Web layer (`apps/web/src/media/`)**
- `MediaHost` (`host.ts`) is what the media layer needs from a decoder: `audioFormat`, `readAudio(start, frames)`, `thumbnail(seconds, w, h)`. **`engineMediaHost(open)` (`engine-host.ts`) adapts an `Engine.media` handle (M1-016: f32 PCM to i16, thumbnails from `videoFrame(frameIndexAt)`; rotation not applied yet) but is **not wired to the media bin yet** (follow-up: resolve each `MediaRef` to the bin's open handle). Until then `Timeline.tsx` serves only the sample project's synthetic media (`FakeMediaHost` behind `onlyFixtures`); imported files keep placeholders, never made-up data.
- `extractPeaks` (`peaks-job.ts`): decodes 2 s chunks, pushes them to the builder, publishes a snapshot at most every 400 ms (cache + `onFile`), yields to the event loop between chunks, honours an `AbortSignal` (the partial file stays cached) and resumes from a cached partial file. A complete cached file short-circuits without decoding. `WaveformService` runs at most 2 jobs at once and parses each published file into a `PeaksView`.
- **Cache** (`cache.ts`): `MediaCache` over a `BlobStore`: OPFS in browsers (the webview inside the Tauri shells has it too, so the shells use it for now rather than a native app cache dir: follow-up if a native decoder wants to write there), memory otherwise. Keys are `peaks/<fp>.bin` and `thumb/<fp>/<interval>/<k>.webp`; `fp` is the media's content hash, else its locator. LRU by recency with a **256 MiB default limit**; an entry larger than the whole limit is not stored; a failing store only means a recompute.
- **Thumbnails** (`thumbs.ts`): 160x90 WebP (quality 0.72) at the step from `INTERVALS` (0.25 s ... 40 min, neighbouring steps at most 2.5x apart) that makes a slot at least one thumbnail wide at the current zoom; produced lazily for visible slots only (3 parallel, newest request first, 48 queued at most), kept as `ImageBitmap`s (600 in memory, oldest evicted and closed) and on disk.

**Wiring (M1-013b):** `importedMediaHost(engine, fileOf)` adapts `Engine.media` handles to `MediaHost` using the media bin's `fileOf`; `Timeline` routes `fixture:` uris to the synthetic host and everything else to it (`routeMedia`). Thumbnails honour `MediaHandle.info.video.rotation` (clockwise degrees; 90/270 swap the output to portrait). Unit tests: `tests/unit/engine-host.test.ts` (`thumbPlan`, host); smoke: `tests/smoke/media-bin.spec.ts` ("imported clip's waveform is real"). Handles are not closed when media leaves the project yet (follow-up).

## Tests (M1-013)
Rust (`crates/audio`): level 0 against brute force for any chunking, every pyramid level against brute force, column queries (missing data, before start, zoomed in), snapshot then resume equals one pass, file round trip, every truncation, forged counts and bit flips refused, empty and 1-frame input. TypeScript (`tests/unit/media-cache.test.ts`): LRU and limit, restart, failing store, fingerprint, interval choice, `extractPeaks` progress, cache hit, cancel and resume.

## Native decoder (desktop, M1-015)
`Engine.media` in the Tauri shell is libav (`apps/desktop/native-media`, ADR 0004 "S4 results") behind the same `PacketDecoder` / `HostDecoder` as the web: the Rust demuxer plans packets, libav decodes them (CPU RGBA frames, `frameKind: "cpu"`). Same `MediaFileInfo`, same errors (`unsupported` names the codec). A `Blob` with a `path` (dialog / drop) is decoded in place; any other is staged to a temp file first. The first request in a GOP decodes the whole GOP and caches its raw frames (<= 384 MB), so sequential access is linear. Opus mid-stream alignment is within 1 ms (container timestamps). Hardware decode and GPU frames: follow-up. The `native-media` cargo feature is off by default; without it the commands do not exist and `media.open` rejects `unsupported`.

## Device seek numbers (owner, 2026-11-23, `/diagnostics`, hardware decode)
| Device | decode fps | GOP 30 p50 / p95 | GOP 150 p50 / p95 |
|---|---|---|---|
| Windows laptop, Intel UHD 630, Chrome 157 | 720 | 37.6 / 60.7 ms | 130 / 202 ms |
| Galaxy S24 (Xclipse 940), Chrome 157 | 234 | 58.5 / 88.4 ms | 239 / 376 ms |
Random access always restarts at a keyframe, so long GOPs (phones) cost 130 to 240 ms: the preview covers that with stand-ins and decode-ahead (`preview.md`), not by changing the decoder.

## Stills (pictures) as clips
A picture on the timeline is a **one-frame clip**: `Engine.media.open` sniffs the first bytes (`decode/still.ts` `isImageHead`: PNG, JPEG, GIF, WebP, BMP, AVIF, HEIC; by content, never by name or MIME type) and, for a picture, returns a handle whose `info.video` has `packets: 1`, `frameIndexAt` is always 0 and `videoFrame(any index)` is the one decoded picture. So the preview (Worker), the thumbnails and the export (Worker) need no special case: a 3 s still is 90 repeats of frame 0 (`blob-media.ts` holds the frame instead of decoding again). The browser decodes it (`createImageBitmap`, which applies the EXIF orientation); web frames are `VideoFrame`s (GPU path), CPU RGBA when `VideoFrame` is missing. Desktop: `createTauriMedia.open` reads the file through `desktop_read_range` and decodes it in the webview with CPU frames, so the preview bridge (`NativeMediaBridge`) ships them like any native frame. A picture the device cannot decode (HEIC outside Safari) is `unsupported` ("This device cannot open this kind of picture."). Its length on the timeline is the project's (`STILL_SECONDS` = 3 s at import, was 5 s until audit 6). Tests: `tests/unit/still.test.ts`, `tests/smoke/stills.spec.ts`.



## Audio-only containers: WAV and MP3 (UX r15, lane C)
- **Demux** (`crates/media/src/demux/wav.rs`, `mp3.rs`), pure `std` like the others, hostile-input tested (`crates/media/tests/demux.rs`, plus two real ffmpeg fixtures `tone.mp3` / `tone.wav`). `probe` sniffs `RIFF....WAVE` and an ID3 tag or MPEG sync; the result is a `Probe` with one audio track, `ContainerFormat::Wav` / `Mp3`.
- **WAV**: PCM `u8`, `s16`, `s24`, `s32` and IEEE `f32` (also WAVE_FORMAT_EXTENSIBLE), 1 to 8 channels, 8 to 384 kHz; a streamed file (data size 0 or too large) runs to the end of the file. The data chunk is cut into 4096-frame packets (codec strings are WebCodecs' `pcm-*` names, no description). Anything else (ADPCM, A-law, 4-bit ...) is `Unsupported` with a "convert it" message.
- **MP3**: MPEG-1/2/2.5 Layer III. ID3v2 skipped, every frame header walked (payloads never read; a 256 KiB window), a Xing / Info / VBRI first frame dropped, a broken header resynced within 64 KiB, trailing ID3v1 / APE ignored. Sample rate or channel changes mid-file end the stream there. Layers I and II say "This is MP1 or MP2 audio". **Not done: encoder delay / gapless trimming** (LAME's 1105-sample delay is audible only as a few ms of lead-in; a later change can read the LAME tag).
- **Decode**: WAV needs no codec: `WebCodecsHost.decodeAudio` converts `pcm-*` bytes to f32 planes (`pcmPlanes`, unit-tested) and the existing `assemble` places them. MP3 uses `AudioDecoder` `mp3` (Chrome, Edge, Safari, Firefox all ship it; `isConfigSupported` is checked at open and an unsupported browser gets the usual "cannot decode MP3" message). Desktop: libav `mp3` and `pcm_*` decoders (`native-media/src/decode.rs` `codec_id`; **compiled only with libav, not built in this lane's sandbox**, the mapping is a table). Patents: MP3's expired in 2017 (ADR 0004 policy unchanged; the decoder is the platform's).

## Non-square pixels (M5 lane AL)
An MP4 `pasp` box (an HDV camcorder clip: 1440x1080 with 4:3 pixels, shown 1920x1080) is read into `Track::pixel_aspect` (reduced; (1, 1) when absent or beyond 4:1) and reaches the UI as `TrackInfo.pixelAspect`. Every place that sizes the picture widens the coded width with `widened()` / `uprightSize()` (`packages/engine-client/src/render.ts`): the probed media width (so the project canvas and `fit` use the shown shape), the bin poster, timeline thumbnails, and the `display` size every preview and export layer is placed at. Decoders keep the coded size. Matroska `DisplayWidth` / `DisplayHeight` (lane AO, FU-39) give the same answer: the pixel shape is `display_w * height : display_h * width`, reduced the same way, and a file with no Display elements (or the stored size) is square.

## Format support matrix and refusal messages (M2.1 T1-08, R-06)
**Code:** `apps/web/src/media/formats.ts` (`FORMAT_MATRIX`, pure; strings in `apps/web/src/i18n/en/formats.json`). `probe.ts` passes every engine refusal through `explainFailure`, which reads the file's first 4 KiB (by content, never the name, except SVG text) and the codec the engine named, and returns a `FormatRefusal` for a matrix row this platform refuses. The bin card shows `refusalText` (headline + next step); the engine's own sentence (codec string, fourcc) stays behind Details. Per-platform policy: ADR 0004 "Format support matrix".

**Cells:** `yes`; `device` = depends on the device or OS, decided at runtime by `VideoDecoder/AudioDecoder.isConfigSupported` at open (the capability probe; `/diagnostics` shows the same per codec); `still` = imports as a still picture; `no` = refused with a message.

| Row | Chrome/Edge | Safari | Firefox | Desktop app | Test |
|---|---|---|---|---|---|
| MP4, MOV, M4A (our demuxer) | yes | yes | yes | yes | unit + smoke |
| WebM, **MKV** (Matroska demux, `crates/media/src/demux/matroska.rs`, DocType `webm` or `matroska`) | yes | yes | yes | yes | unit + smoke (VP9/Opus and H.264/AAC in MKV) |
| MP3, WAV | yes | yes | yes | yes | unit + smoke |
| Ogg Opus (voice notes: WhatsApp, Telegram, Android recorders) | yes | device | yes | yes | Rust `demux/ogg.rs` (exact length from TOC bytes and the end granule); a packet over any number of pages is joined again (`Packet::skip` is the list of page headers to drop, in the range's own coordinates; lane AO); smoke |
| AVI, MPEG-TS (.ts/.mts/.m2ts), MPEG-PS, WMV, FLV, Ogg Vorbis / FLAC in Ogg, FLAC files, AIFF | no | no | no | no | unit; smoke for AVI, FLAC, Ogg Vorbis |
| H.264 | yes | yes | yes | yes | unit + smoke |
| H.265 (HEVC) | device (hardware on Windows, Mac, Android) | yes | device (Windows) | yes (libav) | unit + smoke (refused here) |
| VP9, VP8 | yes | device | yes | yes | unit + smoke (VP9) |
| AV1 | yes (software) | device (recent Apple chips) | yes | device (libav build) | unit + smoke |
| ProRes (apco/apcs/apcn/apch/ap4h/ap4x, named "ProRes 422 HQ" etc.), DNxHD, MPEG-4 Part 2, Motion JPEG, DV | no | no | no | yes (libav) | unit; smoke for ProRes |
| AAC | yes | yes | device | yes | unit + smoke |
| Opus | yes | device | yes | yes | unit + smoke |
| MP3, PCM | yes | yes | yes | yes | unit + smoke |
| Vorbis | yes | no | yes | yes | unit |
| FLAC (in MKV/MP4) | yes | device | yes | yes | unit |
| AC-3, E-AC-3, ALAC | no: in a video, the picture imports muted with a note (FF-1); a sound-only file is refused | no (same) | no (same) | yes (libav) | unit; smoke (AC-3 in MP4) |
| JPG, PNG, WebP, BMP | yes | yes | yes | yes | unit + smoke |
| GIF | still | still | still | still | unit + smoke (animated: note) |
| AVIF | yes | device (16+) | yes | device (webview) | unit + smoke |
| HEIC | no | yes | no | device (macOS webview) | unit + smoke (refused here) |
| TIFF | no | yes | no | device | unit |
| SVG | no | no | no | no | unit + smoke |

**Messages** (exact text in `formats.json`; `{on}` is "this browser" or "this computer"):
- Codec refused: "This video uses H.265 (HEVC), which this browser can't play." / "The sound in this file uses Dolby Digital (AC-3), ..." (a sound-only file); a video with such a sound imports muted: "clip.mp4 came in without sound: its sound (Dolby Digital (AC-3)) can't play in this browser. The picture works. ..." and its card reads "H.264 + AC-3 (muted)" (FF-1) / picture: "This picture is HEIC, which this browser can't open."
- Format no platform reads: "OverCut can't open AVI files yet."
- Next step: "Open it in {where}, or convert it to {target}." when another platform opens it (one place: Chrome when support depends on the device, else Safari, Firefox, then the desktop app), otherwise "Convert it to {target}, then import that." Targets: H.264 (MP4), AAC (M4A) or WAV, JPG or PNG, PNG for SVG.
- Animated GIF: it imports as a still and a toast (and the screen reader) says "{name} is an animated GIF. It comes in as a still picture (its first frame)." A moving GIF clip needs `ImageDecoder` frames in `decode/still.ts` (follow-up).

**Edge cases:** a codec the matrix does not know keeps its own code ("This video uses cvid, ...") and only offers conversion. A file of a format that works here but fails (cut short, garbage with an .mp4 name) is not a format refusal: it keeps "Can't read x. It may be damaged ...". Cancelled and I/O errors pass through. The platform is the desktop app whenever the engine is Tauri; otherwise from the user agent (iOS Chrome counts as Chromium: its WebKit is the same, the message stays true enough and names Safari where it matters). A GIF is scanned for a second frame in its first 4 MiB (block walk, nothing decoded).

**Tests:** `tests/unit/formats-matrix.test.ts`: one case per matrix row (a row without a case fails), each recognised from bytes or codec, refused on exactly the platforms where it is `no`/`device` with its name in the sentence, the owner's sentences word for word, damaged/cancelled pass-through, ProRes flavours, user agents, GIF animation (real fixture, cut-short files). `tests/smoke/formats.spec.ts` (desktop and phone): 15 rows that open in headless Chromium (cards with codec, no error) and 7 refused rows (exact sentence on the card, fourcc only in Details, announced, "0 clips"). Fixtures: `tests/fixtures/formats/make.sh`, each < 310 KB.

## Unsupported sound in a playable video (FF-1, M2.1 final fixes)
- **Behaviour** (web): when a file has a picture this browser decodes and a sound it cannot (`AudioDecoder.isConfigSupported` says no: AC-3, E-AC-3, ALAC in Chromium), `createWebMedia.open` leaves the sound out instead of refusing the file: `MediaFileInfo.audio` is absent and `mutedAudio` holds the sound's codec string. The clip imports as picture only (no linked sound clip), plays, and the bin announces once "<name> came in without sound: its sound (<codec as people know it>) can't play in this browser. The picture works. To keep the sound, convert the file to MP4 with AAC sound, or open it in the OverCut desktop app."; the card's codec reads "H.264 + AC-3 (muted)". The desktop app decodes these sounds (libav), so it never mutes.
- **Edge cases**: a sound-only file with such a codec is still refused with the codec named (nothing would be left). An unsupported picture is still refused whole, whatever the sound.
- **Before**: the whole file was refused because of its sound (audit FF-1).
- **Tests**: smoke `tests/smoke/formats.spec.ts` "FF-1" (`tests/fixtures/formats/h264_ac3.mp4`, 1 s 160x90 H.264 + 2 ch AC-3, 20 KB, made by `tests/fixtures/formats/make.sh`): imports, only a video clip on the timeline, the note names Dolby Digital (AC-3), the card says muted, the playhead moves on Play.

