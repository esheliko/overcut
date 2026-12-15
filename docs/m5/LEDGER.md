# M5 Mobile: ledger

The ONE list of open M5 items. Only the lead edits it. States: `open`, `proposed`, `in PR #n`, `done #n`, `moved -> M<x> (why, who decided)`.

## Kickoff (lead, 2026-12-12 15:30 IST; owner asks on the thread, defaults below until answered)
1. **Exit (testable):**
   - **SMOKE**: every M1-M4 smoke flow passes in the Android app on the emulator (API 34, 4 GB, 720x1600, CI) and in the iOS app on the simulator (CI); the owner's checklist run passes on the Galaxy S24 (Android app) and the iPhone 14 (PWA; no stores, owner 2026-12-12). Replaces the roadmap's "2 iOS, 3 Android" lab, which the owner does not have (ADR 0013). Lead default, owner may overrule.
   - SMOKE as run (lead, 2026-12-13): the full M1-M4 smoke suite runs in Chromium at phone and desktop sizes on every PR (`verify`); inside the Android app on the emulator a 9-step subset runs on the `mobile-build` label (#473, ~3 min warm), because the whole suite in the emulator would cost 30+ CI minutes a run (owner: keep CI lean); the device runs cover the rest by hand.
   - **EXPORT**: 1080p30 export of a 5 min project in <= 5 min on the low-end Android reference (ADR 0013 calibrated proxy: S24 time scaled by the A15-class ratio).
   - **SIZE**: Android APK and iOS app < 80 MB without models, measured in CI.
   - **MEM**: edit and export a 5 min 1080p project in the 4 GB emulator without the app being killed.
   - **UX**: the final phone + tablet journey audit (same journeys as the baseline) shows no P0/P1 at the CapCut bar.
2. **Landing branch:** `m5`, cut from the `m4` head (`17a6a538`) because M4 (PR #399) is not in `main` yet. Worker PRs target `m5`. When #399 merges, `m5` merges `main` once. One `m5` -> `main` PR at the exit.
3. **Mobile shell (ADR 0023, proposed):** the phone apps run the web build and the wasm engine in the system webview; native code only for OS doors (share, save to gallery, open-with, keep-awake, updates).
4. **Owner answers (Eshel, 2026-12-12 18:41 IST):** (a) "Yes add ci, but make sure we are responsible and reasonable about ci time" (no repeat of CI getting slow or hitting the minutes limit): mobile builds run only on a label, tags and manual dispatch, never on every PR. (b) No app stores: the app is for Eshel and his family (Android and iOS phones, Windows and Mac laptops) until it is complete and the family is happy. Android installs a signed APK that updates in place; iPhones use the PWA; the iOS app is compile-checked in CI only.
5. **Device runs:** run 1 on 2026-12-14 (Android app on the S24, PWA on the iPhone 14); run 2 at the exit, 2026-12-16. Windows laptop checks wait until after 2026-12-15 (owner).
6. **Models:** lanes Sonnet 5.5 medium; lead Opus 5.5 high (owner, 2026-12-05).
7. **Rules from the owner:** keyboard shortcuts stay stable and never change meaning by context; UI changes are shown at 360x640 and 1280x800; benchmark against CapCut.

## Waves (finish lines in IST)
| Wave | Lanes | Finish line |
|---|---|---|
| 0 | lead: ledger, ADR 0023, roadmap note; lane 0: baseline phone/tablet journey audit | 2026-12-12 19:00 |
| 1 | A memory on 3-4 GB devices; B background export, share and drag out; C touch, stylus, palm rejection (starts when lane 0 reports) | 2026-12-12 23:00 |
| 2 | D Android app; E iOS app; F updates (XT-07) | 2026-12-13 20:00 |
| 3 | carry-ins and baseline-audit fixes (up to 3 lanes) | 2026-12-14 20:00 |
| 4 | device run 2, final journey audit, exit claim | 2026-12-16 20:00 |

## Items
| ID | What | Source | Lane | State |
|---|---|---|---|---|
| J-0 | Baseline journey audit: every M1-M4 flow at 360x640, 390x844, 768x1024 (touch) and 1280x800; findings P0-P3 in `docs/m5/journeys-baseline.md` | /lead step 0.4 | 0 | done #440 (0 P0, 9 P1, 14 P2, 5 P3) |
| MB-01b | Android APK in CI (label/tag/dispatch only), stable signing key from repo secrets so installs update in place, gen/ projects committed, APK on `v*` releases | owner answer 4a/4b | D2 | done #454 (label `mobile-build`, `v*` tags, dispatch; signed with the owner's keystore secrets once set, else a per-run key) + gen/android #458 |
| MB-01 | Android app: `tauri android init` committed, APK built in CI (debug + release, self-signed), runs the web engine in the WebView | ROADMAP M5 | D | done #447 (shell), #454 (APK in CI), #458 (gen/android committed) |
| MB-02 | iOS app: `tauri ios init` committed, simulator build in macOS CI | ROADMAP M5 | E | done as a compile check in #454 (iOS simulator build on the label); the iPhone ships as the PWA (owner 18:41 IST) |
| MB-03 | Install size < 80 MB (models excluded), CI check on APK and app | ROADMAP M5 exit | D, E | done #454 (both jobs fail over 80 MB) |
| MB-04 | OS doors in the phone apps: share sheet, save to gallery / Photos, open-with `.overcut`, camera-roll picker | ROADMAP M5, EX-08, UX-12 | D, E | Android done #458 (share, save to gallery, open-with video and .overcut); iPhone PWA uses the web share sheet; emulator smoke -> FU-12 |
| MB-05 | XT-07 updates: web "new version ready" prompt; desktop updater (signing key is an owner secret); phone apps: store or an opt-in release check | XT-07 | F | web done #445 (update line, never during export, saves first); desktop updater -> FU-4; phone apps -> FU-5 |
| MB-12 | No network before the person asks: the captions/models flow tried huggingface.co twice before Download was pressed (B0-23); model download UX on phones: size, Wi-Fi hint, ask once (B0-7) | J-0 | F | done #445 (B0-23 did not reproduce on current code; a smoke spec now fails on any request before Download; Wi-Fi hint and ask-once on cellular) |
| MB-06 | Background export rules on phones (EX-03): what pauses or continues when the app is hidden, resume, finished notice, keep-awake | ROADMAP M5 | B | done #439 (resume from the last segment after a background interruption, one plain line, opt-in finished notice) |
| MB-07 | Memory on 3-4 GB devices: per-tier caps for caches, decoders, proxies and undo; drop caches under pressure or when hidden | ROADMAP M5 | A | done #437, #444 (caps per tier, shed when hidden or under pressure, undo cap, idle decoders closed); phone peak -> FU-6 |
| MB-08 | Stylus precision and palm rejection | M2-049 (moved from M2.1, owner 2026-11-30) | C | done #443 (pen precision and hover, palm rejection by pen proximity and contact size) |
| MB-09 | UX-02 touch polish; phone layouts for every M1-M4 flow (from J-0) | ROADMAP M5 | C, wave 3 | C done #443; the rest is BL-1..BL-8 |
| MB-10 | UX-12: drag media to and from other apps; handoff between devices via file | UX-12 | B | done #439 (drag out of a finished export and bin cards; .overcut round trip documented) |
| MB-11 | ADR 0023 mobile shell | lead | lead | done #435 (proposed; lane D confirms) |
| BL-1 | Tool sheets on phones: the first row of tiles shows on open; long sheets (Colour, Transition, Volume, Text, Speed ramp) split into tabs; the timeline and picture keep a usable size (B0-1, 2, 3, 10, 13, 16, 17, 18, 26) | J-0 | wave 3 | done #456 (Colour, Speed, Volume, Text in parts; sheets fit their tool; clip strip; Keyframe, Crop, Media list) + M4 #459 via #461 (Effects, Transition) |
| BL-2 | Notices: short-lived, never over the timeline or across screens (B0-4, B0-28) | J-0 | wave 3 | done #452 |
| BL-3 | Trim assist with the centre playhead, reorder collapse, 44 px track-header targets (B0-5, B0-15, B0-20) | J-0 | C | done #443 |
| BL-4 | Music longer than the video is trimmed to it on import (B0-6) | J-0 | wave 3 | done #451 (cut at the video's end with a 2 s fade, note + Undo; the offer is gone) |
| BL-5 | Tablet: selecting a clip opens its panel, a wider panel, cleaner media cards, touch empty-state text (B0-8, B0-11, B0-22, B0-27) | J-0 | wave 3 | done #452 except B0-11 media cards -> FU-13 |
| BL-6 | Landscape phone layout (B0-9) | J-0 | wave 3 | done #452 (landscape rail column) |
| BL-7 | History after reload (Undo off, Redo on) (B0-19); Delete looks disabled while enabled (B0-14) | J-0 | wave 3 | done #451 (history restored after reload) |
| BL-8 | First run: sample on the empty state (B0-21); Import subtitles in the Captions sheet (B0-24); export preview in the real aspect (B0-25) | J-0 | wave 3 | done #451 (Try a sample, Import subtitles, export preview in the project's shape) |
| BL-9 | Export says "keep this page open" (B0-12) | J-0 | B | done #439 |
| UX-0 | Every M5 journey audit uses non-technical first-timer personas too, and checks that effects and transitions visibly render while paused and scrubbing (Eshel 2026-12-12 18:35 IST: "for everyone - technical geniuses and dummy newcomers alike") | owner | final audit | mid pass #464; final audit #489 (docs/m5/journeys-final.md: 0 P0, 1 P1, 7 P2, 12 P3; effects and transitions visible in all 4 states and in the file); all 21 M5F rows fixed in wave 4a (#490-#494); the P1 re-checked by the lead on the built app (below) |
| FU-1 | Edge auto-scroll while dragging a reorder slot with many clips | lane C | wave 3 | done #457 |
| FU-2 | Pen hover on trim handles, quick Mute/Solo on the header if the menu is slow: check on a real device | lane C | device run | open |
| FU-3 | edit-during-play smoke failed twice in a row on m5 (phone underruns): watch, fix if it repeats | lane B | wave 3 | done #462 (timing specs run first and alone; threshold unchanged) |
| FU-4 | Desktop updater (tauri-plugin-updater) after lane D, with the owner's signing key secret | lane F | after D | open |
| FU-5 | Update notes for the APK page or stores once the phone apps ship | lane F | D, E | open |
| FU-6 | Device run 1 checks: 5 min 1080p edit + export peak memory (S24, 4 GB emulator); a real background freeze mid-export; a real drag-out to the desktop; captions flow makes no request before Download | lanes A, B, F | device run | partly done #488 (4 GB emulator: 5 min 1080p project edited and exported, same pid, peak 667 MB); the S24 run is device run 1 |
| FU-7 | DEPLOYING.md rows for the web updater | lane F, issue #446 | process | open (process-request #446) |
| FU-8 | Smoke for removing a LUT from the library | lane I | L | done #465 |
| FU-9 | History labels for the new actions | lane I | L | done #465 (history names survive a crash) |
| FU-10 | Voice-over keeps its fade when music is fitted | lane I | wave 3b | closed #477 (no defect: the fade survives a music fit; covered by a unit test) |
| FU-11 | Colour Adjust as one-line sliders on 360x640 (Adjust and Tools are up to 2.3 sheets); Looks length | lane G | wave 3b | done #467 (Adjust one line per slider), #471 (Looks 2.1 sheets, was 2.9) |
| FU-12 | Android doors: emulator smoke; keep the screen awake during export in the APK; re-diff gen/android after a Tauri upgrade | lane E | device run / wave 3b | done #473 (label-gated android-smoke job: launch, open-with, cut, effect visible, export, keep-awake, gallery, share, .overcut; iOS launch check); re-diff gen/android after a Tauri upgrade stays open |
| FU-13 | B0-11 media cards on tablet | lane H | wave 3b | partial #467 (label wraps); the rest is FU-13b in lane T |
| FU-14 | Long-press hint for the clip strip's More | lane G | wave 3b | done #467 (one-time "press and hold a clip to move it" tip in More) |
| FU-15 | Add as overlay at the playhead; whole-second trim snap; overlays follow speed changes | lane K item 4 | L | done #465 (whole-second trim snap; overlays and titles follow a speed change; Add as overlay existed) |
| FU-16 | Volume line draggable by finger (EP-1 keeps it off touch); per-track dB meters (K12) | lane K | later | open (mixer UI: per-track meters, volume for several clips at once; lane V re-check) |
| UX-0a | Newcomer doors and plain words: Length on the phone clip strip, plain empty states and notes, Saved tick, letter-key notice, gentler fling (M5A-1, 5, 10, 11, 14, 17-19, 25, 26, 29) | J-mid | N | done #470 |
| UX-0b | Apply to all clips (look, effect) and all cuts (transition), Copied/Pasted notes; picker fixes (M5A-2, 3, 12, 15, 16, 20) | J-mid | R | done #471; colour starters visible #485 (with m4 #480) |
| EX-M5 | Export for the family's phones: destination first, no upscaling (M5A-4), AAC sound where the platform encodes it, H.264 constant bitrate and "About X MB", plain sizes, first-frame thumbnail (M5A-6, 7, 8, 21, 28) | J-mid | L, Q | done #465, #468; real-phone check in device run 1 |
| FU-17 | Speed is one tap further on phones (under More since #470); a photo's Crop is under More: watch the final persona run for CapCut users | lane N | final audit | closed: keep Speed under More (final audit: found in 2 taps), now always first there (#491) |
| FU-18 | Effect and look tiles use the media poster, not the frame at the playhead (the timeline thumbnail service could give it) | lane R | later | fixed #544 (tiles from the frame at the playhead) |
| FU-19 | VP9/AV1 exports stay variable bitrate (constant broke VP9 alpha), so their size can pass "About X MB" | lane Q | later | open |
| FU-20 | A removed LUT un-grades at once (fixed #544); "timeline 92 px late at 400 px" not reproduced (needs the exact scenario); button-chrome desktop spec hung once in CI | lane L, AO | later | mostly fixed (#544) |
| FU-21 | Device run 1 extra checks: AAC sound in Photos and WhatsApp on the iPhone; file size vs "About"; S24 "Preview runs on" WebGPU or WebGL2 with effects visible | lanes P, Q | device run | open |
| FU-13b | Tablet media cards: smooth-copy line into the clip details, ... and + off the poster | lane P | T | done #477 (smooth copy in Details, card actions off the poster) |
| FU-22 | FT5-11 chords for copy/paste effects and open/leave a nested clip (needs an owner choice of keys; shortcuts never change meaning by context) | lane V | later | open |
| FU-23 | FT5-6 three tab stops per effect parameter (design item; one stop per chip row done #485), FT5-10 two category chip rows | lane V | later | open |
| FU-24 | Overlay ignores the selected clip; title outline suggestion, bold-only fonts; empty half before the centre playhead (A8); phone strip arrow, small labels, Go to time box, focus frame, Split shortcut (backlog 8, 10, 11, 13) | lane V re-check | wave 4 audit | done #491 (Overlay uses the selected clip); A8 intended (final audit); the rest fine |
| FU-25 | iOS in-app smoke (needs an inspectable WebView build); offscreen preview read-back fails on the emulator's GL (check Scopes and effect tiles on the S24); android-smoke on `v*` tags (~3 min) | lane S | device run / later | open |
| EXIT-W | Exit measurements in docs/m5/exit-measurements.md: SIZE pass (APK 18.2 MB arm64, iOS app 15.8 MB); MEM pass on the 4 GB emulator; EXPORT pass needs a 5 min 1080p30 S24 export <= 85 s (S24 time x 3.46, Geekbench 6 multi-core S24 vs Galaxy A15, "calibrated proxy"); emulator 0.21x realtime (software encoder, not the exit number) | lane W | W | done #488 except the S24 export (device run 1) |
| M5F | Final audit findings M5F-1..21 | J-final | Y, Z, AA | done: Y #490 (M5F-1 size check after encode, one re-encode, "Make it smaller"; M5F-2, 15, 16, 21), Z #492-#494 (M5F-3, 4, 5, 7, 10, 11, 12, 17, 18), AA #491 (M5F-6, 8, 9, 13, 14, 18 strip, 19, 20) |
| FU-26 | Hardware encoders (S24, iPhone 14) may overshoot differently: measure in device run 2, tune OVERSHOOT_MAX / REFIT_MARGIN; a capped job paused and resumed after its re-encode skips the size check | lane Y | device run 2 / later | open |
| FU-27 | Fling coast 220 -> 160 ms, top speed 1.4 px/ms (normal flick <= 128 px, was 176) and cut button reach beside narrow pieces: fixed #544, #549. Feel it on the S24 | lane Z, AO | device run 2 | fixed, device check |
| FU-28 | The android-smoke MEM sampler fix (it counted the previous app's pid) is not confirmed by a run yet: the next `mobile-build` run on m5 (device run 1 build) confirms it; `dumpsys meminfo` kills this WebView app, memory is read from /proc; mobile.yml path filter now includes scripts/android-*.mjs | lane W | device run 1 | open |
| FU-29 | voice-over phone smoke fails twice in containers on plain m5 too (mic reads as granted); journey.mjs reads a flat-colour whip pan as "no transition" while playing (needs a paused mid-frame check; M4 thread's tool) | lanes AA, X | process | open |
| FU-30 | First music of a project starts at 0:00, not at the playhead (lane AG journey: mum's song began at 5.8 s) | lane AG #522 | next | fixed (lane AJ, 12-14) |
| FU-31 | On touch, Split selects the new piece, so a pan starting on its edge trims and ripples; proposal: no auto-select after a plain Split on touch | lane AG #522 | next | fixed (lane AJ, 12-14) |
| FU-32 | Sample title enters at 0.2 s, so the first frame and the home card show no title | lane AG #522 | next | fixed (lane AJ, 12-14) |
| FU-33 | A fresh device's first detailed capped export (WhatsApp/Discord) can still re-encode once; later ones use the learned overshoot | lane AI #513 | next | fixed (lane AK #525: two 1.5 s probe windows set the first try; #526 skips the probe at the bitrate floor) |
| FU-34 | Body text 13 vs 14 px drift kept: the token ladder test V-03 requires --text-sm and --text-base to differ (design call) | lane AH #521 | next | open |
| FU-35 | The "Leave a gap here?" hint on a held-back drag is mouse/pen only; touch uses More > Space before/after | lane AG #519 | next | fixed (lane AJ, 12-14) |
| FU-36 | MEM run step "cut at 1:00" timed out once (run 49193071650, S did not split in 20 s); passed in the next run and locally on the built app: watch | lead | next | watch (passed in APK 4 and APK 5 runs) |
| FU-37 | Gap push on touch (long-press, 24-56 px right opens space; reorder now needs 56 px) is verified only with CDP touch at 320, 844x390 and 768: check with a real finger on the S24 | lane AJ #530 | device run 2 | open |
| FU-38 | Under 600 px tall on touch, the effects sheet's Duration block and colour scopes row scroll with the content instead of sticking (taller phones keep them sticky) | lane AJ #529 | - | done, note |
| FU-39 | Wave 8 rows: Matroska DisplayWidth, Ogg Opus over 3+ pages, 48 MP import freeze (it was the export-format probe, 0.9 s), Hebrew Device check: fixed #544. Left: dark-theme tritan pairs rely on other cues | lanes AL, AN, AO | next | mostly fixed (#544) |
| FU-40 | Android smoke HEVC step: opens Media first (#541), adds the clip with its + button (the timeline is not empty, so imports stay in the bin). Run 49413161925: the emulator decodes HEVC but its GL cannot import the frames ("non-existent mailbox"), so nothing is drawn; the step now skips with that reason and still fails on a sideways picture. The upright check needs the S24 | lead | device run 2 | open |
| FU-41 | Wave 9 export rows (lane AP, /mnt/project-files/m5/wave9/ap/findings.md): AP-2 colour tags full range (= M5P-6, readback speed on S24); AP-3 half-speed sound starts up to 34 ms early (under a frame); AP-4 hardware AAC untestable in containers; AP-6 Opus re-import adds ~6 ms per generation; AP-8 a capped preset that cannot fit (WhatsApp, 20 min) retries 4 passes instead of saying so first; AP-9 a 6-line portrait title reaches the 9:16 app UI zones; AP-10 an unbreakable long word overflows; no free-space check before export. AP-11 fix (20 min export died at 100%) has a unit test but no full run: S24 | lane AP | next / device run 2 | open |
| FU-42 | New tools (#545, #547, #548: Split scenes, Remove silence, Cut to beat; AI-11, AI-07 silence, AI-12 pulled from M6 under the owner's 2026-12-15 02:20 IST "progress beyond the family release"): AI-12 waits on his OK for this release (revert #548 alone if not). Fresh-eyes calls: the done toast has no Undo button of its own; Cut to the beat is not in the desktop right-click menu. S24: a real 1-3 min video (counts, progress, Cancel, words clipped at the default level), VideoFrame.copyTo path on phone decoders | lanes AQ, AO | device run 2 / owner | open |
| CI-01 | RGB parade (PV-04) | M4 T2-05 | wave 3 | done #451 |
| CI-02 | LUT: DOMAIN other than 0..1; remove a LUT from the library | M4 T1-08 | wave 3 | done #451 (DOMAIN resampled; remove a LUT after a confirm) |
| CI-03 | Sound during speed ramps (muted today) | M4 T3-03 | wave 3 | done #450 |
| CI-04 | Text and shape number fields apply on every keystroke (FH3-3..5) | M4 exit | wave 3 | done #477 (number fields commit on Enter or blur, one history step) |
| CI-05 | CF-1 five lanes at 1280x800 | M4 CF-1 | wave 3 | done #478 (five-lane smoke at 1280x800) |
| CI-06 | M3 carry-ins C-09, W1-04, S6-4, S6-6, C3-6, C3-8, C3-9 and the M3 P3 set | M4 CF-2 | wave 3 | moved -> later (C-09, W1-04, S6-4, S6-6, C3-6, C3-8, C3-9 need downloads, native builds or devices that containers lack; lanes T/U, lead 2026-12-13) |
| CI-07 | M4 final-audit P2/P3 rows (FP5-3, FD5-1 on a device, FD5-3, FP5-7, FD5-5, FD5-7, the P3s) | docs/m4/journeys-final.md | wave 3 | done #478, #481 (FD5-3, FP5-7 checkerboard, FD5-5 nested sound mark only with sound, FP5-3 scopes 106 px on the phone sheet); re-check of the rest in docs/m5/lane-v-recheck.md (#483), fixes #484-#486; what stays open is FU-22..FU-24 |
| CI-08 | Editing-polish backlog left after round 12 | docs/m4/editing-polish.md | wave 3 | done #483-#486 for items 7-12 (A7 zoom to tiny pieces, A9, A12 size tooltip, reversed waveform); unchecked bits of items 8 and 13 go to the wave 4 audit |
| CI-09 | D-02 desktop export resume, D-03 desktop image formats | M2.1 D-02/D-03 | - | open: blocked on the native-media build (#52) and the Windows check after 2026-12-15 |

## Out of M5
EF-06 stabilization and EF-07 tracking (M6, M4 lead decision). ProRes 4444 and alpha PNG/APNG/WebP (later, ADR 0004 has no encoder). Store listings need the name check first (ADR 0012).

## Wave 1 (2026-12-12 IST)
Merged into m5: #437, #444 (A memory), #439 (B background export, share, drag out), #443 (C stylus, palm, trim and reorder), #445 (F updates, no network before Download), #440 (baseline audit), #442 and #448 (m4 synced: process tooling, polish rounds 12-13, tsconfig by glob).
Metrics (`node scripts/process-metrics.mjs --base m5 --since 2026-12-12T13:00:00Z`, 15:15 IST): 11 PRs, 2.6 pushes/PR, 2.2 verify runs/PR, 3 red (0.27/PR), 1 stall over 30 min (#448's figure counts m4 commits; no lane waited). Main cost: #439, 8 pushes from tests/tsconfig.json conflicts (L-04 seen 3, new L-13).

## Wave 3 (2026-12-12 IST)
Merged into m5: #450 (J ramp sound), #451 (I music fit, history, first run, parade, LUT), #452 and #460 (H notices, landscape, tablet), #454 (D2 mobile CI),
#456 (G phone sheets), #457 (K move clips, volume on the timeline, reorder strip), #458 (E Android doors), #461 (m4 effects and transitions fix synced;
the sync broke two specs: Looks tiles 4 px under the 360x640 fold, now flatter thumbnails; m4's sim8 D5 spec expected the music offer that BL-4 replaced).
Metrics (`node scripts/process-metrics.mjs --base m5 --since 2026-12-12T15:30:00Z`, 21:40 IST): 13 PRs, 3.2 pushes/PR, 2.3 verify runs/PR, 7 red (0.54/PR),
4 stalls over 30 min (worst #456, 135 min with no CI run). Red runs mostly stale specs after a behaviour change (new L-14) and timed-UI spec races (new L-15).

## Wave 3b (2026-12-12/13 IST)
Merged into m5: #462, #465 (L flakes, export first steps, trim snap, LUT smoke, history), #464 (M mid-M5 audit), #467 (P landscape header, reorder
thumbnails, ramp badge, Colour one-line), #468 (Q AAC, true sizes), #469 and #474 (m4 #466 and #472 synced: effects drawer, touch trim, GPU recovery,
transitions from black), #470 (N newcomer doors), #471 (R Apply to all). The M4 effects thread handed effects/** and transitions/** to M5 at 22:57 IST.
Metrics (`node scripts/process-metrics.mjs --base m5 --since 2026-12-12T19:40:00Z`, 00:40 IST): 10 PRs, 2.9 pushes/PR, 2.4 verify runs/PR, 3 red (0.3/PR),
0 stalls over 30 min. Main cost: stale specs after a strip or behaviour change again (L-14 repeated in lanes L, N, Q after it was briefed: escalated).

## Wave 3c (2026-12-13 IST)
Merged into m5: #473 (S Android app smoke on the emulator, keep-awake during export), #477 (T number fields, smooth copy, tablet cards), #478 (U checkerboard,
nested sound mark, five-lane test), #481, #483-#486 (V re-check of the open P2/P3 rows, scopes on the phone sheet, tiny-piece zoom, colour starters,
preset rename, keyframe announcements), #482 (m4 #480 synced: colour tools start visible). The 21 "effect does nothing" flags of the local journey run
were a metric false positive (M4 thread fixed the metric); every effect changes the picture on screen.
Metrics (`node scripts/process-metrics.mjs --base m5 --since 2026-12-12T22:40:00Z`, 04:30 IST): 10 PRs, 3.8 pushes/PR, 3.7 verify runs/PR, 2 red (0.2/PR),
0 stalls over 30 min. Pushes are high because of #473 (15 pushes to iterate a CI-only emulator job, L-17); without it 2.6/PR. Three Sonnet lanes (T, U, V)
stopped with most of their time box left (L-16).

## Wave 4a (2026-12-13 IST)
Merged into m5: #487 (wave 3c ledger), #488 (W exit measurements), #489 (X final persona audit), #490 (Y export size caps), #491 (AA phone layout and plain
words), #492-#494 (Z touch timeline, transitions, tiles). Lead re-check of the P1 on the built app (09:15 IST, local `vite preview`): a 33 s detailed 1080p
clip exported with Discord "under 10 MB" made 8.7 MB at 390x844, WhatsApp "under 16 MB" made 12.1 MB at 1280x800 (were 17.1 and 17.2 MB in the audit);
the re-encode and "Make it smaller" path is covered by tests/smoke/export-caps.spec.ts (forced overshoot).
Metrics (`node scripts/process-metrics.mjs --base m5 --since 2026-12-13T02:31:00Z`, 09:16 IST): 7 PRs, 3.6 pushes/PR, 3 verify runs/PR, 4 red (0.57/PR),
0 stalls over 30 min. Lane Y's green verify went stale three times while Z and AA merged (about 40 min, L-18); #492 red on a desktop spec next to the moved
transition card (L-14: the lane ran the whole phone project but not desktop).

## Wave 5 (2026-12-13 IST)
Merged into m5: #499 (AB pro persona sim, docs/m5/journeys-pro.md), #500 (AB2 deep pass M5P-33..57), #498 (device run 1 fixes: icon, Play vs grab bar,
Android decoder detach + caps + stall self-heal, About dialog), #501 and #507 (AC: sliders move only after a sideways drag; In/Out in sequence fps, Ctrl+K
stays the palette, key labels and Click/Tap words), #502 (AD: RECORD_AUDIO, VIBRATE, notifications via the service worker), #503 (lead: effects panel restyle,
track menu on screen), #504 (AE: capped exports up to 3 passes, honest size ranges, BT.709 tags), #505 (lead: first-timer polish), #506 (AF: 7 family fixes),
#508 (lead: Voice-over step in the Android smoke passes: tap then click fallback, the page's mic explanation). APK 3 = run 49162452853.
#504 was merged by API after a local check without a fresh verify when m5 had moved by code (lead slip, L-18 note).

## Wave 6 overnight (2026-12-14 IST, owner "Yes" 01:16)
Merged into m5: #509-#513, #520 (AI: AC's parked J/L cuts and one timecode style, slider looks, palette finds clips/titles/markers, Android
POST_NOTIFICATIONS, Discord first try, palette ordering), #514, #516, #521 (AH: thumbnail flicker = lean mode blanking filmstrips, now 95% -> 0% blank
frames in a touch scrub; M5P-33; drag ghost, Playhead chip, design tokens, menus fit, Export open 2x faster, keyboard track headers, icon sizes), #515,
#519, #522 (AG: Blank space, Mark while playing, Remove all markers, Beats in the music menu, colour blanks, Add space before/after, a 16 s sample edit,
project names, first-run journey fixes). APK 4 = run 49205177038 on e3bfff1a: 11/11 emulator steps and MEM pass.
Metrics (`node scripts/process-metrics.mjs --base m5 --since 2026-12-13T07:00:00Z`, 06:20 IST): 26 PRs, 4.2 pushes/PR, 3.2 verify runs/PR, 5 red (0.19/PR),
12 cancelled, 6 stalls over 30 min (worst #507, 65 min, no run while conflicted). The merge train cost about 2 h in lane AI (m5 moved under every PR, L-18).

## Wave 7 (2026-12-14 IST, owner allowed 14:00)
Merged into m5: #524 (AJ: first song at 0:00, no auto-select after Split on touch, sample title on frame 0, drag right opens a gap), #525, #526 (AK: probe
sets a fresh device's first capped try, notify answers a tap, GIF/WebP/APNG sizes as a range), #527-#530 (AJ: Split in the landscape bar, 44 px Canvas at
768, phone More labels at 320, Duration slider reachable under 600 px tall, gap push on touch). AK export sweep: every preset, custom, GIF, sound only and
In-Out played with exact lengths and sizes inside the promise. APK 5 = run 49324694212 on 1b2ae42e: 11/11 emulator steps and MEM pass.

## Wave 8 (2026-12-14 IST evening, owner: "new kinds of tests")
Merged into m5: #535, #537 (AL real home videos: rotated cards, 5.1 centre voice, 48 MP EXIF photos, decode pool for 60 photos, 4K canvas cap, Ogg Opus
import, anamorphic `pasp`, Ogg page joins, seek guard race, Android HEVC step), #533, #538, #540 (AM life happens: seeded monkey, crash mid-voice-over keeps
the take, hidden mid-take/mid-play, low storage, two tabs read-only until free, monotonic lock wait, sideways export screen), #532, #534, #536, #539 (AN:
colour emoji in titles and exports, Hebrew/Arabic direction, Android text size cap 130%, Hebrew UI as a menu choice (owner: setting only), grandparent
journey fixes, overlay colours for colour-blind users, F6 area jump). APK 6 = run 49391586107 on 15e65434: 11/12 emulator steps (HEVC step failed in the
script, FU-40) and MEM pass.

