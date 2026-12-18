# 0023 Mobile shell: the web engine inside the system webview
**Status**: proposed (M5 lead, 2026-12-12; lanes D and E confirm it on the first device and simulator builds; the owner may overrule).

**Distribution (owner, 2026-12-12).** No app stores for now: the app is for the owner and his family until it is complete. Android: a signed APK from CI that updates in place. iPhone: the PWA; the iOS shell is compile-checked in CI only. Mobile CI runs on a label, tags and manual dispatch, never on every PR (CI minutes).

**Context.** ADR 0002 makes the phone apps Tauri 2 shells around the one React UI. On desktop the shell answers the `Engine` interface natively (Rust commands, libav behind `native-media`, issue #52). On phones that path would need platform decoders and encoders (MediaCodec, VideoToolbox) or a libav build per ABI: large, slow to build, a licence question (ADR 0004) and a threat to the 80 MB install budget (ROADMAP M5 exit). The web build already runs on phones as the PWA, with the wasm engine in a Worker, WebCodecs for decode and encode, and WebGPU or WebGL2 for render. Android's WebView is Chromium; iOS's WKWebView is WebKit, the same engine as Safari on iPhone, where the PWA already runs.

**Decision.**
1. In the Android and iOS apps the UI talks to the **wasm backend** (`packages/engine-client/src/wasm.ts`), exactly as in the browser. The Tauri mobile shell adds no engine commands.
2. Native code in the phone apps is limited to **OS doors** that a webview cannot open well: share sheet, save to gallery / Photos, open-with and `.overcut` file associations, the system picker for the camera roll, keep-awake during export, and updates. Each goes through `DesktopApi`-style feature detection in `engine-client` (one door, CLAUDE.md boundaries), with the web behaviour as the fallback.
3. The backend is chosen by capability, not by "is this Tauri": desktop Tauri keeps the native backend; mobile Tauri reports `native: false` and gets wasm.
4. Every build reports what its webview supports (WebCodecs encode and decode per codec, WebGPU, OPFS, `deviceMemory`) through the existing `/diagnostics` probe, so a gap shows up as data, not as a crash.

**Consequences.** One engine path on phones, so the M1-M4 smoke flows mean the same thing in the PWA and the apps. The install stays small (no libav). Phone performance equals the PWA's, so the EXPORT bar is met or missed by the web path, and a hardware-encoder fallback (native MediaCodec / VideoToolbox) becomes a later, measured option rather than an M5 default. iOS depends on WKWebView's WebCodecs and WebGPU support on the iOS version in use; where an encoder is missing the export dialog already explains it and offers what works.

**Options considered.** (a) Native engine on phones like desktop: best ceiling, weeks of platform media work, size and licence risk. (b) **Web engine in the webview (chosen)**: ships in M5, same behaviour as the PWA. (c) No apps, PWA only: zero work, but no store presence, weaker share and file doors, and iOS background limits.
