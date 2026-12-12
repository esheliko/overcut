# Android and iOS apps (M5 MB-01, MB-02, MB-03; ADR 0023)

The phone apps are the Tauri 2 shell (`apps/desktop/src-tauri`, the same crate as desktop) around the same web build. Inside them the UI
talks to the **wasm engine**, exactly as in the browser and the PWA; the shell adds no engine commands (ADR 0023 points 1 and 3).

## Behaviour
- **One page, three shells.** `packages/engine-client/src/platform.ts` says which shell the page runs in: `browser` (web app, PWA),
  `desktop` (Tauri on Windows, macOS, Linux) or `mobile` (Tauri on Android, iOS). The shell tells it before the page loads: every build
  injects `window.__OVERCUT_SHELL__ = {kind, os}` (`shell_script` in `src/lib.rs`, a plugin with no commands and no permissions).
  A Tauri webview without that value (an older desktop build) counts as `mobile` when its user agent is Android or iPhone/iPad/iPod,
  otherwise `desktop`.
- **Backend by capability.** `createEngine` and `openSpeech` use the native backend only when `hasNativeEngine()` (desktop shell);
  `openProjectStorage` uses project folders only when `hasNativeStorage()` (desktop shell). Browser and phone apps get the wasm engine,
  the export Worker writing to OPFS, and the persistence Worker (OPFS, IndexedDB fallback). `isTauri()` still means "inside any Tauri
  shell" and no longer picks a backend.
- **Desktop unchanged.** The engine commands moved from `lib.rs` to `src/commands.rs` behind `#[cfg(desktop)]`, together with the
  desktop modules (dialogs, drag-and-drop, projects folder, reveal, OpenH264, model downloads, native captions, `native-media`). Their
  dependencies are in a `cfg(not(any(target_os = "android", target_os = "ios")))` table in `Cargo.toml`, so the phone library links only
  Tauri. `desktop-check` still compile-checks desktop; `cargo check --target aarch64-linux-android --lib` passes in a plain container
  (iOS needs Apple's toolchain, so only macOS CI checks it).
- **Diagnostics.** In a phone app the wasm engine's capabilities are stamped `host: "tauri"` and `platform.os: "android" | "ios"`
  (`stampShell`), so `/diagnostics` shows "Running as: OverCut app" and the OS, plus the existing rows: WebCodecs decode and encode per codec,
  WebGPU, WebGL2, OPFS, `deviceMemory`, cross-origin isolation. The engine's issue list is kept as written (a webview that is not
  cross-origin isolated still says multi-threading is off).
- **Mobile-only config** (`tauri.android.conf.json`, `tauri.ios.conf.json`, merged over `tauri.conf.json` by the Tauri CLI):
  COOP `same-origin` + COEP `require-corp` on the app's own pages, the same headers the web app is served with (`vercel.json`), so
  threads work where the webview allows cross-origin isolation; no file associations (open-with is an OS door of MB-04); iOS 16.4 minimum
  (WebCodecs and OPFS sync handles in WKWebView). Desktop reads neither file.
- **Origin.** Android serves the app at `http://tauri.localhost`, iOS at `tauri://localhost`. `*.localhost` is a secure context in
  Chromium, so WebCodecs, OPFS and WebGPU are not blocked by the scheme. Do not switch `useHttpsScheme` after a release: it moves
  OPFS and IndexedDB to another origin and the person's projects would seem gone.
- **No service worker in the apps** (`apps/web/src/main.tsx` skips it in any Tauri shell): the files are inside the app already.

## Building (CI only)
Cloud containers have no Android SDK or Xcode, so `.github/workflows/mobile.yml` builds the apps. It is **never part of `verify` and never
runs on every PR** (free Actions minutes). Triggers: a PR labelled `mobile-build` that touches `apps/desktop/src-tauri/**` or the workflow,
a `v*` tag, and manual runs. `concurrency` cancels superseded runs. Caches: Rust (`rust-cache`, keys `mobile-android`, `mobile-ios`),
Gradle, npm, wasm-bindgen.
- `web`: `npm run build` once; the phone jobs reuse `apps/web/dist` (`beforeBuildCommand` is switched off for them).
- `android` (ubuntu): JDK 17, SDK 35, NDK 27, `tauri android build --apk --split-per-abi` (arm64 for phones, x86_64 for the emulator),
  `zipalign` + `apksigner`. Signed with the repo keystore secrets when set (updates in place), else a per-run key (job summary says so).
  Fails over 80 MB. On a `v*` tag the arm64 APK is attached to the draft release made by `release.yml`.
- `ios` (macos-latest): `tauri ios build --target aarch64-sim --no-sign` (compile check, simulator app). Fails over 80 MB.
- `gen/android` and `gen/apple` are NOT committed: CI regenerates them each run (about a minute) and uploads them as `android-project` / `ios-project`
  artifacts. Backlog (MB-01b): commit them when the OS-door work (MB-04) must edit the manifest or Info.plist, then narrow `.gitignore`
  and add an empty `.committed` file in each folder (the workflow then skips `init`).

CI minutes per run (billed minutes; macOS counts 10x on private repos, free on public): measured on PR 454 (2026-12-12).

| Job | Cold | Warm |
|---|---|---|
| web | 2.8 min | 2.9 min |
| android | 9.5 min | 4.9 min |
| ios | 7.4 min | 3.8 min |

A full run is about 12 minutes cold and 10 warm (web + android + iOS), about 17 billed minutes counting macOS at its public-repo rate.
Sizes: arm64 APK 18.0 MB, x86_64 APK 18.5 MB, iOS simulator app 15.6 MB (budget 80 MB).

## Installing on a family phone
- **Android.** Open the GitHub release (or Actions run, "Mobile apps", artifact `overcut-android`) on the phone and download
  `OverCut-<tag>-android-arm64.apk`. Tap it; when Android asks, allow "Install unknown apps" for the browser or Files app, then install.
  The next version installs over it and keeps your projects, as long as the owner set the signing secrets (DEPLOYING.md > Android signing);
  an APK from a run without them uses a throwaway key and needs the old app uninstalled first (projects are deleted with it: export first).
- **iPhone.** The iOS app is only compile-checked in CI (simulator build; a device build needs Apple signing). iPhones use the PWA:
  Safari, Share, Add to Home Screen.

## What is not built
- Store releases and iOS device builds: no stores for now (family only).
- OS doors (share sheet, save to gallery / Photos, open-with, camera-roll picker, keep-awake): MB-04.
- Updates in the phone apps: MB-05.
- The apps have never run on a device or emulator in this PR; the first CI run and the Dec 14 device run are the test.

## Test plan
- Unit: `tests/unit/platform.test.ts` (browser, desktop and mobile shells; the user-agent fallback; diagnostics stamping; the call
  sites pick by platform), `src/lib.rs` tests (`shell_script`, desktop build is `desktop`).
- Compile: `desktop-check` (desktop), `cargo check --target aarch64-linux-android --lib` (Android, any container), the `mobile` workflow.
- Device: install the APK on the S24, open `/diagnostics`, check "Running as: OverCut app", `android`, H.264 encode and OPFS; import, edit,
  export one clip (lead's device run).
