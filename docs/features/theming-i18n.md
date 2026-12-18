# Theming, i18n and accessibility primitives (M1-036; FEATURES UX-06, UX-07)

## Behaviour
- **Themes**: `dark` (default, the original shell look), `light`, `high-contrast`. `<html data-theme>` selects one. The user's choice is `system | dark | light | high-contrast`, persisted in `localStorage["overcut.theme"]`; `system` follows `prefers-contrast: more` (then high-contrast) and `prefers-color-scheme: light`, live. Applied in `main.tsx` before first paint. The top-bar theme button cycles the choice and announces it.
- **Tokens** (`apps/web/src/theme/tokens.css`, the single source of truth): colour roles (`--bg --surface(-2,-3) --fg --muted --accent --accent-ink --accent-soft --danger --ok --line --line-strong --stage --stage-fg --clip`), spacing `--space-1..6`, radius, type scale `--text-*`, fonts, motion `--dur-*` (all `0s` under `prefers-reduced-motion`), focus ring `--focus-ring(-width/-offset)`. Components use roles, never colour literals (a test enforces it for `styles.css`). The preview stage stays dark in every theme (it stands for video).
- **Canvas code** reads tokens with `theme/tokens.ts` (`readToken`, `readColors`, `readDurationMs`) and redraws on `onThemeChange`.
- **i18n**: ICU MessageFormat via `intl-messageformat` (BSD-3). English catalog `i18n/en.json` (flat keys); components use `const { t } = useI18n(); t("key", { values })`. Locale = stored override (`overcut.locale`), else `en`: the phone's or browser's language is NOT followed (owner, 2026-12-14; `NEGOTIABLE = ["en"]` in `i18n/index.tsx`, the RFC 4647 lookup stays for later languages). `<html lang dir>` set from the locale; a missing key falls back to English, then to the key. Pseudo-locales `en-XA` (accented, +30%) and `en-XB` (right to left) exist for layout testing; only reachable through the stored override.
- **RTL**: shell CSS uses logical properties; the grid areas mirror. Deliberately LTR in every locale: the timeline time axis, the transport controls and the timecode (as in other editors).
- **a11y primitives** (`apps/web/src/a11y/`): `.visually-hidden`/`<VisuallyHidden>`, focus-ring tokens, `announce()` live-region announcer (polite/assertive; repeats identical messages), `useRovingTabindex` + `nextRovingIndex` (RTL aware; used by the Details tabs).

## Accent colours (UX-05)
Seven accents (`ACCENTS` in `theme/theme.ts`: teal = the base tokens, blue, violet, pink, orange, green, yellow) are a second choice next to the theme, picked in the "..." menu (radio swatches, 44 px), stored in `localStorage["overcut.accent"]` (teal removes the key) and applied as `<html data-accent>` before first paint. Each accent overrides `--accent --accent-ink --accent-soft --clip` per theme in `tokens.css` (`:root[data-theme="light"][data-accent="blue"]` ...). `theme-contrast.test.ts` runs the full pair list for every theme x accent (21 combinations) and checks no accent is half-defined. Adding an accent = three override blocks + the `ACCENTS` / swatch / `accent.*` string entries; the test fails until the pairs pass.

## Big text, Hebrew names, colour vision (M5 lane AN)
- **Big text**: Android passes the phone's font size to the page as text zoom (up to 200 %). Checked with every font size times 1.3 / 1.5 / 2.0 at 360x640 and 1280x800 (`/mnt/project-files/m5/wave8/an/`): fine at 1.3; from 1.5 the top bar and the tool strip collide. The Android app caps text zoom at 130 % (`MainActivity.kt`), and the strip's labels end in "…" rather than run into each other. Browser page zoom (200 %) reflows and is fine down to 320 px.
- **Typed text follows its own direction**: every field for names, search and words has `dir="auto"` (a Hebrew name keeps "!" at its end, on the left). The timeline canvas draws clip, marker and track names in the direction of their first strong letter (`nameText` in `timeline/draw.ts`).
- **Colour vision**: clip kinds checked under protanopia, deuteranopia and tritanopia (Machado 2009); the light theme's overlay colour was darker than photo's by too little (delta E 1.1 simulated), now `#b9a7ee`. Round 2: the dark overlay `#3d2f6e` (delta E 7.2 deutan) is now `#5b3a8f` (16.4), the high-contrast one `#5a2ea8`; both old values were also exactly the violet accent's video colour. Lane names (V1, A1, T1), waveforms and thumbnails are the other cues.
- **Grandparent run** (Hebrew UI, 360x640, text 130 %: sample, new project from 3 clips, Hebrew title, split, delete, music, WhatsApp export, share; `/mnt/project-files/m5/wave8/an/grandparent/`): the bottom strip gives its labels the whole width (no gaps, no tool padding) so all seven read whole at 130 % in Hebrew and English; the mixer's single column may shrink (the sound-preset list, as wide as its longest choice, pushed the phone Audio sheet sideways, at normal size too), its track name keeps 5em and the switches wrap; the dB field is LTR.
- **Keyboard newcomer** (`tests/smoke/keyboard-newcomer.spec.ts`): a fresh project to a saved video with Tab and arrows only; it prints the presses per step. Reaching Export after closing the text editor took 36 Shift+Tab; with F6 (area jump) it is 1 F6 + 3 Tab, 36 presses in all (was 69).

