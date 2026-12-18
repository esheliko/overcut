---
name: guardrails
description: Use when a step could cost money, use free-tier quota (CI, deploys, server CPU), delete or overwrite, touch private data or publish. Budgets, and what always waits for the owner's yes.
---

# Guardrails

## Offer it first

Offer this skill before you use it, in one line: that it fits, why, and what it adds. Then wait for a yes.

- The owner naming this skill, or saying "use the skills", is the yes. Don't ask again.
- When three or more skills fit, offer them together in one line. One yes covers the set.
- If they say no, carry on without it for this request.
- Skip the offer for quick questions and small changes.
- With nobody there to answer, use it only if the owner's request already said yes. Otherwise work without it and name it in one line of your next report.
- Once yes, keep using it until that work is done.
- When things clash, the owner's request comes first, then the project's own rules, then this skill. The "Always waits for a yes" list in guardrails holds either way.

## Always waits for a yes

These always need the owner's explicit yes, for that step, every time:
- destructive steps: deleting, overwriting, force-pushing, dropping data, uninstalling something that holds their data
- private steps: personal data, messages sent as them, anything about other people
- paid steps: upgrades, purchases, paid plans, store accounts
- public steps: publishing, app stores, public posts, making a private repo public

Broad permission such as "do anything necessary" still excludes these. It comes with "don't ruin anything". When you're not sure whether a step counts, ask.

## Free tiers are hard limits

Going over a free tier can block a project for weeks. Treat each one as a budget:
- Know current usage before adding load. Check the provider's usage page, and read their warning emails, such as a 75% or 90% notice.
- Usage often counts over a rolling window. Work out what is really using it before acting.
- When a limit is close, stay under it without taking things down. A cap or a guard is better than a pause. Pausing a live app is the owner's call.
- If the owner hands you a limit ("I trust you with the deploy limit"), it is yours to manage. Nothing paid or destructive comes with it.

## CI minutes

Long CI once used up a free account's monthly minutes and slowed all the work. Keep it small:
- path filters, so a change only runs the jobs it affects
- caching
- heavy jobs (device builds, full suites) on demand or at milestones, not on every push
- one push per PR, and tiny related changes share one PR
- cancel runs that a newer push replaced

When you add or grow a workflow, say what it costs in minutes per run and per month.

Before you open a PR, read the workflow triggers to see what a PR sets off: which jobs run, and whether it makes a preview deploy. If nobody asked for a merge, a plain pushed branch costs nothing and is often enough.

## Deploys and hosting

- Deploy only builds the owner will look at. Batch merges and test locally first.
- One deploy, check it, done. Don't leave triggers on that deploy every push.
- On a tight budget, each extra deploy is the owner's call. Ask in one line with the cost, unless they handed you the limit.
- Prefer static hosting. Find and cap anything that burns serverless CPU.
- Large files such as AI models or media don't go through a quota-limited host. Use a free host meant for them.

## Free by design

When planning a feature, check that it can run for free before building it: on-device processing, open models, free hosting. Name any cost risk to the owner in one line while it's still a plan.

## Make it last

A cost fix that would help every project goes into the shared template too, through its normal process (see learning-loop).
