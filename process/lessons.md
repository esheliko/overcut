# Process lessons log (history)

Why a process mechanism looks the way it does, written when something went wrong or a rule was decided. Newest at the bottom. Keep it short: date, what happened, what the rule is now.
2026-11-23: two usage limits hit in 11 hours (13 workers in 35 min, 6 died at the wall). Rule now: max 3 workers counting resumed, handoff at ~200k, never wake an idle (over 1 h) big session. Auto-merge is impossible on this repo (no branch protection, free plan).
2026-11-30: M2 post-mortem (docs/m2/retro.md): three exit claims, late journey audits, parallel merges broke m2, shared files between lanes, scope growth, late device runs. Rule now: milestone leads follow /lead (kickoff ask, one ledger, waves of 3 with exclusive files, one-at-a-time merges, one exit claim); workers get process/worker-brief.md.
