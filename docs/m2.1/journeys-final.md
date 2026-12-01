# M2.1 final journey audit

Run 2026-12-01 (IST) against `main` at `ab79c4c`, with the same journeys, viewports and media as the baseline ([journeys.md](journeys.md)). Three Sonnet auditors ran it. **All numbers are container numbers** (no GPU, software codecs, emulated phones).

| Persona | File | P0 | P1 | Baseline findings fixed / improved / unchanged / worse |
|---|---|---|---|---|
| Desktop | [journeys-final-desktop.md](journeys-final-desktop.md) | 0 | 1 (FD-1) | 6 / 4 / 2 / 1 (DESK-8, see FD-3) |
| Phone and tablet | [journeys-final-phone.md](journeys-final-phone.md) | 0 | 1 (FP-1 = FD-1) | 5 / 3 / 7 / 0 |
| Formats | [journeys-final-formats.md](journeys-final-formats.md) | 0 | 0 | 7 / 3 / 2 / 0 |

**The one P1, found by both auditors:** Speed > Freeze frame ignores the playhead. It puts the hold at the clip start and leaves a zero-length clip. Final-fix lane F1 is fixing it. M2.1 does not meet "no P0/P1" until that fix merges and is re-checked.

**Exit criteria seen in this audit:**
- **Formats outside the matrix get a clear message:** met on every testable row.
- **A killed export resumes:** met. A resumed phone export took 107 s, against 127 s fresh.
- **4K proxies:** desktop shows 277 frames shown and 24 dropped, against 64 and 223 at baseline. On phone at 4x CPU, frames still drop, so E3 needs the device run.

The remaining P2/P3 findings are rows in [LEDGER.md](LEDGER.md).
