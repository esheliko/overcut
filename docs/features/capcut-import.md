# Feature: Import a CapCut project (PM-15)

Pulled into M5 on the owner's request (2026-12-18: "can we make it possible to import a capcut project into our app?"). The general
interchange row (EDL, FCPXML, OpenTimelineIO: PM-14) stays in M7; this is the CapCut desktop draft only. ADR 0024 holds the engine side.

## What can be read (researched 2026-12-18)
- **CapCut desktop** (Windows and Mac, CapCut International 6.x to 9.x) keeps each project as a folder of plain JSON:
  - Windows: `%LOCALAPPDATA%\CapCut\User Data\Projects\com.lveditor.draft\<project>\draft_content.json`
  - Mac: `~/Movies/CapCut/User Data/Projects/com.lveditor.draft/<project>/draft_info.json`
  - `draft_meta_info.json` has the project's name (`draft_name`). `template-2.tmp` is a mirror of the draft.
  - 8.7 and later can hold several timelines: `Timelines/project.json` names the main one (`main_timeline_id`) and
    `Timelines/<id>/draft_info.json` (or `draft_content.json`) is the one CapCut opens; the root file may be stale.
- **Cannot be read**: projects made on a phone (owner asked 2026-12-18 for a direct phone transfer; checked: CapCut's phone apps have no
  "export project file" or share-a-draft-file option; on iPhone the drafts are inside CapCut's sandbox; on Android they are under
  `Android/data/com.lemon.lvoverseas`, which Android 11+ closes to every other app, our Android app included, and Android 13+ also to file
  managers; only a USB cable to a computer may still show it, unverified, and the phone draft format is unverified). The working way is
  CapCut's own: on the phone ⋯ > Upload to space, then CapCut desktop (same account) > Space > ⋯ > Download, then import that folder. CapCut's
  free cloud allowance varies by account (new CapCut Web spaces start at 0 GB), so a big project may need the media trimmed first. JianYing (Chinese CapCut) 6 and later and CapCut template projects (the draft is encrypted: the
  file does not start with `{`; we say so plainly), CapCut 10 (not verified: if it still writes plain JSON it works).
- CapCut's own library media (stock clips, music, stickers) lives in CapCut's cache folders; we read the paths but cannot fetch it.

## Behaviour
- **Where**: Projects > **Import file…** now opens a small menu: **OverCut project file…** (the old action) and **CapCut project…**. The
  CapCut dialog says where CapCut keeps projects (both paths, copyable), that phone projects need CapCut's cloud first, and offers
  **Choose the project folder** (desktop browsers with folder picking; not on touch-only devices) and **Choose a file** (`draft_content.json`,
  `draft_info.json`, `template-2.tmp` or a `.zip` of the folder).
- From a folder only the draft files are read (the names above); the media in it are not read. Nothing is uploaded.
- The draft becomes a **new project** named after CapCut's project (`draft_name`, else the draft's `name`, else "CapCut project"; a taken
  name gets " (2)"), saved to the library and opened in the editor. The original is untouched.
- A **report** opens over the editor: what came over ("3 clips, 2 titles, 1 sound, and 1 transition"), what is a close match (CapCut
  effects, filters and transitions mapped to the nearest OverCut one; fonts; speed curves made steady), what was left out (masks, stickers,
  clip animations, unknown effects), and how many media files need to be found. **Choose files…** opens the usual relink picker (matching
  by file name, the existing "Choose files" flow); **Later** closes it and the usual "N files are not on this device" note stays.
- Errors are plain: encrypted ("This CapCut project is locked..."), not a CapCut project, an empty project, or a damaged file. The dialog stays
  open to try again.
- In the desktop app (Tauri) media paths that exist on this computer play at once; on the web every media item starts offline (a web page
  cannot open a path) and is relinked by choosing the files.

