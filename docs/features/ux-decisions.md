# UX decisions register (owner- and customer-confirmed)

These are UX choices made or confirmed by the owner or by customers. An audit, a lane or a polish session may **not** reverse an entry on its own. A reversal is proposed to the owner in one batched `🔴 NEEDS YOU` ask, and the entry changes only after the owner's answer. "No earlier choice is sacred" (the M2 r14-r16 bar) applies to old audit choices, never to this list.

How rules interact and the design tokens: [design-system.md](design-system.md). Why this register exists: [docs/m2/ux-retro.md](../m2/ux-retro.md).

| ID | Decision | Source (who, when) |
|---|---|---|
| D-01 | No toast after Undo/Redo. Screen readers announce it; the timeline change and the named Undo button are the feedback. | Customer, M2 r15 (`docs/m2/ux-r15-brief.md`, #257) |
| D-02 | Trims emit no commit cue (the playhead does not pulse). Split, ripple delete, close gap and paste keep their cue. | Customer, M2 r15 (#257) |
| D-03 | Ripple edits are on by default on every track (`Alt+G` or the toolbar toggle). When off, a trim leaves a gap. | Owner, M2 r15 ("like CapCut", #257) |
| D-04 | A long press on a clip picks it up after 250 ms, with no fill ring while holding. | Owner, 2026-11-29 (#270) |
| D-05 | On touch, a vertical swipe over the Details panel scrolls the panel. It never edits a value. | Owner, 2026-11-29 (#271) |
| D-06 | Phone Inspector: the keyframe diamond sits on the value's own row, right after the number, with no ring around the row. | Owner, 2026-11-29/30 (#272, #273) |
| D-07 | The phone timeline has a fixed centre playhead. The clips scroll under it. | Owner, issue #250, built in M2.1 (#293) |
| D-08 | Fewer controls beat more. The toolbar keeps only frequent actions; the rest are in menus. | Customer CUST-5, M2 r15 (#257) |

## Adding an entry
- Add a row when the owner or a customer makes or confirms a UX call: in a chat reply, an issue, a PR comment, or by approving a screenshot that settled a choice.
- Write it in their words, with the date (IST) and a link.
- The session that ships the change adds the row in the same PR.
- A lead adds rows for decisions made in a batched ask.
