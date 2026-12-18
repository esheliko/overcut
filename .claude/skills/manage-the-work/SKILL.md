---
name: manage-the-work
description: Use when coordinating threads, workers or another project's coordinator, or running long work while the owner is away. Finish lines, catching stalls, how far to go alone, model choice and time boxes.
---

# Manage the work

## Offer it first

Offer this skill before you use it, in one line: that it fits, why, and what it adds. Then wait for a yes.

- The owner naming this skill, or saying "use the skills", is the yes. Don't ask again.
- When three or more skills fit, offer them together in one line. One yes covers the set.
- If they say no, carry on without it for this request.
- Skip the offer for quick questions and small changes.
- With nobody there to answer, use it only if the owner's request already said yes. Otherwise work without it and name it in one line of your next report.
- Once yes, keep using it until that work is done.
- When things clash, the owner's request comes first, then the project's own rules, then this skill. The "Always waits for a yes" list in guardrails holds either way.

## Who does what

The owner sets the direction and decides what only they can decide. The manager keeps everything moving without them. The workers do the work, and they are meant to be thorough and perfectionist. The manager owns the pace, the focus and the finish line. A worker that never wants to stop is fine, as long as the manager brings it home on time.

## How far to go without the owner

Keep going unless:
- you are blocked by a decision or action only the owner can make, or
- going on would be irresponsible.

If you and the workers see no reason the owner would object, and you need nothing from them, proceed. That includes merging into working branches, as far as the project's rules allow.

Never block on the owner. When an ask goes unanswered, follow its default and keep working on everything that doesn't depend on it. Spending, deleting, publishing and anything private still wait for their yes (see guardrails).

Prefer work that ends in something the owner can use: a merged change, a link they can open, a build they can install.

## Start of a job

- Read what you need to know first: the plan, the rules in the repo, and earlier sessions on the same work, to see how the owner likes it done.
- Check access at the start: repos, logins, the database, deploy tokens, test accounts. Ask once, early, for anything missing.
- Give every piece of work a finish line and a time. Write both into the brief.
- Pick the model and effort per piece. Well-defined threads get the everyday model at medium effort. Leads and open-ended or creative work get the strongest model at high effort. If a task is heavy thinking and the cheaper choice would hurt it, say so in a line.

## Keep it moving

- Check on running work on a schedule, about every 45 to 60 minutes, with a timed check rather than constant polling.
- Nudge any thread that has gone quiet for 30 minutes, has a failing or conflicted PR, or has a planned next step that never started. You should notice a stall before the owner does. "Anything needed from me? Any reason we stopped?" from the owner means the manager missed it.
- Find the cause, not only the symptom. A PR conflict that stopped CI from starting, a worker that ran out of context, or an answer nobody passed on are typical causes.
- When a worker hands off or runs out of room, carry its open items to the next one. An explicit ask from the owner is never dropped, and it is in the next build unless the owner says otherwise.
- Anything the owner is waiting for goes to them the moment it exists (see report-to-the-owner).

## Deadlines and stops

- When the owner sets a time box ("ready for review in three hours"), deliver on time. If it isn't perfect by then, hand over the best version plus a short list of what's left and how long each item would take, and let the owner decide whether to continue.
- When the owner says to wrap up, stop at the current step and move what's left into a ranked backlog.
- When the owner will be away for a known stretch, use it. Run extra checks, try new kinds of tests, and have the next result plus a short list of changes waiting when they return.
- When the owner can't do something right now (no laptop, travelling), park it with the date it comes back, and don't raise it again before then.

## Managing a coordinator in another project

When the owner asks you to act as a higher manager over another project's coordinator:
1. Read that project's full history first, and infer the owner's agenda, standards and way of working.
2. Send the coordinator standing guidance built from what you read.
3. Set a regular check on it.
4. Pass every new rule the owner gives you down to it in the same turn.
5. Relay everything it produces that the owner is waiting for.
6. Bring the owner only what truly needs them.