## Hebrew UI (M5 lane AN)
- **Language row** in the "..." menu (`LanguageItem`, `AppearanceInstall.tsx`): it shows the other language in its own script ("עברית" / "English") with a globe; on phones it shares the theme's row, so the menu does not grow. English is what everyone sees first; choosing Hebrew stores `overcut.locale = he`, choosing English removes the key.
- **On demand**: `he.ts` (catalogue per area in `i18n/he/*.json`, merged by `he-parts.ts`) is its own ~90 KB chunk, loaded by `loadLocale()` before the first render when stored, or when picked. English never downloads it. A failed load keeps English.
- **Coverage**: every area except the developer diagnostics page (`diag`), which stays English; a missing key falls back to English. Words drawn on the timeline canvas ("+ Video", "Drop media here", "New track") come from the catalogue too (`setCanvasWords`).
- **Values inside Hebrew sentences** ("1.0 MB", "00:00:12", file names) are wrapped in first-strong isolates (`isolateArgs` in `he.ts`), so they keep their own order ("MB 1.0" is the bug it prevents). Not wrapped: a placeholder glued to a Hebrew letter (a translated word, "ב{tool}") and the templates of SAVED names (`projects.auto`, `sample.*`, `captions.track`, `subtitles.track`, `nested.clip.default`), so no invisible marks end up in stored names or file names. Technical text built in code (the canvas summary "9:16 · 540 × 960 · 30 fps") sits in `<bdi dir="ltr">`.
- An empty field with `dir="auto"` takes its direction from nothing; in the Hebrew UI its placeholder is set right to left (`styles.css`).
- Tests: `tests/unit/i18n-he.test.ts` (Hebrew keys exist in English with the same ICU arguments, parse, fall back, a Hebrew phone negotiates English, isolation rules); smoke `Hebrew UI` in `smoke.spec.ts` (switch, reload keeps it, switch back, timeline stays LTR). Evidence: `/mnt/project-files/m5/wave8/an/hebrew-ui/`.
- A new English string needs its Hebrew line in the same area file, or it shows English in the Hebrew UI (not a test failure).

## Rules for new UI
- No user-visible English in components: add the string to `en.json` and use `t()`. `tests/unit/i18n-hardcoded.test.ts` fails on JSX text and on `aria-label/title/placeholder/alt` literals.
- New colour pairs: add the pair to `PAIRS` in `tests/unit/theme-contrast.test.ts`; text needs 4.5:1, non-text 3:1.
- Use logical CSS (`margin-inline-start`, `inset-inline-end`, ...); physical left/right only inside the LTR islands listed in the test.
- A field or label that shows what a person typed (names, titles, search) gets `dir="auto"`.
- Dev tools/diagnostic pages are UI too and follow the same rules.

## Data / edge cases
- Storage failures (private mode) are swallowed; the choice then lasts the session. Unknown stored values fall back to `system` / negotiated locale.
- Dark theme changes from before: `--stage-fg` 0.45 -> 0.5 alpha (the old value was 4.2:1, below AA).

## Test plan
`theme-contrast.test.ts` (WCAG ratios per theme parsed from the CSS, no colour literals, logical CSS), `i18n.test.ts` (ICU plurals incl. Polish/Arabic, negotiation, direction, pseudo-locales, catalog keys used/defined), `i18n-hardcoded.test.ts`, `a11y.test.ts`, `theme.test.ts`; smoke: theme follow/override/persist, lang/dir and RTL mirroring, no overflow.

## Not done (later)
More languages (M9, UX-07; Hebrew and the picker came early, M5 lane AN); the S8 canvas timeline adopting `readColors`; M1-006 diagnostics page migrating its strings.

## Top bar below 480 px
Logo | project name (flexible, ellipsis, tap to rename) | Export (always visible) | "..." menu. The theme toggle and the engine status (the status chip is visually hidden, still in the DOM and shown again if the engine fails) move into the menu. 44 px targets, no horizontal scroll at 320 px. Screenshots: `docs/features/img/topbar-phone-*.png`.
