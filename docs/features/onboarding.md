# Feature: onboarding (M3 T1-10, UX-08): sample project and guided first edit

Goal: someone who opens OverCut with nothing gets to a finished, saved video in about a minute, without reading anything else.

## Behaviour
- **Guide**: five small steps, each a card next to the real control it is about, with a ring around that control: (1) *Make your first video* at the Import tile ("Use the sample" or import your own), (2) *Make it shorter* at the timeline, (3) *Add music* ("Add sample music", or import a song in Media) then *Turn the music down* at the clip's Volume in Details (the guide selects the new music clip and opens Details > Audio), (4) *Add a title* at the Text tool (then its "add" button), (5) *Save your video* at Export.
- A step ends by itself when its action happened: a clip on the timeline; a clip that was there got shorter (trim, or split); a music clip (a sound clip with no linked picture) under 100 % volume; a text clip; a press on Export. **Next** moves on without doing it; **Skip the guide**, the close button or **Esc** (focus in the card) ends it.
- **Once, ever**: `localStorage["overcut.guide"]` = `done` (Export reached, or Finish) or `skipped`. No account, no network. It starts only in an **empty project** (no media, no clips) on a first run: not for someone who has already trimmed (the trim hint's key is set). Leaving or reloading mid-guide drops it.
- **Focus** moves to each step's card (`role="dialog"`, non-modal, named by the step title); Tab reaches Close, Skip, the step's action and Next. Music and Text are global tools, so entering those steps clears the selection (on a phone the strip shows them only then).
- **Placement** (`placeCard`): below the target, else above, else beside, else the screen edge away from it; always inside the viewport with an 8 px margin, never over the target and its ring. Width `min(380px, 100vw - 16px)`: fits 320 px. Re-measured 4 times a second while up (panels and sheets move); state changes only on a move. Z order: over panels, under menus, dialogs and toasts (`--z-tip`).
- **Sample**: "Use the sample" (guide step 1) imports `sample/sample-clip.mp4` through the normal import (`importFiles`: bin, timeline, undo "import of Sample clip.mp4"); "Add sample music" imports `sample/sample-music.m4a` the same way. The projects home has **Try the sample**: a new project (the normal New project) that loads the sample clip when it opens (`sessionStorage["overcut.sample.pending"]`); the guide, if not done, carries on from there. The title is added by the person in step 4 (a sample title would leave the step nothing to teach). Nothing is written with a literal schema version: everything goes through the existing import and ops.
- **Tips** (c): the first-trim tip is the existing trim hint (`layout/TrimHint.tsx`, `ux-decisions.md`). While the guide runs, its trim step is that tip, so the hint's "seen" key is set when the guide starts (no two tips for one action); skipped before the trim step, the key is given back and the hint shows on the first import as before. The first-export tip is the guide's step 5; no separate export tip (it would repeat it).
- **Fail soft**: a sample that cannot be fetched (offline on a first visit: the sample is not precached) leaves a one-line note in the card; the person imports their own. Storage blocked: the guide may show again, nothing breaks.

## Sample media
`apps/web/public/sample/` (README there: generated with ffmpeg, CC0, regenerate commands). Clip 8 s 640x360 H.264 + AAC, 117 KB; music 16 s AAC, 137 KB. **254 KB in all**, fetched only on request (never at start-up, not in the service worker precache).

## Anchors
`data-guide` attributes, one per target: `import` (Preview's Import tile), `media-import` (Media bin's Import), `timeline` (timeline canvas), `volume` (Details > Audio > Volume field), `text` (Text tool's add button), `export` (top bar Export). The Media and Text tool buttons are found by their label inside `nav.tools` (desktop rail and phone strip).

## Tests and automation
- Automated browsers (`navigator.webdriver`) never see the guide unless `localStorage["overcut.guide"] = "on"` (the opt-in; `done` / `skipped` still win). This keeps every other smoke test's first screen unchanged.
- `tests/unit/onboarding.test.ts`: steps, completion rules, start rule, placement never over the target and on screen at 320/390/1280.
- `tests/smoke/onboarding.spec.ts` (desktop 1280x800, phone 390x844): the guide end to end on the sample with real actions (keyboard trim, sample music lowered to 40 %, a text clip) and an export saved to a file; a new empty project after reload shows no guide; skip from every step (Esc, Skip, Close) with Next by keyboard only, card focused at each step; no guide without the opt-in; axe clean on the card; card inside the viewport and clear of the ring, no sideways scroll; 320 px; the home's Try the sample.

## Known limits
- The project keeps its automatic name (the guide does not rename it).
- English text only for now (as the rest of the catalogue).
