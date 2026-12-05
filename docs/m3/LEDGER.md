# M3 Sound and words: ledger

The ONE list of open M3 items. Only the lead edits it. Every finding, follow-up, deferral and scope change goes here.
States: `open`, `proposed`, `in PR #n`, `done #n`, `moved -> M<x> (why, who decided)`.

## Kickoff decisions (owner, 2026-12-04 IST: "all as recommended. all changes should be in an "m3" branch")
1. **Exit criteria (testable):**
   - **CAP:** auto-captions on a 10 min English clip finish in < 3 min on the Windows laptop (one-click check in `/diagnostics`, like E3); word error rate within 10% of the model's published figure on a fixed test set, checked in CI.
   - **FTU:** the automated first-time journey "import, add captions, export" passes in < 3 min at desktop and phone sizes in CI.
   - **A11Y:** a keyboard-only smoke (axe + Tab-only Playwright) passes on every M1-M3 flow.
   - **Loudness:** "normalize" exports land at -14 LUFS ±1 (test).
   - **UX bar:** `docs/m3/journeys.md` shows no P0/P1 at the CapCut bar, in the baseline and the final audit.
2. **Landing branch: `m3`** (owner). Every worker PR targets `m3`; `m3` merges into `main` once, at the exit (one integration PR with the `preview` label). Hotfixes for live bugs still land on `main` and `m3` merges `main` right away.
3. **Device runs:** Windows laptop + Galaxy S24, after the captions wave and at exit. Mac, iPhone 14 and the 5-person test stay field validation (#88).
4. **Scope:** tiers below. Out: cloud speech-to-text, the remote crash endpoint (ADR 0019), screen and system-audio capture.
5. **Decisions:** (a) caption models download from this repo's GitHub release assets, only on a user click, size shown first, pinned SHA-256, visible in the network log; (b) ADR 0014 accepted as recommended; (c) ADR 0012: a worker does a desk search and writes findings, the owner makes the final call; (d) "public beta" = a tagged release plus a "beta" label in the app, no announcement until the owner says so.

## Items
| ID | What | Source | Lane | State |
|---|---|---|---|---|
| T1-01 | S6 spike: on-device speech-to-text (model, runtime on web + native, speed, size, WER); ADR 0008 results | IMPLEMENTATION_PLAN S6, ADR 0008 | speech | done #347 (ADR 0008 results: ONNX Runtime, tiny on web, base on desktop) |
| T1-02 | Auto captions + minimal model manager (download on click, checksum, delete, size shown) | AI-01, TX-05, kickoff 5a | speech | web path done #350 (captions engine, word timings; schema 13, ABI 10) + #351 (model manager); desktop native backend: row T1-02b |
| T1-03 | Text layers: fonts (OFL bundled), size, colour, stroke, shadow, background, alignment, spacing | TX-01 | text | done #332 |
| T1-04 | Complex scripts shaped in the engine (Arabic, Hebrew, Indic, CJK) | TX-10 | text | done #332 (rustybuzz + bidi + UAX 14; Indic shaped by rustybuzz but no bundled Indic font yet: W1-04) |
| T1-05 | Subtitle track: import/edit/export SRT and VTT, burn-in | TX-04 | text | done #333 (schema 10, ABI 7) |
| T1-06 | Caption styles and karaoke word highlight, auto line breaks | TX-06 | text | in progress (m3-w5-text-motion) |
| T1-07 | Mixer: track gain, solo/mute, master limiter | AU-02 | audio | done #330 (limiter), #342 (track gain, mixer, track meters; schema 11, ABI 8) |
| T1-08 | Noise reduction (classic DSP) | AU-05 | audio | done #345 (schema 12, ABI 9) |
| T1-09 | Loudness normalization (LUFS targets), export lands at -14 LUFS ±1 | AU-07, exit Loudness | audio | done #330 (export measured -14.0 LUFS) |
| T1-10 | Onboarding: 60 s guided first edit, contextual tips, sample project | UX-08 | ui | done #343 |
| T1-11 | `/diagnostics` captions check (CAP) and FTU + keyboard-only smoke journeys | exit CAP/FTU/A11Y | qa | A11Y done #352 (keyboard-only specs on every M1-M3 flow); CAP + FTU in progress (m3-w5-exit-checks) |
| T2-01 | Text animations in/out/loop, per character and word | TX-02 | text | in progress (m3-w5-text-motion; owns the wave-5 schema bump) |
| T2-02 | Auto ducking music under speech | AU-04 | audio | done #345 |
| T2-03 | EQ, compressor, gate presets | AU-06 | audio | open |
| T2-04 | Audio meters and loudness readout | PV-05 | audio | done #330 |
| T2-05 | Microphone voice-over recording | PM-10 (mic only) | audio | open |
| T2-06 | Subtitle sidecar export, chapters | EX-07 | text | sidecar done #333; chapters open |
| T2-07 | Audio-only projects and export (WAV/AAC/Opus/FLAC/MP3) | AU-12 | audio | open |
| T3-01 | Text templates and saved styles | TX-03 | text | open (moves to M4 if time runs out) |
| T3-02 | Shapes, lines, arrows, SVG import | TX-07 | text | open (moves to M4 if time runs out) |
| T3-03 | Beat detection, beat markers, cut to beat | AU-08 | audio | open (moves to M4 if time runs out) |
| T3-04 | Voice effects | AU-09 | audio | open (moves to M4 if time runs out) |
| T3-05 | Full-screen / external-display preview, safe areas | PV-03 | ui | open (moves to M4 if time runs out) |
| T3-06 | Share sheet / save to gallery / clipboard | EX-08 | ui | open (moves to M4 if time runs out) |
| T3-07 | In-app help and keyboard cheat sheet | UX-13 | ui | open (moves to M4 if time runs out) |
| G-01 | ADR 0014 governance: accept the recommendation, fill `GOVERNANCE.md` | kickoff 5b | lead | in kickoff docs PR |
| G-02 | ADR 0012 name and trademark desk search, findings for the owner | kickoff 5c | research | done: owner 2026-12-04 23:34 IST "name clash is no concern since we are in vercel for now": keep OverCut; revisit before store listings or a domain launch |
| G-03 | Public beta: tagged release and a "beta" label in the app; no announcement | kickoff 5d; owner 2026-12-04 23:34 IST: "no intention of going public in the near future" | release | open (at exit; nothing public, no announcement, name revisit only if that changes) |
| C-01 | U-01: the first clip silently sets the project canvas | M2.1 ledger | edit | open (triage after baseline) |
| C-02 | U-02: toasts/tooltips over controls at the window edge | M2.1 ledger | ui | open (triage after baseline; partly done in r17) |
| C-03 | U-03: export offers no 60 fps and no 1080p/4K beyond project size | M2.1 ledger | export | open (triage after baseline) |
| C-04 | U-04: music longer than the pictures: offer loop/fade/trim | M2.1 ledger | audio | open (triage after baseline) |
| C-05 | U-05: trim handle hit zone < 44 px on touch | M2.1 ledger | ui | open (triage after baseline; partly done #306) |
| C-06 | U-06: phone media sheet, per-tile actions, 511 MB copied in full | M2.1 ledger | media | open (triage after baseline; sheet part done #318) |
| C-07 | U-07: tablet layout, media panel cut off | M2.1 ledger | ui | open (triage after baseline) |
| C-08 | M2.1-UX-35: second video import goes to the bin only | r17 ledger | edit | open (needs an owner call on the r16 landing rule) |
| C-09 | M2.1-UX-28: kept copies per item, not per content hash | r17 ledger | media | open |
| C-10 | M2.1-UX-41: leftover P3s (hover gaps, third lane 16 px, small phone picture) | r17 ledger | ui | open (P3) |
| C-11 | FP-5, FP-6, FF-2..7, L-01 (M2.1 P2/P3) | M2.1 ledger | media | open (P2/P3) |
| B-01 | BP-1 (P1): phone Edit sheet opens at peek with an explainer; Volume and Fades below the fold, reached only by dragging the sheet | journeys-phone | audio (wave 2, inspector) | done #335 |
| B-02 | BP-2/BD-3 (P1/P2): export sound is Opus in MP4 where the browser has no AAC encoder (container); the "may play silent" warning is cut off at 360 px | journeys-phone, journeys-desktop | audio | AAC check done #330 (AAC picked wherever supported); the cut-off note is B-11 |
| B-03 | BD-1 (P2): Mute/Solo painted on the canvas: not focusable, no name; Solo has no shortcut. Blocks the A11Y exit | journeys-desktop | timeline (wave 2) | done #335 |
| B-04 | BD-2/BD-7 (P2/P3): 30 Tabs to the timeline, no skip link; focus lands on "Collapse Media" after import; export dialog focus on the heading | journeys-desktop | qa (T1-11) | done #352 (skip link, focus after import and in the export dialog) |
| B-05 | BD-4/BD-5 (P2): music joins at 100% over the voice with no hint; export has no audio/loudness controls | journeys-desktop | audio (ducking T2-02 / loudness T1-09) | done #345 (ducking) + #330 (loudness) |
| B-06 | BP-3/BP-4 (P2): no Volume/Fade/Detach in the phone clip action strip; 170 px explainer above Volume | journeys-phone | audio (wave 2, with B-01) | done #335 |
| B-07 | BP-5/BP-6/BP-7 (P2): sheet covers the timeline at half/full detent; at 320x568 the music lane is below the fold and the tool strip clips "Edit" without a scroll hint | journeys-phone | ui (wave 2) | in progress (m3-w5-phone-layout) |
| B-08 | BP-8 (P2): 768x1024 "Full quality" toggle overlaps "Jump to end" by 17 px | journeys-phone | ui (wave 2) | in progress (m3-w5-phone-layout) |
| B-09 | BD-6/BD-8/BD-9, BP-10/BP-11 (P3): Audio panel overflow at 1440, gap warning for long music, empty lower third at 1920, 24 px sliders, tablet tile buttons and jargon | journeys | ui | open (P3) |
| B-10 | BD-10/BP-9: software export 0.25x-0.24x realtime in the container; device numbers are field validation | journeys | - | moved -> field validation #88 (container artefact; lead 2026-12-04) |
| B-11 | Export-done sheet: the "may play without sound" note is cut off behind the footer at 360x640 (needs a real iPhone check) | #330 report | ui (wave 2) | done #348 |
| W1-01 | Meter and limiter run as TypeScript copies of the Rust DSP (tests pin them to the Rust values), no wasm/Tauri binding; move to the engine if exact engine execution matters | #330 report | audio | proposed (P3) |
| W1-02 | Wave-1 audio worker cost ~$11 against the ~$2.50 budget: wave-2 briefs are sized smaller (one item each where possible) | lead | lead | open (process note) |
| W1-03 | GIF/PNG/image-sequence exports omit titles (only the video exporters draw text) | #332 report | text | done #349 (all 8 picture formats draw titles) |
| W1-04 | No bundled Indic font (Devanagari etc. fall back to a system font or tofu) | #332 | text | open (P2) |
| W1-05 | Title bitmaps are re-uploaded to the GPU every frame: 3 titles take a 1080p composite from 35 to 69 ms on software GL (container); upload once per change | #332 measured cost | text/render | uploads done #349 (once per change); the "within 10%" bar is not met on SwiftShader (+7-20%, software raster cost) -> moved to field validation on a real GPU (lead decision 2026-12-05, owner may overrule) |
| W1A-1 | **P0**: exporting any project with a title from the UI fails (media_unavailable): `ExportDialog.tsx` `sources()`/`sourcesOf` look up a file for text clips' empty media id. Not on `main` (m3 only) | journeys-w1 | text | done #333 (export through the dialog, smoke on desktop and phone) |
| W1A-2 | "Add text" does not focus the words field (15 Tabs on keyboard, extra tap on phone) | journeys-w1 | text | done #348 |
| W1A-3 | Text colour is a native colour well only: no hex field or swatches | journeys-w1 | text | done #348 |
| W1A-4 | Phone: Text tool sits behind a back chevron while a clip is selected; the Text sheet shrinks the preview to ~50 px wide at 360x640 | journeys-w1 | ui | in progress (m3-w5-phone-layout) |
| W1A-6 | P3s: no loudness feedback on the export-ready sheet, the "WebM · smallest file" chip overflows, thin meters | journeys-w1 | ui | open (P3) |
| W2A-1 | Save .srt / Save .vtt sit under the sticky footer of the export Done card (half-cut on desktop, below the fold on phones) | journeys-w2 | export/ui | done #348 |
| W2A-2 | Malformed .srt message: `-->` renders as an arrow so "expected"/"found" look identical; desktop toast vanishes in ~7 s, not dismissable | journeys-w2 | text | done #348 |
| W2A-3 | Subtitles are always burned in: no way to export a clean video plus a .srt (hidden track drops from both) | journeys-w2 (from spec) | text/export | done #348 |
| W2A-4 | After .srt import or Add text, focus does not move into Details (19 Tabs to the cue words); phone Text behind the back chevron (with W1A-2, W1A-4) | journeys-w2 | text/ui | done #348 |
| W2A-5 | Phone Volume sheet shrinks the preview to 68x121 (iPhone 13) and 41x72 (320) | journeys-w2 | ui | in progress (m3-w5-phone-layout) |
| W2A-6 | P3s: Fade out under the strip, coarse volume drag, short preview lag after a style change, extra trailing blank line in .srt | journeys-w2 | - | open (P3) |
| P-01 | `edit-during-play.spec.ts` (frame-timing perf assertions) fails under CI shard load: #341 got 55 presented/31-36 ms p95 in shard 4 after #339 rebalanced shards; passes locally alone and under parallel load; main itself sits at 64/60 | #341 CI, lead | process | filed #344 (process-request); not an m3 code regression |
| T1-02b | Desktop native speech backend (`ort` crate in src-tauri; base model on desktop). Desktop uses the web path (tiny) until then | #350 report | speech | open |
| S6-1 | Web cannot fetch models from GitHub release assets (no CORS): choose the web model host | #347 | owner | owner ask 2026-12-05 01:45 IST (A Hugging Face pinned / B same-origin proxy / C static); registry defaults to Hugging Face meanwhile |
| S6-2 | WebGPU speech-to-text not measured (no GPU in containers) | #347 | speech | moved -> field validation (device runs) |
| S6-3 | Confirm the laptop STT projection on real devices | #347 | owner | device run 1 (CAP check) |
| S6-4 | Download fp16 and widen to fp32 on install, to bring base under 150 MB | #347 | speech | proposed (P3) |
| S6-6 | Non-English WER check | #347 | speech | proposed (P3) |

## Waves (plan; the lead updates it)
- **Lane 0** (2026-12-04): baseline journey audit, 2 Sonnet auditors (desktop + first-time user; phone + tablet). Runs alongside the S6 spike (lead decision 2026-12-04: the spike is engine research and does not depend on the audit).
- **Wave 1:** speech (T1-01 spike, then T1-02), text (T1-03 + T1-04; owns the schema bump for the text track), audio (T1-09 loudness + master limiter + T2-04 meters; no schema bump).
- **Wave 2:** captions UI + T1-05/T1-06 (text lane), mixer track gain + T1-08 + T2-02 (audio, schema bump), onboarding T1-10.
- **Wave 3:** Tier 2 remainder, T1-11 exit checks, carried rows; device run 1 after the captions wave.
- **Wave 4:** Tier 3 as budget allows, final audit, `m3` -> `main`.

## Lead handoff
**Updated 2026-12-05 04:15 IST** by session_01VHHsocpQUviZT21oqNBvku (lead 2). Owner: "come on lets finish up" (2026-12-04 23:56, 2026-12-05 01:13 IST).
- **On `m3` since the last handoff:** #343 onboarding, #345 noise reduction + ducking, #347 S6 results, #348 text/subtitles UX + burn-in switch, #349 titles in image exports + upload once, #350 auto captions (web), #351 model manager, #352 keyboard-only suite + skip link. Schema 13, ABI 10. `main` #340 is not on `m3` yet.
- **Running (wave 5):** text-motion session_01VHHsocJE1swDgLb6i7vSbU (`m3-w5-text-motion`: T1-06, T2-01, schema bump); phone-layout session_01VHHsocAkKcn9XGkebH1VoB (`m3-w5-phone-layout`: W1A-4, W2A-5, B-07, B-08); exit-checks session_01VHHsob2p3SEZFBsJxzno2t (`m3-w5-exit-checks`: CAP check, FTU smoke, missing-model -> AI models).
- **Next lanes (in order):** T1-02b desktop speech backend; T2-03 EQ/compressor/gate presets + T2-07 audio-only export; T2-05 mic voice-over; T2-06 chapters; C-01..C-11 triage (fix the cheap ones, move the rest with a reason); Tier 3 build what fits, else move -> M4 by a ROADMAP docs PR. Then main -> m3 sync, final audit (same journeys as baseline), M3-STATUS, m3 -> main with `preview`, device runs, `accept M3`.
- **Owner asks open:** S6-1 web model host (A/B/C), asked 01:45 IST.
- **Process notes:** workers do not notify the lead: check every 30 min (`send_later`). Lead merged #343, #347 itself when their workers went idle. P-01 (#344): `edit-during-play` can fail under CI load; one re-run then trace.
