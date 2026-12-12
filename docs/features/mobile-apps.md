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
Cloud containers have no Android SDK or Xcode, so the apps are built by `.github/workflows/mobile.yml` (manual run, and pull requests that
touch `apps/desktop/**`, `packages/engine-client/**` or the workflow; never part of `verify`). The workflow is waiting for the owner's OK
(chain-of-command rule); the draft is in the lane D folder of the project files until then.
- `web`: `npm run build` once; the phone jobs reuse `apps/web/dist` (`beforeBuildCommand` is switched off for them).
- `android` (ubuntu): JDK 17, SDK platform 35, build-tools, NDK 27, Rust `aarch64-linux-android` + `x86_64-linux-android`;
  `tauri icon`, `tauri android init` when `gen/android` is absent, `tauri android build --apk --split-per-abi` for arm64 (phones) and
  x86_64 (emulator); `zipalign` + `apksigner` with a **throwaway key made per run**; fails when an APK is over 80 MB; uploads
  `overcut-android` (`overcut-arm64.apk`, `overcut-x86_64.apk`).
- `ios` (macos-latest): Rust `aarch64-apple-ios-sim`, xcodegen; `tauri ios init` when `gen/apple` is absent,
  `tauri ios build --target aarch64-sim --no-sign`; fails when the `.app` is over 80 MB; uploads `overcut-ios-simulator` (zipped `.app`).
- **`gen/android` and `gen/apple`**: to be committed (Tauri's recommendation; MB-04's share and open-with doors edit the manifest and
  Info.plist). They can only be generated in CI, so the first runs upload them as `android-project` / `ios-project` artifacts and a
  session commits them on its branch (then `.gitignore` keeps only `gen/schemas` and build outputs ignored).

## Installing on the owner's phone
- **Android (Galaxy S24).** Open the workflow run on GitHub (Actions, "Mobile apps"), download `overcut-android`, unzip, copy
  `overcut-arm64.apk` to the phone (or open the run page on the phone), tap it, allow "Install unknown apps" for the browser or Files app
  when asked, install. Each CI run signs with a new key, so Android refuses an update over an earlier build: uninstall OverCut first
  (projects in the app are deleted with it; export them before). A stable signing key is the store decision's business.
- **iPhone.** The CI build is for the simulator only: an app that installs on a real iPhone needs an Apple developer account and signing
  (the store decision). The iPhone route today is the PWA (Safari, Share, Add to Home Screen).

## What is not built
- Store releases, a stable Android signing key, iOS device builds: wait for the owner's store decision.
- OS doors (share sheet, save to gallery / Photos, open-with, camera-roll picker, keep-awake): MB-04.
- Updates in the phone apps: MB-05.
- The apps have never run on a device or emulator in this PR; the first CI run and the Dec 14 device run are the test.

## Test plan
- Unit: `tests/unit/platform.test.ts` (browser, desktop and mobile shells; the user-agent fallback; diagnostics stamping; the call
  sites pick by platform), `src/lib.rs` tests (`shell_script`, desktop build is `desktop`).
- Compile: `desktop-check` (desktop), `cargo check --target aarch64-linux-android --lib` (Android, any container), the `mobile` workflow.
- Device: install the APK on the S24, open `/diagnostics`, check "Running as: OverCut app", `android`, H.264 encode and OPFS; import, edit,
  export one clip (lead's device run).
