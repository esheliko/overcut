# In-app help and keyboard cheat sheet (M3 T3-07, UX-13)

## Behaviour
- **Open**: app menu > **Help** (Help group, above Keyboard shortcuts), `?` (Shift+/ on most layouts; command `app.help`, remappable, in the palette and the shortcuts dialog), or the palette's "Open help". Not while typing in a field (`?` types there). Esc, Back (phone) or the close button closes it; focus goes back to what opened it.
- **Layout**: desktop/tablet: a side panel on the right (up to 440 px, full height, modal `<dialog>` with a scrim). Phone (≤ 600 px): the whole screen. Safe-area insets respected, every target ≥ 44 px on touch (36 px with a mouse on wide screens, the app's `--target`).
- **Search** (focused on open) filters both tabs. Articles: every word must appear; a title hit ranks above a keyword hit, above a body hit (`help/model.ts` `searchArticles`). Shortcuts: by name or key. A miss says so.
- **How to** tab: short task articles bundled with the app (`help/articles/en.json`, part of the lazy Help chunk, no network): import; trim and split; titles; subtitles and auto captions; sound (volume, Reduce noise, Sound preset, mixer, Duck under voice); voice-over; export (incl. Sound only and chapters); full screen and safe areas; keyboard use. A list of titles with a one-line intro; Enter opens the article (focus on its heading), **All topics** goes back (focus on the article's row).
- **Keyboard** tab: the cheat sheet, generated from the **live keymap** (`cheatSheet`): every command with a key, grouped like the shortcuts dialog, keys as the user sees them (⌘ on Apple). A remap or preset change shows at once (it listens to the keymap event). **Change keys…** opens the shortcuts dialog. Article text names keys as `{key:<command id>}` tokens, filled from the same keymap, so articles follow remaps too.
- Tabs are a `tablist` (arrows, Home/End). The result count is announced (`aria-live`).

## Data model
No project data. Articles: `{ id, title, keywords[], intro, steps[], tips?[] }` in English JSON (other locales: a sibling `articles/<locale>.json` when the app gets a second language). UI strings in `i18n/en/help.json`.

## Edge cases
- A command with no key: left out of the cheat sheet; an article token for it reads "no key".
- Media and Voice-over commands (`media.import`, `record.voiceOver`) appear in the cheat sheet under their own group labels; the shortcuts dialog does not list those groups yet (proposed follow-up).
- Another dialog open: `?` does nothing (one modal at a time).

## Tests
- Unit `tests/unit/help.test.ts`: required articles present, every key token is a real command, search ranking ("caption" → captions, "ducking"/"denoise" → sound, "chapters"/"sound only" → export), key tokens follow a remap, cheat sheet from the keymap (remap shows, ⌘ labels, filter, no command forgotten), `?` resolves to `app.help` and is free.
- Smoke `tests/smoke/help.spec.ts` (1280x800 and 390x844): open by menu, size (side panel / full sheet), 44 px targets, axe on both tabs, search "caption" finds and opens the captions article, Split shows S, remap to Q via Change keys…, `?` reopens, the cheat sheet and the trim article show Q; `?` typed in a field stays text. `keyboard-project.spec.ts`: keyboard only, `?`, search, Enter, Back, tab arrows, Esc, menu row, focus back to the menu button.

![Help, desktop](img/help-desktop.png) ![Cheat sheet, phone](img/help-cheatsheet-phone.png)
