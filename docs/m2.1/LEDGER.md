# M2.1 Media: ledger

The ONE list of open M2.1 items. Only the lead edits it. Every finding, follow-up, deferral and scope change goes here.
States: `open`, `proposed`, `in PR #n`, `done #n`, `moved -> M<x> (why, who decided)`.

## Kickoff decisions (owner, 2026-11-30 20:40 IST: "all as recommended")
1. **Exit criteria (testable):**
   - **E3:** a 30 min 4K project with proxies on the Windows laptop plays at 30 fps with 0 dropped frames, and a trim or move shows in the preview in <= 100 ms (`/diagnostics`). The container bench gives a calibrated estimate first.
   - **E4:** an automated test on a synthetic 2 h project shows A/V drift < 1 frame in preview and in export.
   - **Resume:** a smoke test kills an export partway and resumes it; the output has the exact length and passes the parity check.
   - **Formats:** every row of the support matrix has a test; an unsupported format gets a clear message that names it.
   - **UX bar:** `docs/m2.1/journeys.md` shows no P0/P1 at the CapCut bar, in both the baseline and the final audit.
2. **Landing branch:** `main`, small PRs, each leaving it shippable. No milestone branch.
3. **Device runs:** Windows laptop + Galaxy S24, once after the proxy/playback wave and once at exit. Mac, iPhone 14 and the 5-person activation test stay field validation unless the owner arranges them.
4. **Scope:** tiers below. Stylus and palm rejection (M2-049) moved to M5 Mobile.
5. **ADR 0019:** local-only crash reports in M2.1, no server; the remote endpoint is deferred to M3 or later. ADRs 0016-0018 are accepted by the lead when each spike's numbers come in.
6. **Out of scope:** hardware encoders beyond WebCodecs, cloud sync, the OpenH264 desktop pins (#72).

## Items
| ID | What | Source | Lane | State |
|---|---|---|---|---|
| T1-01 | Proxy job: background, resumable, per-device policy, cache limit; accept ADR 0016 | PM-05, M2-020/027 | media | done #281 (web; ADR 0016 accepted; container seek p50 272-301 -> 53-54 ms) |
| T1-02 | Preview on proxies + adaptive quality ladder, never drop audio | PV-02, M2-028 | media | done #281 (proxy) + #287 (quality ladder; audio never trimmed) |
| T1-03 | A/V drift method + VFR policy (ADR 0017), VFR-to-CFR pts table | TL-22, M2-021/023 | media | done #283 (ADR 0017 accepted; E4 automated: max 0.2 frame over 2 h) |
| T1-04 | E3/E4 fixtures: synthetic 30 min 4K and 2 h drift generators, metrics | M2-034 | perf | done #283 (ADR 0017 accepted; E4 automated: max 0.2 frame over 2 h) |
| T1-05 | Export resume + queue persistence (ADR 0018), queue engine | EX-03, M2-022/031 | export | done #278 (web; byte-identical resume in the container; queue engine + toast) |
| T1-06 | Export queue UI: panel, pause/resume/cancel, estimates | EX-03, M2-050 | export | done #286 |
| T1-07 | GIF, animated WebP, APNG, still frame, image sequence | EX-05, M2-032 | export | done #289 (web) |
| T1-08 | Format support matrix + clear message for unsupported formats | PM-04, M2-033 | media | done #288 (matrix in ADR 0004, a test per row) |
| T2-01 | Group/ungroup + `Batch` op | TL-05, M2-006/044 | edit | done #290 |
| T2-02 | Detach/attach audio as separate ops | AU-03, M2-006 | edit | done #284 |
| T2-03 | Replace, extend, overwrite, insert-at-position | TL-20, M2-010 | edit | engine done #290; editor side done #296 |
| T2-04 | Speed freeze, reverse, loop | TL-10, M2-008/026 | edit | done #297 (schema 7) |
| T2-05 | Fixed centre playhead on the phone timeline | #250 | ui | done #293 (no opt-out; fling fix; 22 stale phone specs moved to the centred model) |
| T2-06 | Round-16 polish: waveform ink per lane, ripple/roll trims drive preview, gap selection, picture while exporting, custom selects in Canvas dialog, hover/press tokens, marker list | `docs/m2/ux-r16-brief.md` | ui | marker list, gap selection, trims drive preview, waveform ink: done #293; picture while exporting: done #295; Canvas dialog selects, hover/press tokens: done #299 |
| T2-07 | Playback while editing: measure no dropped audio during a drag on 20 tracks | PV-06, M2-029 | perf | measured #299 (smoke `edit-during-play`); found A-02 |
| T3-01 | Keyframe graph editor + copy keys | M2-048 | ui | done #300 |
| T3-02 | Image background fill | TL-19, M2-025 | render | done #304 |
| T3-03 | Collect / consolidate / link in place | PM-09, M2-052 | media | done #302 (Tauri path compile-checked only) |
| T3-04 | Local-only crash reports (save/copy, off-by-default toggle) | XT-06b, M2-053 | shell | done #294 |
| X-01 | Stylus / palm rejection | M2-049 | - | moved -> M5 (phones are where it matters; owner 2026-11-30) |
| X-02 | Remote crash-report endpoint (ADR 0019) | XT-06b | - | moved -> M3+ (needs a server; owner 2026-11-30) |
| F-01 | Field: Mac + iPhone 14 numbers, 5-person activation test | #88 | owner | open (field validation unless arranged) |
| F-02 | Device run 1: Windows laptop + S24 after the proxy/playback wave | kickoff | owner | open |
| F-03 | Device run 2: Windows laptop + S24 at exit | kickoff | owner | open |
| F-04 | S24 cached upload measurement is stale; re-measure on version change | M2-STATUS 4 | media | open |
| A-00 | Baseline journey audit (lane 0) -> `journeys.md` | lead | audit | done (`journeys.md`, this PR) |
| A-01 | Lane-0 prep: split `en.json` per area | lead | prep | done #275 |
| H-01 | **P0** Ripple trim (Magnetic on) moves the next picture but leaves its linked sound behind (~3 s desync) | PHONE-1 | hotfix | done #277 |
| H-02 | Roll/slide against a neighbour with linked sound moves its picture but not its sound | H-01 worker | hotfix | done #280 |
| H-03 | Speed change with "move later clips" is not link-aware (desyncs the next pair) | H-01 worker | hotfix | done #280 |
| H-04 | Drag-reorder (`hopOps`) moves the clips it jumps over without their linked sound (same desync class) | H-02 worker (#280) | edit | done #284 |
| D-01 | Desktop (Tauri) webview does not yet drive the native proxy builder for files opened by path | #281 | media | done #305 (compile-checked; mocked-invoke tests) |
| D-02 | Desktop export resume: the native encoder writes the MP4 itself, so nothing is resumable on desktop | #278 | export | blocked: needs `apps/desktop/native-media` + libav and the webview libs (not in the container; CI gap #52). Design in ADR 0018 (segments + stream-copy remux; desktop bar frame-exact) |
| W1-1 | Proxy takes ~4.6 min for a 3 min 4K clip before playback is smooth (container) | journeys-w1 | media | done #287 (est. 278 -> ~67 s; playhead region first; re-audit to measure) |
| W1-2 | "Resume export" shows 0% and no time saved although the dialog says the work is kept (verify whether it really restarts) | journeys-w1 | export | done #286 |
| W1-3 | A queued export is invisible until it starts | journeys-w1 | export | done #286 |
| W1-4 | First export ETA far too high ("about 3 minutes" for a 60 s job) | journeys-w1 | export | done #286 |
| W1-5 | Phone: timecode overlaps the "9:16" chip while the proxy ring shows | journeys-w1 | media | done #287 |
| W1-6 | 0.5 s flash of "File not found" after a reload | journeys-w1 | keep | done #294 |
| E3-APP | E3 runnable from the deployed app (/diagnostics button), so device runs need no checkout or toolchain | lead (vfr-drift.md device steps need Node+Rust on the laptop) | media | done #287 |
| D-03 | Desktop app: GIF/WebP/APNG/stills/image-sequence export is web-only | #289 | export | open (with D-01/D-02 desktop work) |
| L-01 | Lighter ladder rung: decode reference pictures only (needs a `stream` option in `types.ts`) | #287 | media | proposed (P3) |
| W3-1 | **P1** Pressing Play/scrub right after import starves the proxy: it ends at ~2% (1.1 MB stub), the toggle disappears, no retry | journeys-w3 | media | done #292 |
| W3-2 | Pause waits up to 16 s for the end of a 4 s part; two queue rows both named "Export"; Resume/Remove icon-only | journeys-w3 | export | done #295 |
| W3-3 | Ladder never steps back up (ends on "light" with the proxy ready); E3 misses 2 targets in the container (trend only) | journeys-w3 | media | ladder step-up done #292 (smoke made deterministic with a `decode-pace` test hook in #290); E3 numbers need the device run |
| W3-4 | Size estimates for picture formats far too high (PNG sequence 199 MB vs 17.5 MB, APNG 28 vs 3.9 MB) | journeys-w3 | export | done #295 |
| W3-5 | GIF & pictures dialog: native selects, mostly empty, no in/out range for the length | journeys-w3 | export | done #295 |
| W3-6 | Phone Media sheet: refusal card text cut under the bottom tab bar | journeys-w3 | media | done #292 |
| W3-7 | E3 page says "2 to 3 minutes" (takes 60-85 s); "Full quality" chip has no pressed state | journeys-w3 | media | done #292 |
| I-01 | Phone layout rules (Media sheet bottom edge, backdrop, `--above`) assume a 68 px tool strip; the strip is 71.4 px | #290 integration | ui | done #299 |
| W5-1 | Live picture while exporting costs ~1/3 of export speed (88 s vs 62 s hidden); nothing says Hide is faster | journeys-w5 | export | done #301 |
| W5-2 | Extend (E) failure shows engine text ("Batch { index: 0, cause: OutOfRange }") | journeys-w5 | edit | done #301 |
| W5-3 | Phone: no touch way to select several clips, so Group needs a keyboard | journeys-w5 | ui | done #301 |
| W5-4 | Queue dialog action row cut off at 1440x900 with two jobs | journeys-w5 | export | done #301 |
| W5-5 | Markers all named "Marker"; list stays open after Jump | journeys-w5 | ui | done #301 |
| W5-6 | "Up to about" size slightly exceeded (9.59 vs 9.52 MB) | journeys-w5 | export | done #301 |
| W5-7 | Phone playback repaints the whole timeline canvas per frame since the centred playhead (4x CPU: worst frame 100 ms) | journeys-w5 | ui | done #301 |
| A-02 | **P1** Each edit during playback leaves a 90-200 ms hole in the sound (`Player.reconfigure` pauses/plays; not counted as an underrun) | #299 measurement | media | done #303 |
| B-01 | Collect (#302) does not include the background image (#304) | #304 | media | in progress (lane F2) |
| FD-1 | **P1** Freeze frame ignores the playhead (hold at clip start, zero-length clip left) | final audits (FD-1 = FP-1) | edit | in progress (lane F1, `m21-final-fixes-1`) |
| FP-2 | Ladder never climbs back on phone (stays "light" with proxy ready) | final phone | media | in progress (lane F1) |
| FP-3 | Freeze/reverse/loop below the fold of the phone Edit sheet | final phone | ui | in progress (lane F1) |
| FP-4 | Drag starting 15 px inside a clip's left edge trims 12 s away | final phone | ui | in progress (lane F1) |
| FP-5 | 4K at 4x CPU without a proxy stalls up to 700 ms | final phone | media | open (P2; device run decides) |
| FP-6 | Save after a 4K import takes 4.8 s (was 1.2 s) | final phone | keep | open (P2) |
| FD-2 | A trim drag during playback pauses and does not resume | final desktop | ui | in progress (lane F2, `m21-final-fixes-2`) |
| FD-3 | After Hide, edits during an export silently do nothing (DESK-8 worse) | final desktop | export | in progress (lane F2) |
| FF-1 | H.264 video with an AC-3 track is refused whole instead of importing muted | final formats | media | in progress (lane F2) |
| FF-2..7 | P3s: garbage .mp4 message; reload in first 0.3 s of import loses it; late step pictures; ProRes fourcc in Details; refused cards sort first; exports one frame over | final formats | media | open (P3) |
| P-01 | Fresh worker containers lack `wasm-bindgen` 0.2.130 and a Playwright Chromium path for smoke | H-01 worker | process | filed #279 (process-request) |
| R-01 | **P1** Reload while a big file is still being copied turns the clip into missing media (511 MB re-pick, no warning) | FMT-4 | keep | done #282 |
| R-02 | **P1** A small MP3 counted as kept comes back "Media missing" after a reload | PHONE-2 | keep | done #282 |
| R-03 | Export running: warn before unload; dialog says "Editing is paused" but Hide allows editing; ETA optimistic late; "MP4: sound may not play" on every export; preset named "X" | DESK-7/8, PHONE-7/12, FMT-8 | export | done #278 |
| R-04 | UI thread p95 50 ms and a 333 ms hitch while an export runs hidden (phone) | PHONE-8 | export | done #286 (cause fixed; not reproducible in the container, confirm on device run 1) |
| R-05 | 4K playback ~6 fps / 0.6-0.9 s seeks with no visible hint or proxy offer | DESK-1, PHONE-4 | media | done #281 (quiet progress on the card and near the transport) |
| R-06 | Unsupported-codec message blames the container and suggests damage; ProRes shown as a fourcc; animated GIF imports as a 5 s still silently | FMT-1/2/3 | media | done #288 |
| R-07 | VFR: frame step repeats a picture every third step in the 30 fps part | FMT-5 | media | done #283 |
| R-08 | Export failure details have no Copy button | FMT-6 | shell | done #294 |
| U-01 | The first clip silently sets the project canvas (a 4K clip makes a 4K project) | DESK-9 | edit | proposed (P2) |
| U-02 | Toasts and a tooltip cover the transport/lanes or clip at the window edge | DESK-13/14, PHONE-13 | ui | proposed (P3, with T2-06) |
| U-03 | Export offers no 60 fps and no 1080p/4K choice beyond project size/720p/480p | DESK-5, FMT-9 | export | proposed (P3) |
| U-04 | Music longer than the pictures: offer loop/fade/trim at import | PHONE-9 | - | proposed: lead recommends moving to M3 (sound) |
| U-05 | Trim handle hit zone ~32 px on touch (< 44 px) | PHONE-10 | ui | proposed (P2) |
| U-06 | Phone media sheet covers preview + timeline; no per-tile actions; a 511 MB file is copied in full into the 2 GB store | PHONE-11 | media | proposed (P2; the copy policy goes with T1-01 proxies) |
| U-07 | Tablet portrait/landscape: media panel cut off while space under the timeline is empty; Projects link 85x36 | TAB-1/2/3, PHONE-14 | ui | proposed (P2) |

## Lead handoff
- **State (2026-12-01 15:30 IST):** main green through #301 (`58c54b5` pending CI at writing). Merged in M2.1: #275 #276 #277 #278 #280 #281 #282 #283 #284 #285 #286 #287 #288 #289 #290 #291 #292 #293 #294 #295 #296 #297 #298 #299 #300 #301.
- **Exit criteria:** E4 automated (#283, max 0.2 frame / 2 h); resume automated (#278, byte-identical in the container); formats matrix with a test per row (#288); E3 measurable in-app (#287 `/diagnostics` -> Heavy-media check) but **needs the owner's device run**; UX bar: last audit `journeys-w5.md` has no P0/P1; A-02 (P1, audio hole on edit during play) found after it, fix running.
- **Running:** lane C `session_01VHHsodDbkFy4SdeueVhNuS` (T3-03, PR #302), lane A `session_01VHHsocdcahaMa1qdd9GCUv` (A-02), lane B `session_01VHHsoeDquMZinUJz5sRuHx` (T3-02).
- **Left:** D-01 desktop proxies (compile-only in the container); D-02/D-03 blocked on the native-media build (#52): propose moving to field validation/M5 with the owner; L-01 (proposed P3); U-01..U-07 (owner); F-01..F-04 (device items); final journey audit (same journeys as the baseline: D1-D7, P1-P5, F1-F4) on main after lanes A/B/C; then `docs/M2.1-STATUS.md` (shape of M2-STATUS) and `🔴 NEEDS YOU: accept M2.1`.
- **Workers report to** the lead session `session_01VHHsobHDTxXndxyi5dewTs` (send_message). A fresh lead must tell running workers its own session id.
- **Open owner asks:** U-01..U-07; device run 1 results (asked 2026-12-01 02:48 and 06:45 IST).
- **Cost note:** timeline/editing lanes ran $6-10 each against a $2.50 budget; audits ~200k tokens each on Sonnet.
