# Android launcher icon sources

The Android app's launcher icon (adaptive: background, foreground, monochrome for themed icons) is made from these files, the same ring as the web app's `apps/web/public/icon.svg`. The ring is sized to sit inside the adaptive icon's safe zone at the same proportion as the PWA icon.

Regenerate after changing them, then copy only the `android/` output into the committed project:

    npx tauri icon apps/desktop/src-tauri/icons/android/manifest.json -o /tmp/icons
    cp -r /tmp/icons/android/* apps/desktop/src-tauri/gen/android/app/src/main/res/
