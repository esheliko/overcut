# Feature: the error screen and "Copy diagnostics report" (XT-06)

Code: `apps/web/src/errorScreen/` (`crash.ts` pure state and report, `ErrorScreen.tsx` screen and boundary), wired in `main.tsx`, `persistence.tsx` (save state), `App.tsx` (engine failure). Tests: `tests/unit/crash-report.test.ts`, `tests/unit/crash-redact.test.ts`, `tests/smoke/open-with.spec.ts` and `tests/smoke/crash-report.spec.ts` (forced error). Local-only crash reports (T3-04, M2-053): the *remote* part (an endpoint, ADR 0019) is deferred to M3+ by the owner; nothing here makes a request.

## Behaviour
- A top-level React boundary shows one calm screen instead of a blank page for: a render error, an uncaught exception (`window` `error`), and `reportFatal(source, error)` (used when the engine cannot start; the hook for any Worker whose loss makes the editor unusable). An unhandled promise rejection is **not** fatal (a failed import is not a crash); it is kept in a short list that goes into the report.
- The screen has the headline, **Reload**, one sentence about the person's work, then **Copy crash report**, **Save crash report** (a `.json` file: the browser's save picker, else a download; `overcut-crash-<time>.json`) and an **Include file names** tick (off). No stack trace on screen; the stack is in the report.
- **"Your work is saved" is said only when autosave confirms it.** `persistence.tsx` tells `errorScreen/crash.ts` the journal state (`saved` = every edit acknowledged as durable, `saving` = edits in flight, `error` = storage not working). Mapping: saved -> "Your work is saved on this device"; saving -> the last few edits may be lost; error -> changes since the last file save may be lost; no session ever opened -> no edits were made.
- **The report** (`buildCrashReport`, one JSON line, `overcut_crash_report: 1`): time, source, error (name, message, stack up to 4000 chars), optional `detail` (the surface's own explanation, e.g. export), save state, `file_names: removed|included`, up to 10 earlier non-fatal problems, the **last 30 user actions** (`click <data-testid>`, `key Ctrl+Z`; never text typed in a field), the **last 30 console warnings/errors** (app and engine), and the `/diagnostics` device report (app version and backend, browser user agent). Capture starts when the top-level boundary mounts (`startCrashCapture`).
- **Redaction** (`redact`), on unless the person ticks "Include file names": names with a media/project extension (with any folder path), quoted names, and local folder paths (drive letters, `/home`, `/Users`, `~`) become `<file>` / `<path>`. Our own script URLs in a stack (and `blob:` URLs) are kept: they are the app's files. No project data or media content is ever included.
- **Size cap** 32 KB: over it, the oldest log lines, then actions, then problems go first, then the stack and message are shortened.
- **Keep crash reports on this device** (App menu > Privacy, off by default, `keepReport` in `errorScreen/crash.ts`): when on, each crash's report (names removed) is stored in local storage, newest 5; the Privacy page lists them with Copy/Save and "Delete kept crash reports"; turning it off deletes them. The Privacy page also offers Copy/Save of a report of this session (no crash).
- **Export failure** (R-08): the failure details have **Copy crash report** (same format, `source: "export"`, the details in `detail`, names removed).
- Copying uses the clipboard; when blocked the text is shown selected for manual copy. **Nothing is sent anywhere**; no network call, no new allow-list host.

## Test hook
`/?e2e&force-error=<ms>` makes the app throw while rendering after <ms> (smoke tests and screenshots). Needs `?e2e`; without it the parameter does nothing.

## Known gaps
- The device report on this screen has no GPU/codec capabilities (asking the engine that just failed is unreliable); `/diagnostics` has them.
- A Worker dying silently (preview, export) is not yet routed to `reportFatal`: the preview and export surfaces show their own errors; the persistence worker already turns into the "saving is not working" note.