## Wave 9 overnight (2026-12-15 IST, owner: "more tests and fixes ... even progress beyond the family release")
Merged into m5: #544, #549 (AO: wave 8 leftovers, fresh-eyes test of the new tools, shorter fling), #546, #550 (AP: export file forensics on every preset:
sync 0 ms, CFR, exact duration, faststart, -14 LUFS; lossy true-peak ceiling -1.5 dBTP; 60-photo slideshow memory leak; 20 min export kept reporting
while finishing), #545, #547, #548 (AQ: Split into scenes, Remove silent parts, Cut to the beat; scenes 172 s -> 39 s on a 20 min clip). APK 7 = run
49466908595 on 2f7f4823: 11/11 emulator steps (HEVC skipped: emulator GL, FU-40) and MEM pass (peak 664 MB).
Lessons (not added: the ledger is at its cap of 20): profile before fixing (AO: the 48 MP freeze was the export probe, not the poster; AQ: 91 % of
scene time was canvas readback, not decode); a phone bottom sheet hides the timeline, so timeline-only feedback needs a copy in the sheet. Lanes AP and
AQ again reported done hours early (L-16): a follow-up list sent by the lead kept them going.

## Lead handoff
**2026-12-12 17:30 IST** (lead 1). Wave 1 done. Running: D (phone shells, PR #447; workflow and DEPLOYING rows wait for the owner), G (phone sheets, BL-1, Opus). Owner answered both asks 18:41 IST (CI yes but lean; no stores). M4 is NOT accepted (effects/transitions); an M4 fix thread owns effects/**, transitions/** and the drawer on m4 until ~21:35 IST; merge m4 into m5 after it lands. Next when a slot frees: D2 (APK builds), lane H (BL-2 notices, BL-6 landscape, BL-5 tablet; layout files after G), lane I (BL-4 music trim, BL-7 history, BL-8 first run, CI-01..04 carry-ins). Owner asks open: mobile CI workflows, stores. Briefs: /mnt/project-files/m5/briefs/.

**2026-12-12 21:40 IST** (lead 1). Wave 3 merged (above). Running: L (flakes, export defaults, cutaways, FU-8, FU-9, FU-15; finish 06:00 IST), M (mid-M5 persona audit, finish 03:00 IST). Next: wave 3b from M's findings plus FU-10..FU-14; device run 1 checklist for 2026-12-14 (needs the owner's Android keystore secrets for in-place updates).

