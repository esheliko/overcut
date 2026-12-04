# S6: on-device speech to text (M3 T1-01)

Spike for ADR 0008. The question is which runtime and model turn speech into captions on the user's device, on the web and on desktop, and at what cost. Decision and recommendation: [ADR 0008, Results](../adr/0008-on-device-ai.md#results-s6-2026-12-04). This file holds the method and the raw numbers.

**All numbers are container numbers** (cloud container, 2026-12-04): Intel Xeon @ 2.10 GHz (Sapphire/Emerald Rapids class: AVX-512, AVX-512 VNNI, AMX), 4 vCPU, 15 GB RAM, no GPU. They are **not** reference-device numbers; the laptop projection below says how they transfer.

## Method
- **Test set.** LibriSpeech test-clean (CC BY 4.0, openslr.org/12). A fixed ~10 min clip: speakers in sorted order, round-robin, each speaker's utterances in sorted order, until 600 s; utterances joined with 0.5 s of silence. Result: 64 utterances, 40 speakers, 600.1 s, 1477 reference words. `node tests/perf/s6-stt.mjs prepare` rebuilds the same clip from the same tarball.
- **One clip, two measurements.** The 10 min clip is both the speed test and the WER test, transcribed long-form (30 s windows), which is how captions run. Published Whisper WERs are per utterance (short-form) with OpenAI's text normaliser, so our WER is close to them but not identical. Our normaliser lowercases, strips punctuation, spells out digits (years as "eighteen fifty") and expands mr/mrs/dr/st (`normalize()` in the script).
- Browser tiny and small fp32 were run twice (the first run predates the memory sampler); the table shows the second run. Run-to-run spread was ~5-7 % (tiny 0.103 / 0.108, small 0.528 / 0.566).
- **RTF** = transcription time / audio time, model already loaded (load time is its own column). **Peak RSS** = highest VmHWM of the process doing the work (for Chromium, the largest process: the renderer holding the WASM heap). **Download** = the files the runtime needs (weights, tokenizer, configs), not the runtime itself.
- **Decoding.** Greedy, language forced to English, no temperature fallback, no conditioning on previous text, segment timestamps on. The same settings on every candidate.

### Candidates
| Candidate | What it stands for | How it ran here |
|---|---|---|
| **candle 0.11.1** (Rust, MIT/Apache-2.0) + Whisper safetensors | One Rust code path in `crates/ai`, native in Tauri and wasm in the browser | `tests/perf/s6-candle` (own workspace, not a member): native release build, 4 threads; and `wasm32-wasip1` + SIMD128 under Node's WASI (single thread: WASI has no threads) |
| **ONNX Runtime native** 1.21 via transformers.js 3.8.1 (MIT / Apache-2.0) + onnx-community Whisper ONNX | ORT inside the desktop app (Rust `ort` crate or a sidecar) | `onnxruntime-node`, CPU execution provider, 4 threads |
| **ONNX Runtime Web** (WASM, SIMD, 4 threads) via transformers.js 3.8.1 | The browser path today (WebGPU when present) | Headless Chromium, cross-origin isolated page served locally, `device: "wasm"`; models loaded from the local server only |
| whisper.cpp (MIT) | C++ native + its own wasm build | **Not measured**: building it from source was refused by this session's permission policy. Published numbers only (below) |

Weights: `openai/whisper-{tiny,base,small}` (MIT) for candle; `onnx-community/whisper-{tiny,base,small}` (ONNX exports of the same MIT weights) for ORT. `fp32` = full precision; `q8` = the repo's int8 dynamic-quantised file; `fp32/q8` = fp32 encoder + int8 decoder. All multilingual models (99 languages), run in English.

