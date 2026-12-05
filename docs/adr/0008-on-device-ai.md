# 0008 AI runs on-device, models on demand
**Status**: accepted (S6 results below; lead decision 2026-12-05, M3 T1-02)

**Decision.** All AI features run locally with open-weight models fetched on demand (checksummed, versioned, removable, size and licence shown), using WebGPU/ONNX-WASM on the web and native runtimes in apps. Each task has quality tiers selected by device capability. Tasks produce ops so results are editable and undoable. Models whose licence forbids free redistribution or commercial use of outputs are not shipped. Cloud AI is never required; optional bring-your-own-key integrations (AI-14) are post-1.0 and visibly off-device.

**Consequences.** (+) privacy, offline, zero server cost. (-) large downloads, slower than datacentre GPUs on weak devices (mitigated by tiers and background jobs), model-licence review is part of adding any model.

## Results (S6, 2026-12-04)
Spike M3 T1-01. Method, raw numbers and the laptop reasoning: [docs/m3/s6-stt.md](../m3/s6-stt.md); bench: `tests/perf/s6-stt.mjs` and `tests/perf/s6-candle/`. **Container numbers** (Xeon, 4 vCPU, AVX-512, no GPU), 10 min English clip from LibriSpeech test-clean (64 utterances, 40 speakers), long-form, greedy decoding. Multilingual Whisper weights (MIT, 99 languages).

| Runtime | Tier (weights) | Download | Peak RAM | 10 min clip | RTF | WER (published*) | Word times | Projected laptop |
|---|---|---|---|---|---|---|---|---|
| ONNX Runtime native (MIT) | tiny (fp32) | 154 MB | 1.1 GB | 28 s | 0.047 | 6.3 % (7.5) | yes (`_timestamped` export + DTW) | ~1.4 min |
| ONNX Runtime native | base (fp32) | 293 MB | 1.6 GB | 50 s | 0.083 | 5.8 % (5.0) | yes | **~2.5 min** |
| ONNX Runtime native | small (fp32) | 971 MB | 3.5 GB | 123 s | 0.204 | 3.1 % (3.4) | yes | ~6 min |
| ONNX Runtime Web, WASM, 4 threads (Chromium) | tiny (fp32) | 154 MB + 24 MB runtime | 1.4 GB | 65 s | 0.108 | 6.3 % | yes | **~2.2 min** |
| ONNX Runtime Web, WASM | base (fp32) | 293 MB | 2.0 GB | 118 s | 0.196 | 5.8 % | yes | ~3.9 min |
| ONNX Runtime Web, WASM | small (fp32) | 971 MB | 4.3 GB | 340 s | 0.566 | 3.1 % | yes | ~11.3 min |
| candle 0.11 native (MIT/Apache-2.0) | tiny / base / small (fp32) | 154 / 293 / 969 MB | 0.6 / 0.9 / 2.3 GB | 143 / 322 / 792 s | 0.24 / 0.54 / 1.32 | 7.9 / 4.3 / 7.1** % | no (needs a patched model + our DTW) | ~7 / ~16 / ~40 min |
| candle wasm32-wasip1 + SIMD128, 1 thread (Node WASI) | tiny (fp32) | 154 MB + 2.4 MB runtime | n/a | crashed (Node WASI SIGSEGV on clips >= 2 min) | ~0.57 on a 10 s clip only | n/a | no | not projected |

\* Whisper model cards, short-form test-clean. \*\* Bench-decoder deletions, not the model (s6-stt.md). Projection: native x3 (AVX-512 here, AVX2 on a 10th-gen i5), WASM x2 (4-wide SIMD on both). int8 (`q8`) variants were measured and are **slower and less accurate on CPU** in every case (tiny q8 loops: 45 % WER); they only shrink download and memory. whisper.cpp (MIT) was not measured: building it was refused by the session's permission policy.

