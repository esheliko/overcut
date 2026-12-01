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

## Re-check after #306/#307 (main 0c3dcfa)

Run 2026-12-01 (IST), app from `main` at `0c3dcfa`, same media, desktop 1440x900 and iPhone 13 touch. Container numbers.

| ID | State | Evidence |
|---|---|---|
| FD-1 / FP-1 | **fixed** | 12 s clip, playhead 2, 5, 6, 9 s: split at the playhead, 2 s hold inserted there, later part moved by 2 s, no zero-length clip, sound split the same way (silent during the hold, rest in sync). Undo restores one 12 s clip each time. Phone at 5.87 s: same, toast "Froze the frame at the playhead for 2 s" ([shot](img/final-recheck-freeze-desktop.png)) |
| FP-2 | **fixed, drops remain** | 3-min 4K proxy on phone: ladder "ups" 0 -> 1 after play 1, 2 after play 2 (downs 4, 5). Still ends on "light" with 119/174 and 164/134 presented/dropped (software decode in the container; needs the device run) |
| FP-3 | **fixed** | Edit > Speed on the half sheet: Freeze frame, Play backwards, Loop are on screen with no scroll, 44 px high ([shot](img/final-recheck-phone-speed.png)). Timeline above the sheet is still one thin strip, the playhead is visible |
| FP-4 | **fixed** | Selected 12 s clip: drag from 25 px and 15 px inside the left edge changes nothing (no trim, no pan); from 5 px inside it trims 4.1 s for a 40 px drag (handle zone only) |
| FD-2 | **fixed** | Trim drag on a clip end during play: `playing` true at hover, down, mid-drag, up and after; frames keep advancing (twice) |
| FD-3 | **fixed** | After Hide: S splits at 6 s, Delete removes the right half (list shows 0-6 s only). The export finished and the saved file is 12.0 s, the pre-edit project |
| FF-1 | **fixed** | `x-ac3.mp4` (H.264 + AC-3, 3 s): imports, 0:00-0:03 on V1, no A1 clip; note: "came in without sound: its sound (Dolby Digital (AC-3)) can't play in this browser... convert to AAC or open in the desktop app" ([shot](img/final-recheck-ac3-note.png)) |
| B-01 | **fixed** | Background set to Image (photo), photo clip deleted from the timeline: Collect lists "3 files, 10 MB" and copies all three, including the photo. Control without a background: "2 files ... 1 file in Media is not on the timeline" ([shot](img/final-recheck-collect-bg.png)) |

No new P0/P1 seen. Minor: a drag 15-25 px inside a selected phone clip does nothing at all (not even a pan).

P0: 0, P1: 0
