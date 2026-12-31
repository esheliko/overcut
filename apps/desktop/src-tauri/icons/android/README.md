# Android launcher icon sources

The Android app's launcher icon (adaptive: background, foreground, monochrome for themed icons) is made from these files, the same "sliced play" mark as the web app's `apps/web/public/icon.svg`. The mark is scaled to 0.675 so it sits inside the adaptive icon's safe zone, the same proportion the earlier ring used.

Regenerate after changing them, then copy only the `android/` output into the committed project:

    npx tauri icon apps/desktop/src-tauri/icons/android/manifest.json -o /tmp/icons
    cp -r /tmp/icons/android/* apps/desktop/src-tauri/gen/android/app/src/main/res/

`tauri icon` draws the legacy `ic_launcher.png` / `ic_launcher_round.png` (Android 7, which ignores adaptive icons) about 2x too large, which cut the mark off. After copying, rebuild those two from the adaptive layers: background + foreground, crop the middle 72/108, mask to a rounded square (radius 18%) or a circle with a 4% margin, and save at each density's size (48, 72, 96, 144, 192 px).