**Findings.**
1. ONNX Runtime is 3-6x faster than candle on the same CPU and weights; candle loses in decoding (no self-attention KV cache in candle-transformers' Whisper) and has no word timings. One ONNX file serves both platforms with identical output (same WER native and web).
2. Exit bar (10 min in < 3 min on the Windows laptop): **met by base on desktop (native ORT) and by tiny on the web (WASM)**; base on a WASM-only browser projects to ~3.9 min and misses. WebGPU could change the web picture but was not measurable here (no GPU).
3. Size bar (default tier <= 150 MB): tiny fp32 is 154 MB (at the bar); base fp32 is 293 MB. Quantising to int8 meets the size but costs speed and accuracy on CPU, so it is not the answer; fp16 weights stored as download format (base ~147 MB) and widened to fp32 at install is the untested candidate.
4. Word timings work (DTW over cross-attention), at no measurable extra cost per window, but transformers.js 3.8.1's long-form chunk merge corrupts them; our pipeline must own windowing.
5. GitHub release assets send no CORS headers (checked: neither the `github.com/.../releases/download` redirect nor `release-assets.githubusercontent.com` returns `Access-Control-Allow-Origin`), so **the web app cannot fetch models straight from release assets**. The desktop app can. The web needs a same-origin route (e.g. a rewrite/proxy on the app's own host) or another CORS-enabled mirror: an owner decision.

**Recommendation** (for the lead to accept).
- **Runtime: ONNX Runtime on every platform.** Web: onnxruntime-web in the engine Worker (WASM SIMD + threads now, WebGPU execution provider when the device has it). Desktop: native ONNX Runtime from Rust (the `ort` crate, MIT/Apache-2.0, in `apps/desktop/src-tauri`, never in `app-core`). One ONNX model set, so one registry and one set of checksums.
- **Pipeline in Rust, inference behind a trait.** `crates/ai` owns everything that is logic: log-mel, the 30 s seek loop, OpenAI's timestamp rules, greedy decoding, word timings (DTW over the alignment heads), and turning segments into caption ops. It calls a small `SpeechModel` trait (`encode(mel) -> features`, `decode_step(tokens, features, cache) -> logits + cross-attention`) implemented by an ORT-web backend (JS, via engine-client) and an ORT-native backend (Tauri). This keeps one decoding behaviour everywhere, unit-testable without a model, and avoids transformers.js's long-form bugs. Use transformers.js only as a reference, not as a dependency.
- **Tiers by device**: `tiny` default on the web without WebGPU and on phones; `base` default on desktop and on web with WebGPU (pending a lab measurement); `small` optional "best quality" on desktop (6 min per 10 min on the laptop, 3.5 GB). Multilingual weights everywhere (TX-05 needs 50+ languages); the language is auto-detected or chosen.
- **Weights in fp32 at runtime.** No int8 for Whisper on CPU.

**Model-manager shape this implies** (for T1-02).
- Registry entry: `{ id: "whisper-base", task: "stt", tier, version, format: "onnx", files: [{ name, url, sha256, bytes }], runtime_bytes, peak_ram_bytes, licence: "MIT", languages, word_timestamps: true }`. Encoder and decoder are separate files (the decoder is the `_timestamped` merged export with cross-attention outputs).
- Lifecycle: explicit user action to download (size and licence shown first), streamed to OPFS on the web and to `<app data>/models/<id>/<version>/` on desktop, SHA-256 verified before use, resumable, cancellable, removable, listed with its size; every request goes into the network log (XT-06). Offline after download.
- Capability probe picks the default tier: RAM, `navigator.gpu` (WebGPU), cross-origin isolation (threads), native vs web.
- Jobs run in the background in chunks with progress and cancel; results become ops (captions on a text track), never direct state.
- Hosting: release assets for desktop; the web route waits on finding 5.

**Files to mirror into the release assets** (fp32 ONNX with cross-attention outputs, from Hugging Face `onnx-community`; the SHA-256 is the LFS object id at the pinned revision; licence inherited from OpenAI's MIT weights, to re-check when added to the registry). Each model also needs its small JSON files (`config.json`, `generation_config.json`, `preprocessor_config.json`, `tokenizer.json` 2.48 MB, `tokenizer_config.json`, `added_tokens.json`, `special_tokens_map.json`, `vocab.json`, `normalizer.json`; ~3.9 MB together), pinned by the same revision.

| Model (revision) | File | Bytes | SHA-256 |
|---|---|---|---|
| `whisper-tiny_timestamped` (`517244293732ee2d58139af5814231b7e6830a0d`) | `onnx/encoder_model.onnx` | 32,894,434 | `8944ec04111e040305cdb07ac97f50363024255bf0bdc67ab93ecb76645f31ae` |
| | `onnx/decoder_model_merged.onnx` | 118,664,208 | `af18473ff5c662308f6b25b6cbe371c8b5160da3d08f3b5c25124851451c56d2` |
| `whisper-base_timestamped` (`608c49e61301901684bc36cac8f74b95ff6b5a8e`) | `onnx/encoder_model.onnx` | 82,451,730 | `7fcea817bb2be4d86729b521e5a7fcbec28fa743edfed67e882b33ff15852540` |
| | `onnx/decoder_model_merged.onnx` | 208,686,733 | `cec3e1ce94220497665b629710fb24f049025d4f88673563f38e475af6b8a06d` |

Source URL pattern: `https://huggingface.co/onnx-community/<model>/resolve/<revision>/<file>`. The benchmark ran the non-`_timestamped` fp32 exports for speed and WER; the `_timestamped` ones add cross-attention outputs to the same weights (word-timing cost measured on base q8 only).

**Not measured** (proposed follow-ups): WebGPU (no GPU in the container); real reference devices (laptop, Mac, phones), so every "projected" number is an estimate; whisper.cpp; word-time accuracy against forced alignment; non-English WER (multilingual tiny/base are weak on low-resource languages); fp16-download-then-widen; the `_timestamped` fp32 exports end to end; a candle decoder with a self-attention KV cache.

## Desktop runtime (M3 T1-02b, 2026-12-05)
Native ONNX Runtime in the Tauri shell (`apps/desktop/src-tauri/src/speech.rs`), as recommended above.
- **Crate**: `ort` `=2.0.0-rc.15` (MIT OR Apache-2.0), `default-features = false`, feature `load-dynamic` only. The shell links nothing at build time (no `download-binaries`: its CDN is not reachable from every build machine, and a linked runtime would make the shell fail to start without it); it `dlopen`s ONNX Runtime when captions first run. No `api-*` feature, so any runtime from 1.17 on loads; a runtime that cannot be loaded is an error the page sees (it then keeps the web path), never a crash. Pinned exactly while ort 2.0 is a release candidate.
- **Runtime binary**: ONNX Runtime (MIT, Microsoft), the official CPU build, 1.31.1 here (the same release as onnxruntime-web 1.31.1, so both platforms run the same kernels). Looked for, in order: `ORT_DYLIB_PATH`, the app's resources folder, beside the executable (and macOS `Frameworks`), `<app data>/runtimes/onnxruntime/`. Its licence permits redistribution with the app (MIT notice kept in the bundle). **Not yet shipped**: putting `libonnxruntime.{so,dylib}` / `onnxruntime.dll` (about 25-30 MB per platform, pinned version + SHA-256) into the installers is a release-workflow change (process files), proposed as a ledger row; until then a desktop install runs the web path unless the runtime is placed in one of those folders. Tests take it from `ORT_DYLIB_PATH` or `~/.cache/overcut/runtime/`; the PyPI wheel `onnxruntime==1.31.1` (manylinux x86-64, SHA-256 `1f3dea47…d536`) carries the Linux library when GitHub release assets are not reachable.
- **Models**: from the desktop model store (`<app data>/models/<id>/<version>/`, ADR finding "Model-manager shape"). Default **base** (`whisper-base_timestamped`); **tiny** when only tiny is installed. The same encoder + merged `_timestamped` decoder files as the web, fp32.
- **Measured** (this container: Xeon, 4 vCPU, no GPU; 4 intra-op threads; `cargo test --release --test speech_native`). JFK 11 s fixture: base load 1.9 s, recognition 0.7-0.8 s (RTF 0.06-0.07), peak RSS 0.93 GB, WER 0 %, word starts/ends within 0.22 / 0.18 s; tiny load 1.2 s, RTF 0.03-0.04, 0.58 GB, WER 0 %, within 0.22 / 0.19 s. 10 min clip (the fixture repeated with 1 s pauses; repetitive speech, so RTF is lower than on S6's LibriSpeech clip): base 24.7 s (RTF 0.041), peak RSS 1.08 GB; tiny 12.8 s (RTF 0.021), 0.74 GB. For comparison, the web path (onnxruntime-web, tiny, 4 threads, Node) needs RTF 0.14 on the same 11 s clip: native base is about 2-3x faster than the web's tiny and the more accurate model (S6: 5.8 % vs 6.3 % WER).
