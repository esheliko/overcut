---
name: user-simulation
description: Use for UI or UX work, a polish pass, or before a build reaches real users. Simulated people from first-timers to picky pros run real journeys; findings are checked in code, then fixed.
---

# User simulation

## Offer it first

Offer this skill before you use it, in one line: that it fits, why, and what it adds. Then wait for a yes.

- The owner naming this skill, or saying "use the skills", is the yes. Don't ask again.
- When three or more skills fit, offer them together in one line. One yes covers the set.
- If they say no, carry on without it for this request.
- Skip the offer for quick questions and small changes.
- With nobody there to answer, use it only if the owner's request already said yes. Otherwise work without it and name it in one line of your next report.
- Once yes, keep using it until that work is done.
- When things clash, the owner's request comes first, then the project's own rules, then this skill. The "Always waits for a yes" list in guardrails holds either way.

## Who to simulate

Start from the real audience the owner described. First impressions decide whether people stay, and an app "for everyone" has to work for the least technical person as well as the expert. The default cast:
- a non-technical first-timer who doesn't know where anything is
- a casual phone user, one thumb, in a hurry
- someone coming from the leading competitor, who expects its habits to work
- a demanding professional who nitpicks best practices, looks and fine-grained feel
- someone with accessibility needs
- a user of another language or a right-to-left script, when that applies

Real habits the owner reports from people they know, such as a feature someone uses daily in a competitor app, count as requirements.

## How to run it

- Give each persona a goal and a real journey, from opening the app to the result they came for.
- Stay in the persona's state of mind. Write their complaints the way that person would say them, about function, ease, control and looks.
- Run the journeys on the actual build, at phone, tablet and desktop sizes. Time each step and take screenshots.
- Use realistic data: real photos and videos, large projects, long sessions, not only a fresh empty start.
- Each round, add at least one kind of test you haven't tried before. Ideas:
  - interruptions, such as a call or switching apps
  - chaos, such as fast taps, rotating, or going back mid-action
  - low storage, offline, a slow device
  - very long sessions
  - other languages and right-to-left text
  - accessibility

## The bar

- The aim is better than the strongest competitor, and for the real audience to have nothing to complain about or ask for.
- Looks count. Bulky, boxy or dated is a finding, even when everything works.
- Nothing is sacred. Past design choices and earlier audit decisions can be reopened when the evidence says so.
- The exception is decisions the owner confirmed. Keep them in a register, never reverse one on your own, and bring a proposed reversal to the owner.

## Principles to apply unless the project says otherwise

- A control always means the same thing. Shortcuts don't change meaning with context.
- A label does what its word promises. "About" opens about, not diagnostics.
- Fewer controls beat more. Protect space for the content.
- Show as much detail as early as possible, without layout jumps.
- A gesture never changes a value by accident. Scrolling across a slider must not move it.
- Everything that can work in the browser does, as well as in native apps. Say plainly where the platform can't.
- New defaults stay conservative. Something the owner hasn't reviewed, such as a machine translation, goes behind a setting first.
- When the owner likes an existing choice, improve it before you replace it.
- Pitch a new piece of UI in one line before building it.

## When you can't run the app

Sometimes the app can't run here, for example with no test login or no data. Then:
- run the persona journeys against the code and the logic: read each screen's code path and test the rules it depends on
- build the app, so you know it compiles and bundles
- put every visual or touch check on the owner's device checklist as a short, specific item

Say plainly which findings came from code reading. Ask once, early, for a test account or test data so the next round can run for real.

## What comes out

- Findings ranked by severity, each with the persona's own words and a screenshot.
- Check each finding in the code before fixing it, and mark it: confirmed, a deliberate design choice (leave it, or raise it with the owner), or needs screenshots to judge. Simulated complaints are leads, not facts.
- Fix the class of problem, not one instance.
- Fix the findings before the next build reaches the owner. They should not be the one to find a first-timer's obvious bug.
- Anything a simulation can't prove, such as real touch or real hardware, goes on the owner's device checklist as a short, specific check.