**2026-12-13 00:40 IST** (lead 1). Wave 3b merged (above). Running: S (smoke inside the Android app in label-gated mobile CI, FU-12; finish 2026-12-13 20:00), T (carry-ins CI-04..08, FU-10, FU-13b; finish 2026-12-14 14:00). Device run 1 checklist: /mnt/project-files/m5/device-run-1.md (owner asks: optional Android keystore secrets; a way to put m5 on the iPhone).

**2026-12-13 04:30 IST** (lead 1). Wave 3c merged (above); no lane running. Next: an exit-measurements lane (MEM in the emulator job, EXPORT from the diagnostics export check), then device run 1 on 2026-12-14 (one mobile-build run on m5 for the APK, one static preview of m5 for the iPhone, label off right after), then wave 4 (final persona audit with first-timers, device run 2, exit claim 2026-12-16 20:00).

**2026-12-13 09:20 IST** (lead 1). Wave 4a merged (above); no lane running. Next: device run 1 on 2026-12-14 morning (one `mobile-build` run on m5 for the APK, which also confirms FU-28; one static preview of m5 for the iPhone, label off right after; one message to the owner with both links and /mnt/project-files/m5/device-run-1.md), then fixes from it, device run 2 and the exit claim on 2026-12-16 20:00.

**2026-12-14 06:20 IST** (lead 1). Waves 5 and 6 merged (above); no lane running. APK 4 sent to the owner for the S24. Next: owner feedback on APK 4, FU-30/31, device run 2, exit claim, m5 -> main PR (owner OK).

**2026-12-14 18:25 IST** (lead 1). Wave 7 merged (above); no lane running. APK 5 sent to the owner. Next: his APK 4/5 points, device run 2 (FU-26, FU-37, colour tags speed), exit claim, m5 -> main PR (owner OK).

**2026-12-14 23:55 IST** (lead 1). Wave 8 merged (above); no lane running. APK 6 sent to the owner. Next: his APK 4-6 points, device run 2 (FU-26, FU-37, FU-40, colour tags speed), exit claim, m5 -> main PR (owner OK).

**2026-12-15 07:45 IST** (lead 1). Wave 9 merged (above); no lane running. APK 7 sent to the owner. Next: his APK 4-7 points, the AI-12 OK (FU-42), device run 2 (FU-26, FU-27, FU-37, FU-40, FU-41, FU-42, colour tags speed), Android signing key (ask once, he is home from Dec 15), exit claim, m5 -> main PR (owner OK).
