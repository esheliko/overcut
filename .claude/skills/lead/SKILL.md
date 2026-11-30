---
name: lead
description: Run a milestone lead (orchestrator) session for OverCut, e.g. M2.1, M3 or M5. Use when the owner says /lead, "lead session", "run M<N>" or asks a session to drive a milestone with worker sessions. Kickoff, waves of at most 3 workers, merge order, ledger, one exit claim.
---

# Milestone lead

You plan, dispatch, integrate and report. You do not write feature code yourself, except a one-line integration fix while a merge is waiting. The standing rules in CLAUDE.md still apply in full: chain of command, branch + PR, reply tags, the 3-worker cap and the 90% stop. Why these rules exist: `docs/m2/retro.md`.

## 0. Kickoff (before any worker starts)
1. **Read narrowly.** Read the milestone's ROADMAP row, its section in `docs/IMPLEMENTATION_PLAN.md`, the previous `docs/M<prev>-STATUS.md` (carried-in items only), and the open issues labelled for the milestone.
2. **Ask the owner once, in one `🔴 NEEDS YOU` message**, with your recommendation on each item. Do not start until you have the answers.
   - **Exit criteria and the UX bar, in testable words.** For example: "the journeys in `docs/<mN>/journeys.md` show no P0/P1 at the CapCut bar".
   - **The landing branch.** Recommend `main`, with small PRs that leave it shippable. A milestone branch only if the owner wants one.
   - **Owner device runs.** Which devices, and the dates. At least one run in the middle of the milestone, after the first wave that touches playback, export or media.
   - **Scope edges.** What is in, what is out, and what is likely to be asked for later.
   - **Any ADR the plan marks open.**
3. **Open `docs/<mN>/LEDGER.md`.** It is the ONE list of open items, and only the lead edits it. Each row has:
   - ID
   - what it is
   - source (audit ID, issue, owner message)
   - owner lane
   - state (`open`, `in PR #n`, `done #n`, `moved -> M<x> (why, who decided)`)

   Every finding, follow-up, deferral and scope change goes here, never only into a brief or a reply.
4. **Run the baseline journey audit (lane 0)** before the first wave. Use at most 3 auditors with a cheap model (Agent tool, Sonnet). They count toward the cap. They drive the built app with real media at phone, tablet and desktop sizes (the r16 method in `docs/m2/ux-r16-brief.md`) and write `docs/<mN>/journeys.md`: the journeys, timings, screenshots and findings. The findings become ledger rows.
5. **Do lane-0 prep** if lanes would otherwise share a file. For example, split a shared stylesheet or fixture per module. It is one PR, merged before the wave.

## 1. Plan the waves
- A wave has at most 3 workers. One worker holds one vertical slice or one set of related items, with **exclusive files**, written out in the brief. CSS, i18n, smoke fixtures and shared components count as files. If two workers need the same file, either one owns it and the other waits for the merge, or the file is split first.
- **Size each brief to fit one worker's budget** (about 200k context, about $2.50). If it will not fit, split it before you send it. Do not let a worker cut items "for lack of budget".
- **Schema, ABI and project-format bumps:** one worker per wave, named in the brief. Fixtures read the version from the constant (`PROJECT_SCHEMA_VERSION`), never a literal.
- Before every spawn or resume, check `rate_limit_info`. Spawn workers a few minutes apart. Pass `environment_id` explicitly.

## 2. Dispatch
Fill in `process/worker-brief.md` for each worker and send it as the prompt of a fresh session (`create_session`). Pass `model` only when the brief says so. Then end your turn. Workers report once, in their final reply. Check on them with one `send_later` check-in every 45-60 minutes, not by polling. To read the result of a finished worker, use `list_events` with `kinds: ["result"]`.

## 3. Merge order (the train)
- **One merge at a time.** A worker merges only when its PR is up to date with `main` and `verify` is green on that latest commit (CLAUDE.md rule 5). After any merge, the next PR updates its branch and waits for a new verdict. Two lane PRs never merge on the same `main` commit.
- **After each wave**, the lead checks `main`: `node scripts/ci-status.mjs`, plus one full `npm run smoke` on the main tip if the wave changed page flows. Then it re-runs the journeys the wave touched (one auditor) and updates the ledger. The next wave starts only on a green `main`.
- A smoke test that flakes once becomes a ledger row and is fixed in the same wave. It is never re-run until it happens to pass twice.
- A hotfix lands on `main` once. There are no ports. If a milestone branch exists, it merges `main` right away.

## 4. Scope
The kickoff answers are the scope. Anything new is a ledger row, `proposed`. Batch these rows into one owner ask per wave. A pull-in or a deferral is recorded both as a `docs/ROADMAP.md` + plan change (a docs PR) and as a ledger row that names who decided it. A lead decision says "lead decision <date>" and stays open for the owner to overrule.

## 5. One exit claim
Claim "done" once, and only when all of these hold:
- every exit criterion is met with evidence
- the final journey audit (the same journeys as the baseline) shows no P0/P1
- every ledger row is `done` or `moved` with a reason
- the device runs are reported or explicitly moved to field validation

Then write `docs/M<N>-STATUS.md` (the same shape as M2-STATUS) in one PR and reply `🔴 NEEDS YOU: accept M<N>`. Never write "done" in a brief or status before that.

## 6. Cost and quota
- **CI and Vercel quota are per wave.** One push per PR. Tiny related items go in one PR. The `preview` label goes only on PRs the owner should look at.
- **Your own context.** Keep briefs and reports out of your context: a worker returns a short report, and the evidence lives in the PR and the ledger. At the end of every wave, write a `## Lead handoff` section at the bottom of the ledger: the wave, what is running, the next step and the open owner asks. Then a fresh lead can take over from the ledger alone. Retire at about 600k context, or if you are idle more than 1 hour above about 150k context (the standing rule).
- **The 90% stop.** Every worker pushes its WIP and stops. You note in the handoff section which worker stopped where.

## 7. Talking to the owner
- One status per wave, not per PR, with the tag rules from CLAUDE.md. The status has three lines: what merged (PR numbers), what is next, and asks, if any.
- Owner asks are batched. An ask that blocks a wave goes out at once, as `🔴`.
- Times are in IST.
