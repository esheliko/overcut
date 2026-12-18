# M5 exit measurements (MEM, EXPORT, SIZE)

Lane W, 2026-12-13. One row per exit criterion of `docs/m5/LEDGER.md` (Kickoff). Every number says how it was measured, when, and from which run.

| Criterion | Target | Number | Status |
|---|---|---|---|
| SIZE | Android APK and iOS app < 80 MB without models | APK arm64 **18.2 MB**, x86_64 18.7 MB; iOS simulator app **15.8 MB** | **pass** (2026-12-13) |
| MEM | edit and export a 5 min 1080p project on the 4 GB emulator without the app being killed | app alive (same pid) through import, cut, effect, export to 43% and /diagnostics (22 min); peak memory **667 MB** (export phase 645 MB) | **pass on the emulator; full 5 min export on the S24 (device run 1)** |
| EXPORT | 1080p30 export of a 5 min project in <= 5 min on the low-end Android reference | emulator `x_realtime` 0.21 (not the exit number); exit number from the S24 x ratio below | **device run 1** |

## SIZE (measured in CI)
- How: the `android apk` job of `mobile.yml` checks every APK against `MAX_MB=80` and prints each size; the `ios simulator app` job does the same for `OverCut.app` (`du -sk`, unzipped). Both fail the run over 80 MB (#454).
- Run: [mobile-build run 49050445358](https://github.com/esheliko/overcut/actions/runs/49050445358) (PR #473, head 1b2ea435, 2026-12-13 01:19 UTC), all jobs green.
- Numbers: `overcut-arm64.apk` 18.2 MB (the S24 build), `overcut-x86_64.apk` 18.7 MB (emulator), `OverCut.app` simulator build 15.8 MB. Zipped simulator app artifact 14.8 MB. No models inside (they download on request, MB-12).
- Caveat: the iOS number is an unsigned simulator build. A device build (arm64, App Store thinning) is the same order but is not built in CI (no signing, owner decision: family-only, PWA on the iPhone), so the iPhone 14 runs the PWA and carries no app size at all.
- Result: **pass**, with 4x headroom.

## MEM (measured in CI, emulator)
- How: the label-gated `android-smoke` job (API 34 google_apis x86_64, 4096 MB RAM, 720x1600, swiftshader) runs `scripts/android-mem-export.mjs` after the short smoke. ffmpeg on the runner makes a 5 min 1080p30 H.264 + AAC clip (9000 frames); it is handed to a freshly installed APK through the open-with door (MediaStore `content://` VIEW intent, the way a gallery does it); the script cuts it at 1:00, adds a vignette, starts the 1080p export and polls it for up to 18 min. `dumpsys meminfo --package io.github.esheliko.overcut` (main process plus the WebView's sandboxed renderer) is sampled every ~4 s from before the import to the end.
- Pass = the main process has the same pid from first launch to the last sample and logcat has no kill or death of it (`has died`, `am_proc_died`, `am_kill`, lmkd, FATAL EXCEPTION).
- Honest limit: the emulator encodes in software, so a full 5 min export may not finish inside the 18 min cap. If so the project stays loaded in memory throughout, the progress at the cap is recorded with an extrapolated time, and the full 5 min export is the S24 check in device run 1 (ledger FU-6).
- Result (run [49059982016](https://github.com/esheliko/overcut/actions/runs/49059982016), PR #488 head 54333f0, 2026-12-13 03:20-03:43 UTC): **the app was never killed.** The main process kept pid 6104 from launch to the last sample, 0 kill/death lines in logcat (`has died`, `am_proc_died`, `am_kill`, lmkd, FATAL EXCEPTION), over about 22 minutes. The project was the full 5 min (300 s of media, 1 clip cut at 1:00 into 2 with a vignette; source 144 MB H.264 1080p30 + AAC); the open-with import took 16 s.
- Memory (kernel PSS of the main process plus the WebView renderer, sampled every ~4 s, 295 samples): idle 210 MB, after import 320 MB, editing 345 MB, **export peak 645 MB**, overall peak **667 MB** (main 136 MB + renderer 530 MB) while the diagnostics playback test ran after the export. Lowest system MemAvailable 1610 MB of 3922 MB. So the app used under a fifth of the 4 GB device and the system never got near killing it.
- Export on the emulator: 1080p 30 fps, 9000 frames; **43% (3,900 frames) after the 18 min cap**, extrapolated 42 min for the full 5 min (x_realtime about 0.12 on the project; the diagnostics short clip says 0.21). The emulator encodes H.264 in software on a shared 4-core CI runner with swiftshader, so this is a floor, not a phone number. The cap was reached with the export still healthy (progress and frame counts rising, memory flat at about 600 MB), then the script cancelled it. The complete 5 min export, and its memory, runs on the S24 in device run 1.
- Measuring lesson: `dumpsys meminfo` on this WebView app crashes it (native SIGTRAP in the WebView library, run 49058504411, `am_crash ... Native crash, Trap`): the first two label runs died to the measurement itself. The script now reads `/proc/<pid>/smaps_rollup` instead. The run's own PASS/FAIL line said FAIL only because the sampler counted the previous app's pid from before the reinstall; fixed in the script after that run (the numbers above are unaffected; no further label run was spent on it).

## EXPORT (calibrated proxy; the exit number comes from device run 1)
The target is "5 min of 1080p30 exported in <= 5 min", i.e. >= 1.0x real time, on a low-end phone. There is no low-end phone (owner decision 2026-11-22, ADR 0013), so:

1. Measure on the real Galaxy S24 (device run 1, steps in `/mnt/project-files/m5/device-run-1.md`): `/diagnostics` "Export speed" gives `x_realtime`, and one timed 5 min 1080p30 export gives `T_S24` in seconds.
2. Scale: **low-end time = T_S24 x R**, with R the published benchmark ratio of a Galaxy A15-class phone to the S24.
3. Pass when low-end time <= 300 s. Label the result **"calibrated proxy"** and state R.

Ratio R, from published Geekbench 6 numbers ([NanoReview, Galaxy S24 (Snapdragon 8 Gen 3) vs Galaxy A15 4G (Helio G99)](https://nanoreview.net/en/phone-compare/samsung-galaxy-s24-vs-samsung-galaxy-a15-4g); the A15's own [Geekbench listing](https://browser.geekbench.com/android_devices/samsung-galaxy-a15) agrees: 635 single, 1892 multi):

| Benchmark | S24 | A15 (Helio G99) | Ratio S24 / A15 |
|---|---|---|---|
| Geekbench 6 multi-core | 6434 | 1862 | **3.46** (headline R) |
| Geekbench 6 single-core | 2066 | 708 | 2.92 |
| Geekbench 6 GPU compute | 17,327 | 1,586 | 10.9 (stress bound) |
| AnTuTu 11 | 2,292,685 | 522,075 | 4.39 |

- Headline: R = **3.5** (CPU multi-core: demux, decode, audio, the encoder queue). The export pipeline is also GPU-composited and uses the phone's hardware H.264 encoder, which a CPU score does not capture, so the GPU-compute ratio 10.9 is given as a stress bound: it is what the number would be if the whole export scaled with the GPU.
- What that means for the S24 reading: with R = 3.5, **pass needs T_S24 <= 85 s** (S24 `x_realtime` >= 3.5 on the 5 min project). Under the stress bound (R = 10.9) it needs T_S24 <= 27 s (`x_realtime` >= 11). Report both, headline first.
- Caveats: the S24 benchmarks are for the Snapdragon model; an Exynos 2400 S24 (Israel/Europe) scores a little differently, so write down which chip the phone has (Settings > About phone). Geekbench ratios are not export ratios; this is a proxy and is labelled so.
- Emulator figure (for reference only, never the exit number): `/diagnostics` Export speed run inside the emulator job: x_realtime 0.21. The emulator encodes in software on a shared CI CPU with swiftshader, so it says nothing about a phone.

## What device run 1 still has to measure
1. S24 `/diagnostics` Export speed: `x_realtime` (and `ms_per_frame`), plus the chip name.
2. S24 timed 5 min 1080p30 export (T_S24), and peak memory during it (FU-6).
3. Then EXPORT = T_S24 x 3.5 (and x 10.9) against 300 s, written here as "calibrated proxy".
