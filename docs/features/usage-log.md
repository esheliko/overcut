# Feature: the usage log (XT-06c)

Owner request (2026-12-30): a log of how OverCut is used, so that later we can work out what to improve. Modelled on the Tunes app's usage log.
Code: `apps/web/src/usage/` (`usageLog.ts` pure log and sanitizers, `capture.ts` hooks into the running app, `UsageLog.tsx` the Privacy section).
Hooks: `main.tsx` (`startUsageCapture`), `App.tsx` (engine ready, home/editor view), `store/projectStore.ts` (edit, undo, redo),
`errorScreen/crash.ts` (`noteProblem`) and `ErrorScreen.tsx` (crash). Tests: `tests/unit/usage-log.test.ts`, smoke step in `tests/smoke/usage-log.spec.ts`.

## Behaviour
- **Always on** (owner, 2026-12-31: first "Make the usage log on by default", then "Remove usage log note and just keep it on always").
  There is no switch and no note; App menu > Privacy > Usage log says plainly what it notes and never notes, that it is always on and sent
  to the developer each time you leave, and how to stop sending. It runs wherever local storage works (private modes that block it: no
  log). The old switch's value (`overcut.usage.on`) is removed when found. **Delete the log** empties it and it goes on.
- **Sent by default** (ADR 0025, `upload.ts`; owner 2026-12-31: "Publish, send on exit", then "No need for a button for sending. Just make
  it record log and send it by default"). No question is asked. Privacy > Usage log says it is sent each time you leave, when it was last
  sent, and offers **Stop sending** (`overcut.usage.upload` = "0", kept across visits; **Send it again** removes it). Each time the person
  leaves (page hidden or closed; at most once in 3 minutes, `EXIT_GAP_MS`) the lines since the last confirmed send go to `/api/report` in one keepalive request (60 KB at most,
  `text/plain`, so the phone and desktop apps, which use the live site's URL, need no preflight). Nothing new, or only "left the app" /
  "came back" lines, nothing sent (they go with the next real send). An automated browser (`navigator.webdriver`: smoke tests, journey
  checks on the live site) never sends. Uploads appear in Privacy's network log like any request. What a closing page could not confirm goes again 30 s after the next open. `overcut.usage.sent` keeps, per kept
  visit, how many lines are sent. The function writes one file per request to the private repo `esheliko/overcut-usage` under
  `logs/<day>/<device>-<time>.json`; each visit in it is a piece with `from` (its first line's offset), and a piece can arrive twice, so join
  pieces by visit id and offset. Needs `OVERCUT_USAGE_TOKEN` on Vercel (fine-grained, Contents read and write on that repo only); without it
  the server answers 503, stores nothing, and the lines go next time. Read the logs: `gh api repos/esheliko/overcut-usage/contents/logs/<day>`
  (the session needs that repo added).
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
  - `ready`: the engine came up (backend, ms since page start); `ready preview-<webgpu|webgl2>`: the preview could draw (ms since page start, once per
    page; until then an imported clip has no picture: PR 570).
  - Waits, slow answers, scrolling and zooming (owner, 2027-01-01: "Yes, add to Overcut log"; numbers and fixed words only):
    `wait` (a fixed word from `WAIT_NAMES`, ms): `import` (a pick until every file is read and placed), `sample` (Try the sample), `open` (a project
    tapped until it is loaded, also the first one at start), `export` / `export-failed` / `export-cancelled` (the job from queued to its end).
    `slow`: a tap or key whose answer took 500 ms or more to reach the screen (Event Timing, Chrome and Android only), named like a tap, or `key`, with ms.
    `scroll`: one gesture series in one area (ended by 1.5 s of quiet, `MOVE_QUIET_MS`) that went at least 1.5 screens or turned back at least twice:
    the area (`timeline`, or a list's or sheet's test id) and how far in % of its visible size; followed by `turns` (how often it changed direction, a
    change counts after 24 px the other way) when it turned. The timeline counts only moves the person made (pan, fling, wheel, the overview bar), never
    playback or seeks. `zoom`: the timeline zoom in one series, the new zoom as % of the old (50 = twice as much shows). `hidden` / `shown`: the app went to the background and came back.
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

## Saved file
`{ overcut_usage_log: 1, device: "<random>", saved: "<ISO time>", visits: Visit[] }`, `Visit` as in `usageLog.ts`. The device id tells family
devices apart without naming anyone; it is made with the first visit and kept.

## Cost
A click or key adds one array to memory; storage writes are debounced to one per 5 s. The freeze timer is one 500 ms interval while on and
visible. The timeline's per-frame path makes one call with four numbers (a map lookup and a few comparisons; nothing allocated unless the view
moved); list scrolls are one passive listener; slow answers one Event Timing observer.

## Test plan
- Unit: off records nothing; lines and timing; off deletes all; caps by count and size; `safeName` / `safeKey` / `safeError` / `editName`;
  device classes; summary; the test id template scan.
- Smoke: the log is on from the start with no switch; do a few things, see the lines in plain words, check that a typed word is not in the
  saved JSON; Delete empties it and the next visit is logged again; the upload question shows and nothing is requested without a yes.
- Upload (`tests/unit/usage-upload.test.ts`): sent by default, Stop is kept and Send it again resumes, leaving and coming back alone and an
  automated browser send nothing, only new lines, nothing new nothing sent, a lost
  send goes next time, the exit send stays under 60 KB, endpoint per platform, batching and cutting long visits; the server's file path, token, origin, shape checks, media lines and app-shell origins.
- Owner test 2026-12-31 (live, Android Chrome) found three gaps, now closed: the missing-file outcome, the project opening with missing
  files, and play/pause/panel close logged only as `in-panel-preview` / `in-panel-tool`. Controls that had no test id of their own were found
  by a scan of every panel at phone size and given one (player-play / -pause / -start / -end, preview-stage, sheet-close, details-tab-*,
  dialog-close, bin-relink, offline-dismiss, refusal-dismiss, tl-menu-close, tl-playhead-head, project-title).
