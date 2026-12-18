# M5 device run 1 (2026-12-13 or 2026-12-14): Galaxy S24 app + iPhone 14 home-screen app

Draft by the M5 lead, 2026-12-12 21:45 IST; APK filled in 2026-12-13 10:20 IST; the iPhone link is the preview of this PR (one static preview, label removed right after).

## Before the run (the lead prepares it, asks Eshel once)
- [ ] Owner, one-time, optional: the Android signing secrets (DEPLOYING.md > Android signing). With them, every later APK installs over this one and keeps
      projects. Without them, each new APK needs the old one uninstalled first, and its projects go with it.
- [x] Lead: final build from m5 (f120087, all waves through 4a), 2026-12-13 09:21-09:58 IST: run https://github.com/esheliko/overcut/actions/runs/49081355346
      (APK, iOS check, in-app smoke 9/9, MEM pass: 5 min 1080p edit + export on the 4 GB emulator, same app process, peak 727 MB).
      APK: https://github.com/esheliko/overcut/actions/runs/49081355346/artifacts/16662329080 (signed in to GitHub on the phone; the zip holds
      two APKs: install `overcut-arm64.apk`, the x86_64 one is for the emulator). Link expires 2026-12-27. Signed with a per-run key (no secrets set).
- [ ] Owner OK needed: one Vercel preview of m5 so the iPhone can add it to the home screen (a static deploy; it uses no Vercel CPU, but it is a deploy).
      Alternative if not: the iPhone part waits for the M5 merge to main.

## On the Galaxy S24 (the Android app, about 20 min)
1. Download the APK link on the phone, tap it, allow "Install unknown apps" once, then install. Open OverCut.
2. Tap "Try a sample", or import 3 clips and a song from the gallery. Does the music stop where the video ends?
3. Cut one clip in two, drag a clip to another place, then undo. Does it all feel quick under your finger?
4. Open Effects, add a look and a blur. Can you see them on the picture while it is paused, while you drag along the timeline, and while it plays?
5. Add a fade between two clips. Can you see it when you scrub across the cut?
6. Export at 1080p. Switch to another app for 20 s, then come back. Did it carry on or resume?
7. When it finishes, tap Share and send it to yourself on WhatsApp. Then tap "Save to gallery" and find it in the Gallery app.
8. In WhatsApp or the Files app, open a video with "Open with OverCut". Does it land in OverCut?
9. Turn the phone sideways mid-edit. Is everything still reachable?
10. Anything confusing, slow or ugly: a screenshot plus one line is perfect.

## On the iPhone 14 (the home-screen web app, about 15 min)
1. Open the link in Safari, then Share, "Add to Home Screen". Open it from the home screen.
2. Repeat steps 2-5 and 9 from above.
3. Export, then Share, then "Save Video". Is it in Photos?
4. Lock the phone mid-export for 20 s, then unlock. What happened?

## Extra checks from wave 3b (the lead reads these on the phones' /diagnostics page or in the files)
- Export sound is AAC on both phones (lane Q, #468): the exported video plays WITH sound in Photos and in WhatsApp on the iPhone.
- The finished file's size is close to the "About X MB" the export sheet promised (hardware encoders; container OpenH264 ignores bitrate).
- S24: open Colour > Scopes and the Effects tiles: they draw (the Android emulator's GL could not read the preview back, lane S #473).
- S24: /diagnostics "Preview runs on" says WebGPU or WebGL2 (lane P, #467), and effects show either way.

## What the lead reads afterwards (FU-6)
Peak memory on a 5 min 1080p edit and export (the /diagnostics page shows it); a real background freeze mid-export; a real share and drag-out; the
captions model making no network request before Download is tapped.

## Exit measurements on the S24 (lane W, 2026-12-13): EXPORT and MEM numbers
Method and the benchmark ratio are in `docs/m5/exit-measurements.md` (PR #488). Write the numbers back there as "calibrated proxy".
1. Settings > About phone: note the chip (Snapdragon 8 Gen 3 or Exynos 2400).
2. Open the app, menu > Diagnostics (/diagnostics). Tap "Run the test" and wait (a few minutes; keep the screen on). Under "Export speed" read `x_realtime`
   and `ms_per_frame` (tap Copy and paste the report). Pass hint: `x_realtime` >= 3.5 (R = 3.46 CPU ratio), stress >= 11 (GPU ratio 10.9).
3. Timed 5 min export: import a 5 min 1080p30 video (or 5 clips of 1 min; the lead can supply a clip: `ffmpeg -f lavfi -i testsrc2=size=1920x1080:rate=30:duration=300 -f lavfi -i sine=duration=300 -c:v libx264 -pix_fmt yuv420p -c:a aac clip-5min.mp4`),
   make one cut and add one effect, Export > 1080p > 30 fps. Start a stopwatch at the Export tap, stop when "Done" shows. Write the seconds (T_S24).
   Keep the app in front; if it was interrupted or restarted say so (that is the MEM check: was it killed?).
4. Low-end estimate: T_S24 x 3.5 must be <= 300 s (T_S24 <= 85 s). Also write T_S24 x 10.9 (needs <= 27 s). Label both "calibrated proxy".
5. Memory (FU-6): right after step 3, /diagnostics shows memory use; paste the report with it.
