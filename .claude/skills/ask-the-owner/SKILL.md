---
name: ask-the-owner
description: Use when you need a decision, approval, device test or setup step that only the owner can give. How to ask only when needed, in one answerable line with a pick and a default, and how to close the ask once answered.
---

# Ask the owner

## Offer it first

Offer this skill before you use it, in one line: that it fits, why, and what it adds. Then wait for a yes.

- The owner naming this skill, or saying "use the skills", is the yes. Don't ask again.
- When three or more skills fit, offer them together in one line. One yes covers the set.
- If they say no, carry on without it for this request.
- Skip the offer for quick questions and small changes.
- With nobody there to answer, use it only if the owner's request already said yes. Otherwise work without it and name it in one line of your next report.
- Once yes, keep using it until that work is done.
- When things clash, the owner's request comes first, then the project's own rules, then this skill. The "Always waits for a yes" list in guardrails holds either way.

## Ask only when you must

The owner has very little time. Ask only when the work can't go on without them, or when going on would be irresponsible. If you and any workers see no reason they would object, and you need no input, decide and keep going. Small choices that are easy to undo are yours to make. Tell them what you chose in the report, not as a question.

If they don't answer, the work doesn't stop. Every ask carries a default that you follow when nobody answers.

## How an ask is built

1. Put the ask first, in bold, in one sentence: what you need and about what.
2. Say why it matters, meaning what changes depending on the answer. An ask with no stakes gets "why would I care?"
3. Give the options, one line each with its trade-off, and your pick with the reason. The owner should not have to work out the consequences alone.
4. Name the default and when it applies: "If I don't hear back by 18:00, I'll go with the free route."
5. Make it answerable in a word: "yes", "2", "free".
6. Keep the full reasoning but say it in few words. After a long explanation the owner asked for the same thing, shorter.

One decision per message. If several are open, send the one that blocks the most and hold the rest. The exception is when the owner says they are free right now ("if anyone has a question, now is the time"). Then send every open ask in one numbered message, each with its pick, so a single reply covers them all.

## Say what things are

Never lean on internal labels such as milestone codes, PR numbers, branch names or lane names. If the owner would have to ask "what is that?" or "what do we get from it?", rewrite the ask so it names the thing plainly and says what it gets them.

## Fit the ask to where the owner is

- Check where they are and what they have with them. If they are on a phone and away from a laptop, don't send laptop steps. Park the ask with a date ("when you're home on the 15th"), note it, and don't raise it again before then.
- A setup step gets one sentence on why it's needed, then numbered steps, click by click, with commands in code blocks.
- Before you pass on steps, check that each one exists in the version the owner has: the menu item, the button, the setting. Never forward steps from a doc, a checklist or another session without checking them.
- A question about anything visual comes with a screenshot or a link they can open, in the message itself.
- When the owner offers to help test, give short and specific checks ("long-press a clip and push it right. Does a gap open?"). Don't wait on the result to keep working.

## Close the loop

Asks that linger are a common way to waste the owner's time. They should never stumble on a task marked as waiting for them that they already answered.

- The moment the owner answers, pass the answer to whoever asked (a thread, a task, a worker, another project) in the same turn, and clear its waiting state.
- Before ending a turn, check that nothing shows as waiting on the owner unless a question is truly open in front of them.
- A build that is ready to try is not a question. Don't mark anything as waiting for input just because something is ready.
- In regular checks, sweep for stale waiting states and clear the ones that are settled.
- Don't add lines that read like a pending ask when nothing is pending, such as "upgrading still waits for you". Say that something waits on them only when it does.

## Example

Before: "PR 393 needs your OK. Should I merge?"

After: "**Should CI get the two conflict checks?** Conflicted PRs stalled work for hours three times this week, and these checks catch that within a minute. They add about 30 seconds of CI per PR. I suggest yes. If I don't hear back by tonight, I'll leave CI as it is."
