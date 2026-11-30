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
| T1-01 | Proxy job: background, resumable, per-device policy, cache limit; accept ADR 0016 | PM-05, M2-020/027 | media | open |
| T1-02 | Preview on proxies + adaptive quality ladder, never drop audio | PV-02, M2-028 | media | open |
| T1-03 | A/V drift method + VFR policy (ADR 0017), VFR-to-CFR pts table | TL-22, M2-021/023 | media | open |
| T1-04 | E3/E4 fixtures: synthetic 30 min 4K and 2 h drift generators, metrics | M2-034 | perf | open |
| T1-05 | Export resume + queue persistence (ADR 0018), queue engine | EX-03, M2-022/031 | export | open |
| T1-06 | Export queue UI: panel, pause/resume/cancel, estimates | EX-03, M2-050 | export | open |
| T1-07 | GIF, animated WebP, APNG, still frame, image sequence | EX-05, M2-032 | export | open |
| T1-08 | Format support matrix + clear message for unsupported formats | PM-04, M2-033 | media | open |
| T2-01 | Group/ungroup + `Batch` op | TL-05, M2-006/044 | edit | open |
| T2-02 | Detach/attach audio as separate ops | AU-03, M2-006 | edit | open |
| T2-03 | Replace, extend, overwrite, insert-at-position | TL-20, M2-010 | edit | open |
| T2-04 | Speed freeze, reverse, loop | TL-10, M2-008/026 | edit | open |
| T2-05 | Fixed centre playhead on the phone timeline | #250 | ui | open |
| T2-06 | Round-16 polish: waveform ink per lane, ripple/roll trims drive preview, gap selection, picture while exporting, custom selects in Canvas dialog, hover/press tokens, marker list | `docs/m2/ux-r16-brief.md` | ui | open |
| T2-07 | Playback while editing: measure no dropped audio during a drag on 20 tracks | PV-06, M2-029 | perf | open |
| T3-01 | Keyframe graph editor + copy keys | M2-048 | ui | open |
| T3-02 | Image background fill | TL-19, M2-025 | render | open |
| T3-03 | Collect / consolidate / link in place | PM-09, M2-052 | media | open |
| T3-04 | Local-only crash reports (save/copy, off-by-default toggle) | XT-06b, M2-053 | shell | open |
| X-01 | Stylus / palm rejection | M2-049 | - | moved -> M5 (phones are where it matters; owner 2026-11-30) |
| X-02 | Remote crash-report endpoint (ADR 0019) | XT-06b | - | moved -> M3+ (needs a server; owner 2026-11-30) |
| F-01 | Field: Mac + iPhone 14 numbers, 5-person activation test | #88 | owner | open (field validation unless arranged) |
| F-02 | Device run 1: Windows laptop + S24 after the proxy/playback wave | kickoff | owner | open |
| F-03 | Device run 2: Windows laptop + S24 at exit | kickoff | owner | open |
| F-04 | S24 cached upload measurement is stale; re-measure on version change | M2-STATUS 4 | media | open |
| A-00 | Baseline journey audit (lane 0) -> `journeys.md` | lead | audit | open |

## Lead handoff
- **Wave:** kickoff done; lane 0 (baseline journey audit) next.
- **Running:** nothing.
- **Next step:** build `main`, run up to 3 Sonnet auditors, write `journeys.md`, add findings as rows, plan wave 1 (T1-01/T1-03/T1-05 spikes-first: three separate lanes).
- **Open owner asks:** none.
