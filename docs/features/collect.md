# Feature: collect media (M2-052, PM-09, M2.1 T3-03)

Code: `apps/web/src/media/collect-plan.ts` (pure rules), `collect.ts` (runner), `CollectDialog.tsx` (UI), App menu row `menu-collect`; desktop: `app_store::desktop::{collect_name, collect_copy}` (tested), commands `desktop_pick_folder` / `desktop_collect_copy` (`apps/desktop/src-tauri/src/desktop.rs`), `DesktopApi.pickFolder` / `collectCopy`.

## Behaviour
- App menu > **Collect media…** (not shown on touch phones, which have no folder a page may write into; this also keeps the phone menu within its height budget) opens a dialog with two choices. **Keep files where they are** (link in place) is the default and changes nothing. **Copy every file into one folder** copies every file the timeline uses into a folder the person picks, then points the project at the copies.
- Before copying the dialog says how many files and how many bytes will be copied ("3 files, 12 MB, will be copied."), how many media in the bin are on no clip (they stay where they are), and that the folder needs that much free space.
- **Free space:** neither platform reports the free space of a folder the person picks: `navigator.storage.estimate()` describes the browser's own storage, not a user folder, and the desktop shell has no free-space call in `std`. So the check is the size shown before copying, and a disk that fills up stops the copy with "Could not copy x.mp4: the disk is full. The project was not changed." (`QuotaExceededError` / OS error), never a half-changed project.
- **Choose folder and copy** opens the folder picker (Chromium: `showDirectoryPicker({ mode: "readwrite" })`; desktop: the native folder dialog), then copies with a progress bar (percent, bytes, current file name) and **Cancel copy**.
- **Only when every file is copied** the project changes: one `set_media` per media, applied as ONE op array = **one undo step** ("Undo collect media" puts every old locator back; the old handles and kept copies are still stored under the old locators). No schema change: the locators are new values of `MediaRef.uri`.
- **Cancel** (button, Esc, closing the dialog): the project is unchanged and, on the web, every file this run wrote is removed. Desktop: the copy is per file; files already finished stay in the folder (the project is still unchanged).
- **Failure** names the file and the reason ("Could not copy gone.mp4: the file could not be read. The project was not changed. If the file moved, choose it again in Media, then collect again."). Back returns to the choice.
- **Offline media** (the file cannot be read now: no permission, moved, not kept): the dialog lists them by name, says to choose them again in Media (the existing relink flow) and disables copying until then, so a collect never leaves part of the project behind.
- **Browsers without File System Access** (Safari, Firefox, every phone browser): collecting is **not offered**; the copy choice is disabled and the dialog says "This browser cannot write into a folder you choose… Use Chrome or Edge on a computer, or the desktop app." Decision: a streamed "Export project with media" zip was not built, because opening such a zip needs an unpack-on-open flow that does not exist; those browsers already keep on-device copies of imported media (ADR 0021).

## Data model
- Web: a collected copy's locator is `fs:collect:<stamp>:<media id>` (a new key per collect, so Undo restores the previous key with its handle). Its `FileSystemFileHandle` is stored in IndexedDB `overcut-media/handles` like any `fs:` handle; `handleState` / `loadHandle` read it (after a reload Chromium may ask for permission again: the existing "Allow access" flow).
- Desktop: `path:<absolute path of the copy>`.
- `MediaRef.hash` (fingerprint) is kept: same content.

## Copy plan (`planCollect`)
- Used only: media on at least one clip in any sequence, plus a sequence's image background picture (T3-02) (`usedMediaIds`).
- Dedupe by content: media with the same fingerprint (else the same locator) share one copy; every one of them points at it.
- Names: `safeName` (no separators or reserved characters, no leading dots, never empty), then `uniqueName` against the names already in the folder and earlier in the plan, case-insensitive: `clip.mp4`, `clip (2).mp4`, …
- Desktop: the shell re-checks the folder itself (`collect_name`), writes `.<name>.part` with `create_new`, flushes, renames; never overwrites, leaves nothing on failure.

## Edge cases
- Nothing on the timeline: "No files on the timeline to copy.", copy disabled.
- A file changed or vanished between counting and copying: the copy fails naming it; nothing changes.
- A name collision appearing mid-copy (desktop): the copy of that file fails ("a file with that name appeared") instead of overwriting.
- Collecting twice: the second run copies again into the chosen folder (with suffixes when it is the same folder).

## Test plan
- Unit: `tests/unit/collect-plan.test.ts` (used only, dedupe by content, collisions with folder and plan, safe names, offline listing, space verdict, one-step relink ops). Rust: `crates/store` `collect_names_are_safe_and_never_collide`, `collect_copy_adds_a_suffix_and_leaves_no_part_file`.
- Smoke (`tests/smoke/collect.spec.ts`, desktop and phone widths, the phone width without touch since touch phones do not get the entry; the folder picker is stubbed with a real OPFS directory handle): import 3 files, collect, the folder holds the 3 files, every locator is a collected one; remove the import-time kept copies, reload, all 3 cards ready with no relink or permission note. Cancel mid-way (writes slowed): project locators unchanged, folder empty. Targets >= 44 px, no horizontal overflow. B-01: a picture used only as the image background (T3-02, on no clip) is counted ("4 files"), copied into the folder, and its locator points at the copy.
- Not run in the container: the desktop commands (the Tauri shell needs webview libraries; it is compile-checked in CI only) and a real `showDirectoryPicker` permission prompt.