## Raw results (container, 10 min clip)
| Runtime | Tier | Weights | Download MB | Peak RSS MB | Load s | 10 min clip s | RTF | WER % |
|---|---|---|---|---|---|---|---|---|
| ORT native | tiny | fp32 | 154 | 1087 | 1.7 | 28 | 0.047 | 6.29 |
| ORT native | tiny | fp32/q8 | 66 | 807 | 0.8 | 58 | 0.097 | 9.94 |
| ORT native | tiny | q8 | 43 | 645 | 1.0 | 76 | 0.127 | 45.10 (loops) |
| ORT native | base | fp32 | 293 | 1560 | 2.4 | 50 | 0.083 | 5.75 |
| ORT native | base | fp32/q8 | 139 | 1270 | 1.2 | 88 | 0.146 | 8.86 |
| ORT native | small | fp32 | 971 | 3464 | 5.4 | 123 | 0.204 | 3.11 |
| ORT native | small | fp32/q8 | 512 | 2543 | 2.9 | 181 | 0.302 | 3.11 |
| ORT native | small | q8 | 252 | 1748 | 2.3 | 166 | 0.277 | 6.09 |
| ORT Web WASM (Chromium) | tiny | fp32 | 154 | 1363 | 3.2 | 65 | 0.108 | 6.29 |
| ORT Web WASM (Chromium) | base | fp32 | 293 | 2038 | 4.2 | 118 | 0.196 | 5.75 |
| ORT Web WASM (Chromium) | base | fp32/q8 | 139 | 1021 | 2.7 | 156 | 0.260 | 7.17 |
| ORT Web WASM (Chromium) | small | fp32 | 971 | 4287 | 10.5 | 340 | 0.566 | 3.11 |
| ORT Web WASM (Chromium) | small | fp32/q8 | 512 | 2157 | 5.5 | 393 | 0.656 | 6.49 |
| candle native | tiny | fp32 | 154 | 552 | 0.2 | 143 | 0.238 | 7.91 |
| candle native | base | fp32 | 293 | 882 | 0.4 | 322 | 0.537 | 4.26 |
| candle native | small | fp32 | 969 | 2333 | 4.2 | 792 | 1.320 | 7.10 (deletions, see below) |
| candle wasm32-wasip1 + SIMD128 (Node WASI, 1 thread) | tiny | fp32 | 154 | n/a | 0.4 | **crashed** | ~0.57 on a 10 s clip only | n/a |

**candle wasm did not complete**: Node's WASI host segfaults (SIGSEGV) on every clip of 2 min or more (a single 10 min run died at ~6.7 min; splitting into ~2 min parts did not help); a 10 s clip runs (5.7 s, of which encoder 2.5 s, decoder 3.1 s). That 10 s figure is indicative only: single-threaded, short windows, and not a browser. A browser build (wasm-bindgen + wasm-bindgen-rayon threads) was out of scope; it would still carry the decoding cost seen natively.

Runtime payload on top of the model: ORT Web's `ort-wasm-simd-threaded.jsep.wasm` is 21.6 MB (it includes the WebGPU kernels) plus 2.3 MB of transformers.js; the candle bench compiles to a 2.4 MB `.wasm` (SIMD128).

Published reference (Whisper model cards, LibriSpeech test-clean, short-form, OpenAI normaliser): tiny 7.5, base 5.0, small 3.4 % WER. Our fp32 ORT numbers (6.3 / 5.75 / 3.1) sit within about one point of them, so the pipeline is sound. whisper.cpp publishes no long-form test-clean WER; its own bench reports encoder times only, so it is not in the table.

### What the numbers say
- **ORT is the fastest CPU runtime by a wide margin**: 3 to 6 times candle on the same weights and threads. candle's encoder is quick (base: 23 s of 322 s); the time goes into decoding, because candle-transformers' Whisper keeps no self-attention KV cache and re-runs every previous token at each step (base: 298 s decoding). A cache would close much of that gap, but it is work we would own.
- **int8 does not pay on CPU.** Every `q8` or `fp32/q8` run was *slower* than fp32 (the int8 matmuls lose to fp32 AVX-512/SIMD here) and less accurate. tiny fully quantised falls into repetition loops (45 % WER); quantising the small encoder doubles its WER (3.1 → 6.1). It helps only the download size and memory.
- **The browser costs about 2.2-2.6x native ORT** on the same CPU (4-wide WASM SIMD against native AVX-512): base 118 s against 50 s.
- **Same weights, same transcript.** ORT native and ORT Web give the identical WER for every fp32 tier: one model file can serve both platforms.
- **candle small's 7.1 % is our decoder, not the model**: its transcript is 1410 words against 1477 (whole windows skipped by the simplified seek logic in the bench); speed is the comparable figure. tiny and base transcripts are complete.

