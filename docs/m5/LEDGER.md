# M5 Mobile: ledger

The ONE list of open M5 items. Only the lead edits it. States: `open`, `proposed`, `in PR #n`, `done #n`, `moved -> M<x> (why, who decided)`.

## Kickoff (lead, 2026-12-12 15:30 IST; owner asks on the thread, defaults below until answered)
1. **Exit (testable):**
   - **SMOKE**: every M1-M4 smoke flow passes in the Android app on the emulator (API 34, 4 GB, 720x1600, CI) and in the iOS app on the simulator (CI); the owner's checklist run passes on the Galaxy S24 (Android app) and the iPhone 14 (PWA, or the iOS app if the store question is answered "pay"). Replaces the roadmap's "2 iOS, 3 Android" lab, which the owner does not have (ADR 0013). Lead default, owner may overrule.
   - **EXPORT**: 1080p30 export of a 5 min project in <= 5 min on the low-end Android reference (ADR 0013 calibrated proxy: S24 time scaled by the A15-class ratio).
   - **SIZE**: Android APK and iOS app < 80 MB without models, measured in CI.
   - **MEM**: edit and export a 5 min 1080p project in the 4 GB emulator without the app being killed.
   - **UX**: the final phone + tablet journey audit (same journeys as the baseline) shows no P0/P1 at the CapCut bar.
2. **Landing branch:** `m5`, cut from the `m4` head (`17a6a538`) because M4 (PR #399) is not in `main` yet. Worker PRs target `m5`. When #399 merges, `m5` merges `main` once. One `m5` -> `main` PR at the exit.
3. **Mobile shell (ADR 0023, proposed):** the phone apps run the web build and the wasm engine in the system webview; native code only for OS doors (share, save to gallery, open-with, keep-awake, updates).
4. **Owner asks (open):** (a) may the M5 lead add the mobile build workflows directly (chain-of-command rule); (b) app stores: free route (Android APK on GitHub Releases, iPhone keeps the PWA) or pay Apple $99/yr + Google $25 now.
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
| MB-01 | Android app: `tauri android init` committed, APK built in CI (debug + release, self-signed), runs the web engine in the WebView | ROADMAP M5 | D | open |
| MB-02 | iOS app: `tauri ios init` committed, simulator build in macOS CI | ROADMAP M5 | E | open |
| MB-03 | Install size < 80 MB (models excluded), CI check on APK and app | ROADMAP M5 exit | D, E | open |
| MB-04 | OS doors in the phone apps: share sheet, save to gallery / Photos, open-with `.overcut`, camera-roll picker | ROADMAP M5, EX-08, UX-12 | D, E | open |
| MB-05 | XT-07 updates: web "new version ready" prompt; desktop updater (signing key is an owner secret); phone apps: store or an opt-in release check | XT-07 | F | open |
| MB-12 | No network before the person asks: the captions/models flow tried huggingface.co twice before Download was pressed (B0-23); model download UX on phones: size, Wi-Fi hint, ask once (B0-7) | J-0 | F | open |
| MB-06 | Background export rules on phones (EX-03): what pauses or continues when the app is hidden, resume, finished notice, keep-awake | ROADMAP M5 | B | open |
| MB-07 | Memory on 3-4 GB devices: per-tier caps for caches, decoders, proxies and undo; drop caches under pressure or when hidden | ROADMAP M5 | A | open |
| MB-08 | Stylus precision and palm rejection | M2-049 (moved from M2.1, owner 2026-11-30) | C | open |
| MB-09 | UX-02 touch polish; phone layouts for every M1-M4 flow (from J-0) | ROADMAP M5 | C, wave 3 | open |
| MB-10 | UX-12: drag media to and from other apps; handoff between devices via file | UX-12 | B | open |
| MB-11 | ADR 0023 mobile shell | lead | lead | in this PR |
| BL-1 | Tool sheets on phones: the first row of tiles shows on open; long sheets (Colour, Transition, Volume, Text, Speed ramp) split into tabs; the timeline and picture keep a usable size (B0-1, 2, 3, 10, 13, 16, 17, 18, 26) | J-0 | wave 3 | open |
| BL-2 | Notices: short-lived, never over the timeline or across screens (B0-4, B0-28) | J-0 | wave 3 | open |
| BL-3 | Trim assist with the centre playhead, reorder collapse, 44 px track-header targets (B0-5, B0-15, B0-20) | J-0 | C | in lane C |
| BL-4 | Music longer than the video is trimmed to it on import (B0-6) | J-0 | wave 3 | open |
| BL-5 | Tablet: selecting a clip opens its panel, a wider panel, cleaner media cards, touch empty-state text (B0-8, B0-11, B0-22, B0-27) | J-0 | wave 3 | open |
| BL-6 | Landscape phone layout (B0-9) | J-0 | wave 3 | open |
| BL-7 | History after reload (Undo off, Redo on) (B0-19); Delete looks disabled while enabled (B0-14) | J-0 | wave 3 | open |
| BL-8 | First run: sample on the empty state (B0-21); Import subtitles in the Captions sheet (B0-24); export preview in the real aspect (B0-25) | J-0 | wave 3 | open |
| BL-9 | Export says "keep this page open" (B0-12) | J-0 | B | in lane B (MB-06) |
| CI-01 | RGB parade (PV-04) | M4 T2-05 | wave 3 | open |
| CI-02 | LUT: DOMAIN other than 0..1; remove a LUT from the library | M4 T1-08 | wave 3 | open |
| CI-03 | Sound during speed ramps (muted today) | M4 T3-03 | wave 3 | open |
| CI-04 | Text and shape number fields apply on every keystroke (FH3-3..5) | M4 exit | wave 3 | open |
| CI-05 | CF-1 five lanes at 1280x800 | M4 CF-1 | wave 3 | open |
| CI-06 | M3 carry-ins C-09, W1-04, S6-4, S6-6, C3-6, C3-8, C3-9 and the M3 P3 set | M4 CF-2 | wave 3 | open |
| CI-07 | M4 final-audit P2/P3 rows (FP5-3, FD5-1 on a device, FD5-3, FP5-7, FD5-5, FD5-7, the P3s) | docs/m4/journeys-final.md | wave 3 | open |
| CI-08 | Editing-polish backlog left after round 12 | docs/m4/editing-polish.md | wave 3 | open |
| CI-09 | D-02 desktop export resume, D-03 desktop image formats | M2.1 D-02/D-03 | - | open: blocked on the native-media build (#52) and the Windows check after 2026-12-15 |

## Out of M5
EF-06 stabilization and EF-07 tracking (M6, M4 lead decision). ProRes 4444 and alpha PNG/APNG/WebP (later, ADR 0004 has no encoder). Store listings need the name check first (ADR 0012).

## Lead handoff
**2026-12-12 15:50 IST** (lead 1). m5 cut from m4; kickoff #435 and baseline audit #440 merged. Wave 1 running: A (memory), B (background export, share), C (touch, stylus, trim assist), finish 23:00 IST. Next: wave 2 D (Android), E (iOS), F (updates + MB-12). Owner asks open: mobile CI workflows, stores.