## Mapping (crates/interchange/src/capcut/convert.rs)
| CapCut | OverCut |
|---|---|
| canvas_config width/height, fps (29.97 = 30000/1001 etc.) | sequence resolution and frame rate (fixed), 48 kHz |
| video/photo segment: target_timerange, source_timerange (µs) | clip start, source_in, duration in ticks, snapped to the frame grid |
| segment speed (constant) | clip speed (rational, 3 decimals); a speed curve becomes its average speed (close) |
| reverse | reversed clip over the material's whole length (close) |
| clip.transform x/y (half canvas, y up), scale, rotation, alpha, flip | clip transform (position, scale, rotation, opacity, flip) |
| crop corners on the material | clip crop |
| common_keyframes position/scale/rotation/alpha | transform keyframes (easing other than linear becomes ease in-out: close); other keyframes left out |
| volume (0-10), audio_fades | clip volume (capped at 200 %: close), fade in/out |
| a video's own sound | a linked sound clip on a "<track> sound" track |
| audio segment (music, voice, sound effect) | sound clip; library music is reported as a CapCut library file |
| text/subtitle material (JSON-in-JSON content, styles) | title: text, colour, size, alignment, font guess, spacing, outline, shadow, box; mixed styles keep the first (close) |
| text animations in/out | title motion where one matches, else left out |
| transition (stored on the outgoing segment) | transition on the next touching clip in the same lane, by name (dissolve, dip, zoom, glitch, wipes, slide, spin...) |
| effect / filter segment | adjustment layer with the nearest built-in effect or look; unknown ones left out |
| canvas blur / colour background | Background blur / colour; a picture background is left out |
| overlapping segments on one track | extra tracks ("<name> 2") (close) |
| hidden segments, stickers, masks, clip animations | left out (counted in the report) |

All edges land on frames; speeds and volumes are clamped to OverCut's ranges; the project is validated before it is returned.

## Data model
No schema change: the importer builds an ordinary `Project` (app-model) with fresh ids from a seed the client passes (`newId()`), so two
imports of one draft never share ids. Media are `MediaRef`s with `uri: "path:<original path>"` (or `capcut:<id>` when the path is empty) and
no hash: relink matches by file name.

## Engine door
`Engine.importCapcut(bytes) -> { project, report }` (both backends: wasm `capcut_import`, Tauri `capcut_import`). The input is a zip, one draft
file, or a folder bundle `{"capcut_files": {"<relative path>": "<text>"}}` that the web client builds from the picked folder (`apps/web/src/capcut/pick.ts`).
Limits: 64 MB per draft file, 256 MB in all, 100k zip entries. Errors carry a code (`encrypted`, `not_capcut`, `corrupt`, `empty`, `limits`, `bad_project`).

## Edge cases
- Several root drafts (CapCut writes `draft_content.json` and `template-2.tmp`): the newest `update_time` wins; a nested main timeline wins over both.
- A draft whose tracks are all empty: "empty project" error, nothing is created.
- Missing or damaged fields never panic (fuzzed in `tests.rs`); unknown material types are skipped and counted.
- Text size: CapCut's size 15 at 1080x1920 is about 7 % of the short side; we scale by that (close; may need a device check).

## Test plan
- Rust: `cargo test -p app-interchange` (22 tests: full draft, timing and speed, linked sound, fades, keyframes and crop, transitions,
  titles, effects and filters, blur background, frame snapping, reverse, nested timelines in a zip, newest root file, encrypted and other
  refusals, folder bundle, NTSC, damaged drafts, overlap lanes). Real drafts from the open-source CapCut tools (6.2.8, 8.7, JianYing 9):
  `CAPCUT_DRAFTS=<dir> cargo test -p app-interchange real -- --ignored --nocapture`.
- Unit: `tests/unit/capcut-import.test.ts` (folder bundle, file list = engine list, report words, every report code and error has words).
- Smoke: `tests/smoke/capcut-import.spec.ts` (menu, dialog, bad file error, import of `crates/interchange/fixtures/capcut-mac-9.json`,
  report, offline note, library card); `project-library.spec.ts` goes through the new menu for `.overcut`.
- Device: import a real CapCut desktop project on the owner's laptop (Windows and Mac) when he is home.
