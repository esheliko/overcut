# Shipping OverCut

There is no server to run. Three things ship:

| What | How | When |
|---|---|---|
| **Web app / PWA** (every device with a browser) | CI job `deploy-web` uploads the finished static build to Vercel (`vercel deploy --prebuilt`) | automatically after `verify` is green on `main`, only if the commit changed app code (not docs/process); a manual CI run on `main` (Actions > CI > Run workflow) deploys `main` as it is |
| **Desktop apps** (Windows, macOS, Linux) | `.github/workflows/release.yml` builds with Tauri and attaches installers to a draft GitHub Release | when a version tag `vX.Y.Z` is pushed (owner or release session) |
| **Android APK** (family, sideloaded; no store) | `.github/workflows/mobile.yml` builds and signs it; a `v*` tag attaches `OverCut-<tag>-android-arm64.apk` to the draft release, any run keeps it as the `overcut-android` artifact | tag push, manual run, or a PR labelled `mobile-build` (never every PR: free minutes) |
| **iOS app** | same workflow compile-checks the simulator app only; iPhones use the PWA (Safari, Share, Add to Home Screen) | tag push, manual run, labelled PR |

**CI shape** (`ci.yml`): `verify` is the one required check and only aggregates parallel jobs: `checks` (lint, typecheck, TypeScript unit tests), `rust` (cargo tests + the 10k undo/redo gate), `build` (engine + web, artifacts `web-dist` and `wasm-pkg`) and `smoke (1/5)`..`(5/5)` (Playwright shards of whole spec files, balanced by measured time: `scripts/smoke-shard.mjs`; when shards drift apart, refresh `tests/smoke/durations.json` with `node scripts/smoke-shard.mjs --timings <the 5 smoke job logs of one main run>`). A docs/process-only change (`docs/`, `process/`, `.claude/`, `*.md`) runs `checks` only. A failed `verify` names the failed job; open that job for the test output.

Vercel cannot build Rust, so CI builds the engine and web app, then uploads only the result (`scripts/vercel-output.mjs` packs it in the Build Output format and keeps the cross-origin-isolation headers that threaded WebAssembly needs).

**Previews (label only)**: `.github/workflows/preview.yml` deploys a Vercel preview only for pull requests that carry the `preview` label (owner decision, issue #166); plain branch pushes get none. A Claude session applies the label when a PR is important to preview, the owner when they want one, and it goes on major integration PRs (e.g. `m2` -> `main`). Built in CI like production (`vercel deploy --prebuilt`, no `--prod`), aliased to `https://<repo>-<branch-slug>.vercel.app` (falls back to the plain preview URL if the alias fails) and commented on the PR; it re-deploys on each push while the label stays. If Vercel refuses (e.g. `api-deployments-free-per-day`) the job goes red and the PR gets a comment saying the preview was refused and why. It skips lint and tests; only `main` after a green `verify` reaches production. Preview URLs may sit behind Vercel Deployment Protection (sign in to view).

## Repo secrets (set by the project creator)
- `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`: web deploy. Without `VERCEL_TOKEN` the deploy job idles and says so.
- Later, for signed native builds: Apple (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`), Windows code signing, Android keystore. Until then builds are unsigned and the OS asks the user to confirm the first launch. Never put these anywhere but repo secrets.

## Android signing (one owner action, once)
Without a stable key every CI APK is signed with a new throwaway key and Android refuses to update over the old one (uninstall wipes the app's projects). The same key signs the app's self-updates (`docs/features/updates.md`), so without it the app cannot update itself either.
**Quick way (about 5 minutes):** open [a Codespace of the repo](https://codespaces.new/esheliko/overcut), run `bash scripts/make-family-key.sh` in its terminal (it signs you in to GitHub once, makes the key with a random password, sets the three secrets, refuses to replace a key that is set), download the backup zip it leaves (right-click, Download) and keep it private, then delete the Codespace.
**By hand:**
1. On any computer with Java: `keytool -genkeypair -keystore overcut-family.jks -alias overcut -keyalg RSA -keysize 2048 -validity 10000` (choose a password; keep the file and password safe, losing them means a forced uninstall).
2. `base64 -w0 overcut-family.jks` (macOS: `base64 -i overcut-family.jks`).
3. GitHub repo, Settings, Secrets and variables, Actions, new repository secrets: `ANDROID_KEYSTORE_B64` (the base64 text), `ANDROID_KEYSTORE_PASSWORD` (the password), `ANDROID_KEY_ALIAS` (`overcut`). Use the same password for key and store (the keytool default when you press Enter at the key prompt).
The job summary says which key signed each run. Mobile CI minutes: `docs/features/mobile-apps.md`.

## Releasing the native apps
1. `main` is green and the web app is live. 2. Bump `version` in `Cargo.toml` (workspace), `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/tauri.conf.json`. 3. `git tag vX.Y.Z && git push origin vX.Y.Z`. 4. Check the draft release created by the workflow, then publish it.
The tag's `mobile.yml` run also replaces `OverCut-android-arm64.apk` on the published release `android`, where the app's Install button finds it (only with the family key). Bump the version on every tag: Android installs an update only when its version code is higher.

## Local desktop builds need system libraries
- Linux: `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf build-essential`
- macOS: Xcode command line tools. Windows: Microsoft C++ Build Tools and WebView2 (preinstalled on Windows 11).
- Regenerate icons from a 1024 px square image: `npx tauri icon <image.png> --output apps/desktop/src-tauri/icons` (the committed icons are placeholders).

## For sessions
Nobody pushes to `main`: every change is a branch + pull request, `verify` must be green, then the PR is squash-merged (CLAUDE.md standing rule). Sessions do not deploy, tag or release unless the owner asks.

## Operating the system
- **A red `main`:** `node scripts/ci-status.mjs --sha <sha>` names failing tests and exactly one Owner session; the Owner fixes it (CLAUDE.md rule 7). Re-run CI once before blaming anyone.
- **Process changes:** requests are issues labelled `process-request`; a process session (`/process`) batches them into one PR; each change is logged in `process/CHANGELOG.md` with an expected effect and review date.
- **Sessions stopped by the usage limit:** in a process session, `list_sessions` (`mine: true`) written to a file, `node scripts/resume-limited.mjs <file>`, check each candidate's last result, message it to continue.