### Word-level timestamps (needed for karaoke highlight, TX-06)
- **ORT (transformers.js)**: yes, with the `_timestamped` exports (the decoder also outputs cross-attention; word times come from dynamic time warping over the alignment heads, as in openai-whisper). Measured on base q8: on a 28 s window the words come out with sane spans ("He" 0.00-0.64 s, "hoped" 0.64-0.94 s, ...) and a 90 s chunked run is consistent; cost is about the same RTF as segment timestamps (0.202 against 0.196 for fp32 base). **But** transformers.js 3.8.1's long-form chunk merge breaks with word timestamps on the 10 min clip: every word stamped 29.58 s and 40 % of the text lost (the 43.5 % WER row is this bug, not the model). So the product does its own 30 s windowing and takes word timings per window. Word-time accuracy against a forced alignment was not measured (LibriSpeech ships no word alignments).
- **candle**: not out of the box. candle-transformers' Whisper does not expose cross-attention weights, so we would patch the model and write the DTW ourselves.
- **whisper.cpp**: yes (token timestamps and DTW-based word times), published, not measured here.

## Laptop projection (exit bar: 10 min in < 3 min on the Windows laptop, ADR 0013)
ADR 0013's Windows laptop is assumed to be a 10th-gen Core i5 (e.g. i5-10210U: 4 cores / 8 threads, AVX2, no AVX-512, 15 W, ~2.5-3 GHz sustained), 8 GB, Intel UHD/Iris Xe. Transfer factors, by kernel width:
- **Native ORT**: fp32 GEMM runs 16-wide (AVX-512) here and 8-wide (AVX2) there, at similar or lower sustained clocks. Expect **2-3x slower**; we use **3x** (thermals, background load).
- **ORT Web WASM**: WASM SIMD is 4-wide on both, so only clock, IPC and memory differ. Expect **1.3-2x slower**; we use **2x**.

| Path | tiny | base | small |
|---|---|---|---|
| Desktop, ORT native fp32 (x3) | ~1.4 min | **~2.5 min** | ~6 min |
| Web, ORT Web WASM fp32 (x2) | **~2.2 min** | ~3.9 min | ~11.3 min |
| Web, WebGPU | not measured (no GPU here) | | |

So the bar holds for **base on desktop** and **tiny on the web (WASM)**, and fails for base on WASM-only browsers. Memory fits 8 GB for tiny and base (≤ 2.1 GB peak); small in the browser peaks at 4.3 GB, too much for an 8 GB laptop. These are projections; the device lab confirms them (proposed ledger row).

## Reproduce
```sh
export S6_DIR=/somewhere/outside/the/repo S6_DEPS=$S6_DIR/deps
npm i --prefix "$S6_DEPS" --ignore-scripts @huggingface/transformers@3.8.1   # CPU build of onnxruntime-node ships in the package
curl -L https://www.openslr.org/resources/12/test-clean.tar.gz | tar xz -C "$S6_DIR"
node tests/perf/s6-stt.mjs prepare "$S6_DIR/LibriSpeech/test-clean"
# candle: put openai/whisper-<tier> config.json, tokenizer.json, model.safetensors in $S6_DIR/models/openai-<tier>
node tests/perf/s6-stt.mjs candle base            # add --wasm for wasm32-wasip1 (rustup target add wasm32-wasip1)
node tests/perf/s6-stt.mjs ort base fp32          # fetches onnx-community/whisper-base into $S6_DIR/models/hf
node tests/perf/s6-stt.mjs web base fp32 [--word] # needs Playwright's Chromium
node tests/perf/s6-stt.mjs report
```
Behind an HTTPS proxy Node's `fetch` needs `NODE_USE_ENV_PROXY=1` (and the proxy CA in `NODE_EXTRA_CA_CERTS`). Hosts used: huggingface.co and its CDN (models), www.openslr.org (test set).
