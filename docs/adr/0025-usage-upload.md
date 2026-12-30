# 0025 Usage log upload: once a day, opt-in, to a private repository
**Status**: **accepted** 2026-12-30 (owner: "Yes, separate log repo", after the usage log, XT-06c, shipped on the device only in PR 558)

**Context.** The usage log (`docs/features/usage-log.md`) is kept on each device so that later we can work out what to improve. Family members use the app on their own phones, so a log that never leaves the device cannot be studied without someone saving and sending a file by hand. The product rules forbid telemetry on by default; the Overcut repository is public (free CI minutes), so its issues are public; the Vercel team is on the free plan.

**Decision.**
- **Opt-in, in plain words.** The switch reads "Keep a usage log and send it to the developer once a day"; turning it on agrees to the upload. A log turned on under PR 558's device-only wording (`overcut.usage.on` = "1") does not upload until the person taps **Send it too**.
- **What is sent**: the finished visits not sent yet (never the visit in progress), exactly as the Save log file holds them: named actions only, no media, names, typed text or error messages, plus a random per-device id.
- **When**: at most once a day per device (UTC day), 30 s after the engine is up; a failed try waits for the next day; visits stay on the device either way and are never sent twice.
- **Where**: `POST /api/report` with `{"v":1,"kind":"usage",...}`, handled by the existing function (`apps/web/server/report.mjs`, no second function, so the deploy script is unchanged). It checks the origin, size (512 KB), shape (only known line kinds and plain-word names are stored; anything else becomes "?"), rate-limits (6 per address per hour), and writes one new JSON file per upload, `logs/<day>/<device>-<time>.json`, to the **private** repository `esheliko/overcut-usage` with `OVERCUT_USAGE_TOKEN` (fine-grained, Contents: read and write on that repository only). Without the token it answers 503 and stores nothing.
- **Phone and desktop apps** post to the live site (`https://overcut-brown.vercel.app/api/report`); the function answers CORS for the app origins it already accepts. Listed in `config/network-allowlist.json` (`appShellOptInHosts`).

**Consequences.** (+) Logs from every device land where a session can read them (`gh api repos/esheliko/overcut-usage/contents/logs`). (+) About one function call per device per day, a few ms of CPU; GitHub API use is negligible. (-) The token can write files in the log repository (nothing else). (-) The device id is stable while the log is on; it names no one, and turning the log off deletes it.

**Options considered.** Making the Overcut repository private (rejected: its CI would use up the free private-repo minutes); public issues (rejected: logs would be public); Vercel Blob or a database (an extra service and quota for a few files a day); device-only with manual Save (kept as the fallback).
