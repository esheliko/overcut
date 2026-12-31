# Feature: the usage log (XT-06c)

Owner request (2026-12-30): a log of how OverCut is used, so that later we can work out what to improve. Modelled on the Tunes app's usage log.
Code: `apps/web/src/usage/` (`usageLog.ts` pure log and sanitizers, `capture.ts` hooks into the running app, `UsageLog.tsx` the Privacy section).
Hooks: `main.tsx` (`startUsageCapture`), `App.tsx` (engine ready, home/editor view), `store/projectStore.ts` (edit, undo, redo),
`errorScreen/crash.ts` (`noteProblem`) and `ErrorScreen.tsx` (crash). Tests: `tests/unit/usage-log.test.ts`, smoke step in `tests/smoke/usage-log.spec.ts`.

## Behaviour
- **On by default, per device** (owner, 2026-12-31: "Make the usage log on by default"; before that it was off until turned on). It stays on
  the device: nothing is sent, so the product rule against telemetry on by default holds (docs/PRODUCT.md). A one-time note at the bottom says
  it is on, what it never notes, that nothing is sent, and offers "See or turn off" (opens Privacy) and OK; `overcut.usage.told` remembers it
  (automated test browsers, `navigator.webdriver`, skip the note unless the URL has `usagenotice`). App menu > Privacy > Usage log > "Keep a usage log on this
  device" turns it off. `overcut.usage.on`: absent = on by default, "1" = turned on, "0" = turned off (only "0" stops it, and it holds across
  visits). Turning it off deletes everything kept, including the device id, so when there is anything to lose it first asks in place ("Turn
  off and delete", "Save log", "Keep it on"). Someone who turned the log on and then off before this change left no trace of it, so they
  start on again (only test devices did that; the note tells them).
- **Uploading stays a separate yes** (#560): on by default never means sent. An upload must ask for its own clear agreement, also from a
  device where the log came on by default.
- **A visit** is one page load (a reload starts a new one). It holds: a random id, start/end time, app version, shell (browser / desktop /
  mobile), form (phone / tablet / computer, from the screen's short side), OS and browser family, UI language, and the lines.
- **Lines** are `[ms since the visit began, kind, name, number?]`:
  - `screen`: the home or editor view, and every `<dialog>` with a test id that opens (Export, Privacy, About ...).
  - `tap`: a click, named by the control's own `data-testid`; a control without one (or a tap beside every control) is `in-<area's test id>`.
    Ids, numbers and things the person named are cut out (`safeName`). The same tap or key again within 2 s is one line with a count.
  - `key`: shortcut keys only. Characters typed in a text field, and keys of another alphabet, are never logged.
  - `edit`: each new undo step, as the engine operation names (`split`, `trim_out+move_clip`). A drag that merges into the step before is not a
    new line. The undo label is NOT logged (it can hold a file name).
  - `undo`, `redo`.
  - `error`: where and the error's kind (`import TypeError`, `open ProjectFileError corrupt`), never the message. Sources: unhandled promise
    rejections and failed imports (`noteProblem`), the crash screen (`crash-<source>`, written to storage at once), and the red note under the
    preview (`preview-no-gpu`, `preview-error`), plus a renderer that was lost and restarted (`preview-gpu-lost`, `preview-webgl-lost`).
  - `media`: a fixed word from `MEDIA_NAMES`, with a count where it has one, never a file name. `missing` / `needs-permission`: a project
    opened with files not on this device, or waiting for Allow access (once per opened project, 1.5 s after the media list settles).
    `relink-found` / `relink-wrong-file` / `relink-wrong-added` / `relink-cancelled` / `relink-failed`: choosing one missing file again.
    `locate-found` (count) / `locate-none` / `locate-cancelled` / `locate-failed`: "Locate files". `allow-found` (count) / `allow-failed`.
  - `freeze`: the page did not respond for at least 1.5 s while visible (a 500 ms timer that notices late ticks; works in every browser,
    unlike long-task timing).
  - `ready`: the engine came up (backend, ms since page start). `hidden` / `shown`: the app went to the background and came back.
- **Never logged**: typed text, file names, project names, track names, saved look/preset names, media, error messages, the user agent string.
  `NAME_TAIL` in `usageLog.ts` cuts the named part of known test ids (mixer and track controls, saved looks, effect presets); the unit test scans
  every `data-testid` template in `apps/web/src` and fails when a name-like variable would reach the log.
- **Storage**: local storage (`overcut.usage.on`, `overcut.usage.visits`, `overcut.usage.device`). Written at most every 5 s while
  something happens, and when the app goes to the background. Caps: 60 visits, 2,000 lines per visit (more are counted as `dropped`), 400 K
  characters in all; the oldest visits go first. If storage is full the newest visit alone is kept.
- **The screen** (Privacy > Usage log): a summary line (visits, minutes, edits, undos, errors, freezes), **Show the log** (each visit one row,
  newest first, opens to its lines in plain words: "18:42:03 Tapped export go", "Edit: split", "The app froze for 2.1 s"), **Save log**
  (`overcut-usage-<date>.json`), **Copy log** (same JSON) and **Delete the log**. Also on `/diagnostics` (it shows the Privacy log).
- **Where it runs**: the web app and the Android/desktop app shells alike (same code, local storage in the webview).
- **Nothing is sent.** Uploading (for example once a day to a private store) is a separate decision for the owner; it would need its own
  endpoint, a deploy-script change (process session) and a token, and must stay within the free Vercel and GitHub limits.

## Saved file
`{ overcut_usage_log: 1, device: "<random>", saved: "<ISO time>", visits: Visit[] }`, `Visit` as in `usageLog.ts`. The device id tells family
devices apart without naming anyone; a new one is made each time the log is turned on.

## Cost
A click or key adds one array to memory; storage writes are debounced to one per 5 s. The freeze timer is one 500 ms interval while on and
visible. Nothing runs on the timeline's per-frame path.

## Test plan
- Unit: off records nothing; lines and timing; off deletes all; caps by count and size; `safeName` / `safeKey` / `safeError` / `editName`;
  device classes; summary; the test id template scan.
- Smoke: turn the log on in Privacy, do a few things, see the lines in plain words, check that a typed project name is not in the saved JSON;
  turning it off asks first, and "Keep it on" keeps the log.
- Owner test 2026-12-31 (live, Android Chrome) found three gaps, now closed: the missing-file outcome, the project opening with missing
  files, and play/pause/panel close logged only as `in-panel-preview` / `in-panel-tool`. Controls that had no test id of their own were found
  by a scan of every panel at phone size and given one (player-play / -pause / -start / -end, preview-stage, sheet-close, details-tab-*,
  dialog-close, bin-relink, offline-dismiss, refusal-dismiss, tl-menu-close, tl-playhead-head, project-title).
