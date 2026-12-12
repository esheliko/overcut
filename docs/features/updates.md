# Updates: "a new version is ready" (M5 MB-05 / XT-07)

**Behaviour.** A new web build installs in the background and waits. One calm line appears at the bottom ("A new version of OverCut is ready." + **Reload**); it never reloads by itself, never covers the timeline's notices (it sits on the bottom edge, safe-area aware) and has a 44 px button. Tapping Reload: (1) refuses while an export runs ("An export is running. Reload when it finishes."), (2) saves the open project (`overcut:flush-save`, answered by the editor's save-now), (3) tells the waiting worker to take over, (4) reloads once it controls the page. If the worker does not start within 8 s the line says so and the page stays as it is.

**Code.** `apps/web/public/sw.js`: no `skipWaiting` on install (the first install has nothing to wait for and activates at once); a `SKIP_WAITING` message activates the waiting worker. `apps/web/src/update/state.ts` watches the registration (a worker that installs while another controls the page is an update; also `reg.update()` when the tab returns after more than an hour), `apply.ts` is the pure save/refuse/activate/reload sequence, `UpdateNotice.tsx` is the line (mounted in `main.tsx`). Export detection reads the export chip or the running export dialog from the DOM, so `export/**` is untouched.

**Network.** The only request is the browser's own check of `/sw.js` on our origin. Nothing leaves the origin, nothing is sent about the person. Listed in `privacy-network.md`.

**Other platforms.**
- Phone apps: no updater in the app. The Android APK page and the stores (or, for iPhone, the PWA, which updates like the web) carry updates.
- Desktop: `tauri-plugin-updater` is **not wired yet**. It needs lane D's Tauri shell changes (merge first) and a signing key the owner generates. Plan, all OFF until the key exists: (1) `npx tauri signer generate -w ~/.tauri/overcut.key`; (2) repo secrets `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD`); the public key goes in `tauri.conf.json` `plugins.updater.pubkey`; (3) `plugins.updater.endpoints` points at the GitHub release `latest.json`; (4) the check runs only from a button "Check for updates" (opt-in, never at start), is listed in `config/network-allowlist.json` under `desktopOnlyHosts` (`github.com`) with its reason, and appears in the network log. No secret is committed.

**Test plan.** `tests/unit/update.test.ts` (sequence, refusal during export, flush timeout); `tests/smoke/no-network-before-ask.spec.ts` (line visible at 360 and 1280, no side scroll, refuses during an export).
