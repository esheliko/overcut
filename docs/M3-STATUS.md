# M3 "Sound and words" exit status

Written 2026-12-05 (IST) against `m3` at `3e213a5` (after the final fix PRs #371 and #372). Shape copied from [M2-STATUS.md](M2-STATUS.md). Legend: **done** (merged in `m3` with a test), **moved** (to M4 or field validation, with who decided), **field validation** (needs the owner's devices, does not block the engineering exit). Every claim was checked against the code and the PR evidence on `m3`. "Container" numbers come from a 4 vCPU cloud container with no GPU, headless Chromium and software decode/encode: calibrated estimates, not device proofs. The ledger with every row and its source is [docs/m3/LEDGER.md](m3/LEDGER.md).

**Verdict: the engineering exit is met.** CAP (in the container), FTU, A11Y and Loudness pass with automated evidence; the final journey audit (same journeys as the baseline) has no open P0/P1 after the final fix PRs. Every Tier 1, 2 and 3 row of the plan is built. Two owner decisions are open (web model host S6-1, import rule C-08) and device run 1 is pending; neither blocks the engineering exit, but the web model host blocks auto captions on the **deployed web app** (the production CSP refuses every outside host).

## 1. Exit criteria (IMPLEMENTATION_PLAN M3)
| Criterion | Status | Evidence |
|---|---|---|
| **CAP** 10 min English clip captioned in < 3 min on the Windows laptop, WER within 10% of the model's published figure (CI) | **met in CI and in the container**; laptop = device run 1 | CI: `tests/smoke/cap-check.spec.ts` (61 s LibriSpeech clip, whisper-tiny) WER **7.80%** every run vs bar 8.25% (7.5% published + 10%). Container, full 10 min clip through `/diagnostics` Captions check: **68.6 s**, RTF 0.095, WER **7.37%**, pass (#356). Desktop native (ORT, base): RTF 0.041 on a 10 min clip, 1.08 GB (#357). S6 projection for the laptop: base on desktop ~2.5 min, tiny on web ~2.2 min (#347) |
| **FTU** automated "import, add captions, export" < 3 min at desktop and phone sizes | **met** | `tests/smoke/ftu.spec.ts` at 1280x800 and 390x844 through the UI, asserts < 3 min and burned-in captions (#356) |
| **A11Y** keyboard-only smoke on every M1-M3 flow | **met** | `tests/smoke/keyboard-*.spec.ts` (project, edit, inspector, text, audio, export, captions; no mouse calls, enforced by a helper) (#352, #356), skip link and focus fixes (B-04). Final audit axe "serious" items FD-2/FD-3 fixed in #372 |
| **Loudness** normalized export at -14 LUFS ±1 | **met** | export measured **-14.0 LUFS** (#330); final audit: every desktop and phone export at -14.0 LUFS |
| **UX bar** `docs/m3/journeys.md` no P0/P1, baseline and final | **met** after #371 | baseline: 0 P0, 2 P1 (both fixed in waves 1-2). Final at 429fa9a: desktop 0/0, phone 0 P0 / 2 P1: FP-1 (captions overflow a 9:16 picture) fixed in #371; FP-2 (Opus in MP4 where the browser has no AAC encoder) = B-02, field validation. [journeys-final-desktop.md](m3/journeys-final-desktop.md), [journeys-final-phone.md](m3/journeys-final-phone.md) |

## 2. M3 backlog (ledger T-rows)
| Item | Status | Evidence |
|---|---|---|
| T1-01 S6 on-device STT spike | done | #347, ADR 0008 results (accepted by the lead, #350): ONNX Runtime everywhere, tiny on web, base on desktop |
| T1-02 auto captions + model manager | done | engine + web #350, model manager #351, desktop native backend #357, WebM/Opus fix #360 (the 48 kHz Opus rate also fixed preview/export) |
| T1-03 text layers | done | #332 |
| T1-04 complex scripts | done | #332 (rustybuzz, bidi, UAX 14); bundled Indic font moved -> M4 (W1-04) |
| T1-05 subtitle track SRT/VTT | done | #333, burn-in switch #348 |
| T1-06 caption styles, karaoke, auto line breaks | done | #355 |
| T1-07 mixer | done | limiter #330, track gain + mixer + meters #342 |
| T1-08 noise reduction | done | #345 |
| T1-09 loudness normalization | done | #330 |
| T1-10 onboarding | done | #343 |
| T1-11 CAP / FTU / A11Y checks | done | #352, #356 |
| T2-01 text animations | done | #355 |
| T2-02 auto ducking | done | #345 |
| T2-03 EQ / compressor / gate presets | done | #358 |
| T2-04 meters and loudness readout | done | #330 |
| T2-05 microphone voice-over | done | #362 |
| T2-06 subtitle sidecar, chapters | done | #333, #363 |
| T2-07 audio-only export | done | #361 (WAV/FLAC everywhere, Opus/AAC where encodable, no MP3 per ADR 0004); desktop sound-only Opus/AAC moved -> M4 (C3-6) |
| T3-01 text templates, saved styles | done | #368 |
| T3-02 shapes, lines, arrows, SVG | done | #368 |
| T3-03 beat detection, cut to beat | done | #369 |
| T3-04 voice effects | done | #369 |
| T3-05 full-screen preview, safe areas | done | #365; external display moved -> M4 (C3-8) |
| T3-06 share / save / copy | done | #366 |
| T3-07 in-app help, cheat sheet | done | #365 |

Also closed in M3: the baseline findings B-01..B-11, the wave audit findings W1A-*/W2A-*, the carried M2.1 items C-01..C-11 (triage #364; C-08 is an owner call, C-09 moved -> M4), the phone layout P2s (#354), and the final audit findings (#372, #371). Project schema ends at 17 and ABI at 14, at most one bump per wave, every step with a migration test and a fixture.

## 3. Moved (with who decided)
Lead decisions of 2026-12-05, open for the owner to overrule: C-09 content-hash copy store, W1-04 bundled Indic font, W1-01 meter/limiter DSP into the engine, C3-6 desktop sound-only Opus/AAC, C3-8 external display, C3-9 a CC music beat fixture, S6-4 fp16 model download, S6-6 non-English WER, FD-5 at 1280x800 (5th lane shows its top 24 px), and the P3 polish of the audits (B-09, W1A-6, W2A-6, C-10/C-11 rest, 9 desktop + 5 phone final-audit P3s) -> M4.

## 4. Field validation (owner's devices; device run 1)
- CAP on the Windows laptop: `/diagnostics` > Captions check (steps in the #356 PR body), once a web model host is decided (S6-1), or on the desktop app.
- Desktop app: the native speech backend (#357) and microphone voice-over (#362) were compile-checked but not run (no display in CI); ONNX Runtime is not yet in the installers (#359).
- Opus vs AAC sound in MP4 on Safari/iOS/Android (B-02, FD-6, FP-2).
- Title / shape / animation composite cost on a real GPU (W1-05: uploads are once per change; SwiftShader shows +7-20%).
- WebGPU speech-to-text (S6-2).

## 5. Open owner decisions
- **S6-1 / C3-4** web model host: A Hugging Face pinned + CSP allow (lead recommends) / B same-origin proxy / C static. Needs `vercel.json` (deploy file) and `vite.config.ts` CSP.
- **C-08** second video import lands in the bin only (r16 rule): keep (lead recommends) or also place on the timeline.

## 6. Process requests filed
#344 perf smoke spec under CI load (P-01), #359 ONNX Runtime in installers + src-tauri tests in CI.
