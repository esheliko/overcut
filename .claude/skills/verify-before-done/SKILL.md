---
name: verify-before-done
description: Use before saying done, fixed, live or ready, or handing over a build or steps. Check on the build the owner will use, treat others' "fixed" as a claim, and say what you could not check.
---

# Verify before done

## Offer it first

Offer this skill before you use it, in one line: that it fits, why, and what it adds. Then wait for a yes.

- The owner naming this skill, or saying "use the skills", is the yes. Don't ask again.
- When three or more skills fit, offer them together in one line. One yes covers the set.
- If they say no, carry on without it for this request.
- Skip the offer for quick questions and small changes.
- With nobody there to answer, use it only if the owner's request already said yes. Otherwise work without it and name it in one line of your next report.
- Once yes, keep using it until that work is done.
- When things clash, the owner's request comes first, then the project's own rules, then this skill. The "Always waits for a yes" list in guardrails holds either way.

## What done means

Done means a real person can do the thing on the build they will actually use. None of these count as done by themselves:
- merged
- green CI
- working on a local build
- an audit that found no serious issues
- a worker saying it's fixed

The owner tests things themselves and catches claims that aren't true. Every false "done" costs their time and their trust in the next report.

## Before you claim it

1. Find out which build the owner will use: the deployed link, the installed app, the specific version. Merged is not live, so check what is actually deployed and from which commit.
2. Reproduce the owner's exact flow on that build: their kind of device, their screen size, their data, their steps in their order.
3. Run the obvious journey around the change as a first-time user would. For a feature that acts on items, try it at the start, middle and end, then the core actions around it, such as play, scrub, undo and export, or whatever the app's main loop is.
4. Look at what is on screen at each step, with screenshots. "It didn't throw an error" is not proof.
5. Use grown-up data as well as a fresh start. Some bugs only show with many items, long sessions or real media.

## When fixing a complaint

- Reproduce it first, in the owner's conditions. If you can't, say so, and show the closest you got.
- Fix the whole class, not the single case. One panel hidden under the status bar means checking every panel at the top.
- Prove it with an after-screenshot that answers the complaint in the owner's own words.

## When you can't run it

If the build can't run here (no login, no data, no device), prove what you can: tests for the logic, a full build, and a read of the changed code path. Then list the rest as device checks for the owner. Never let a passing build stand in for "it works".

Before you rename a button, label or screen-reader name, search the end-to-end tests for it. They often find elements by those exact names, and only a full run would show the break.

## Claims from elsewhere

- A worker's or another session's "fixed" is a claim. Check it at the source before you repeat it.
- Steps from a doc, a checklist or a summary may describe something that isn't in the build. Before you hand steps to the owner, confirm each one exists in the version they have.
- A summary line can be wrong when the work is right, and the other way round. Read the thing itself.

## What you couldn't check

Some things can't be proven here, such as real hardware, real touch, a specific graphics card or a real phone's memory. Say so plainly, and put each one on the owner's device checklist as one short, specific check. Never call these verified.

## Handing a build to the owner

Hand it over only after it has passed the journey the owner is about to try. Include:
- the link or file in the message
- what changed, in a few lines
- what to try, as a short numbered list
- any known gaps

Word the result as what you saw: "Checked on the live link: the fade plays and export works. I couldn't test voice-over without a real phone."
