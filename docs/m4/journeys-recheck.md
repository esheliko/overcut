# M4 phone and tablet re-check (lane H3)

Run 2026-12-06 against `m4` at `f53be00` (lane T: #416 More tab, scopes corner button, #417 transition Duration/Ease and phone list fold; docs-only `8f54c4c` on top). Same method as [journeys-final.md](journeys-final.md) (lane H2). One auditor, built `apps/web/dist` served with `vite preview`, `?e2e=bare`, two 20 s test clips. **Container numbers**: software GL, headless Chromium, touch emulation (taps and CDP touch drags, not a real iPad or phone). Nothing was fixed. Scripts were kept outside the repo; screenshots are `img/h3-*.png`.

Viewports: phone 390x844 and 360x640; tablet 1024x768 and 768x1024 (touch); keyboard-only at 1280x800 and 1024x768 (`page.keyboard` only; the first clip selection used the "Select the clip at the playhead" button, reached with Alt+7, Enter).

## Verdict per changed flow
| Flow | Verdict |
|---|---|
| Effects **More tab** (copy, paste, make nested, masks, speed ramp) | **Fixed on all four touch sizes and by keyboard.** Tab row 44 px high; Copy, Paste, Make nested clip are 44 px buttons; masks and ramp sections open in the same sheet; no horizontal overflow at 360, 390, 768, 1024. One cosmetic remainder at 1024x768 (FH3-3). |
| Transition **Duration and Ease** | **FT5-1 fixed for size and drag**: Duration slider is 44 px high and 199 px (390), 169 (360), 120 (1024x768), 494 (768x1024), with a 64x44 number field; Ease select is 44 px high, text "Ease in and out" not cut at any size. A 10 px touch drag does not move the value (1.0 stays 1.0), a 30 px drag moves it in proportion (0.5 s at 390, 0.8 s at 1024). **New: typing a decimal in the number field gives the wrong value (FH3-1).** |
| Transition picker **folding** (phone) | **FP5-2 fixed.** After a pick the cards fold to "Wipe, 1.0 s", Close the list, Remove transition and a 300x44 "Choose another transition" button; Duration is 1 swipe away at 390x844 (just under the tool strip) and in view at once at 360x640 (was 4 to 8 swipes). The button reopens the list with the cursor in search, the clip stays selected, a second pick folds it again. Tablets keep the list open by design. |
| Scopes **corner button** | **Fixed on tablet and desktop, a dead control on phone (FH3-2).** 1024x768 and 768x1024: the 44x44 button cycles top-right, bottom-right, bottom-left, top-left and the panel really moves (e.g. 612,64 to 612,455 at 1024); no overflow. Phone: the attribute cycles but the panel stays docked at 390x322 over the Effects sheet. |
| **Keyboard-only** of these flows | **Pass** at 1280x800 and 1024x768 (details below), one new finding (FH3-1 also bites here). |

## Touch results
| Step | 390x844 | 360x640 | 1024x768 | 768x1024 |
|---|---|---|---|---|
| Effects tabs (Effects, Transition, Colour, More) | one row, 44 px | one row, 44 px | **two rows**, More alone and 230 px wide (FH3-3) | one row, 44 px |
| More: Copy / Paste / Make nested | 109x44, 111x44, 137x44 | same | same | same |
| More: masks, ramp sections | 324 px wide, below the buttons | 294 | 236 | 619 |
| Duration slider x number field | 199x44, 64x44 | 169x44, 64x44 | 120x44, 64x44 | 494x44, 64x44 |
| Ease select | 300x44 | 270x44 | 212x44 | 595x44 |
| Drag 10 px / 30 px on Duration | 1.0 to 1.0 / 1.5 | 1.0 to 1.0 / 1.5 | 1.0 to 1.0 / 1.8 | 1.0 to 1.0 / 1.2 |
| Scopes Move / Close buttons | 44x44 / 44x44 | 44x44 / 44x44 | 44x44 / 44x44 | 44x44 / 44x44 |
| Scopes after Move | does not move | does not move | moves, 400x301 | moves, 400x327 |
| Horizontal overflow, console errors | 0 px, none | 0 px, none | 0 px, none | 0 px, none |

Screenshots: More tab [390](img/h3-02-more-390x844.png), [360](img/h3-02-more-360x640.png), [1024](img/h3-01-effects-1024x768.png), [768](img/h3-02-more-768x1024.png); transition options [390](img/h3-04-transition-options-390x844.png), [1024](img/h3-04-transition-options-1024x768.png); fold [picked 390](img/h3-10-picked-390x844.png), [picked 360](img/h3-10-picked-360x640.png), [reopened 390](img/h3-12-relisted-390x844.png); scopes [phone](img/h3-06-scopes-390x844.png), [tablet moved 1024](img/h3-09-scopes-moved-1024x768.png), [768](img/h3-09-scopes-moved-768x1024.png), [desktop key-moved](img/h3-22-kbd-scopes-1280x800.png).

## Keyboard-only (1280x800, same at 1024x768)
| Flow | Keys | Result |
|---|---|---|
| Open Effects with a clip | Alt+T, End, Left, Alt+7, Enter ("Select the clip at the playhead") | Focus lands on the Effects tab, clip selected. |
| More tab | Right x3 from the Effects tab, then Tab | More shows at once. Copy is disabled on a clip with no effects and skipped; Paste, Make nested clip, Add mask follow in 3 Tab. |
| Transition pick | Left x2 to the Transition tab, Tab: Close the list, search, 7 category chips, then the cards (about 10 Tab to the first card), Enter | Transition set (stored `overcut.wipe-blinds` on the second clip); focus stays on the card; Duration is 3 Tab later. |
| Duration and Ease | Right, Right, PageUp on the slider; Tab to the number field; Tab to Ease; Down | 1.0 to 1.1, 1.2, then 1.5 (PageUp moves 0.3); number field and select take focus in order; select changes to "Ease in and out". Typing in the number field is wrong (FH3-1). |
| Scopes | Alt+V; Tab x3 to Move; Enter, Space | Alt+V opens with focus on Waveform; Enter and Space each move the panel to the next corner (top-right, bottom-right, bottom-left), focus stays on Move and its name says the next corner ("Move scopes to the bottom left"); Esc closes and returns focus to the timeline. Corner change is not announced in a live region (see FH3-4). |

## New findings (ledger-ready)
| ID | What | Journey | Lane | Status |
|---|---|---|---|---|
| FH3-1 | **P2.** The transition Duration number field commits on every keystroke and rewrites the field, so typing a decimal gives the wrong value: select all, type "0.7" gives "0" then clamp to 0.1, the "." is lost, "7" is appended, 0.17 rounds to **0.2**. Same at every size and with the keyboard or a touch keypad. Effect number fields (Vignette Amount, type 75) are correct. The smoke test uses `fill("0.4")`, which skips the keystrokes. Expected: commit on blur or Enter, or keep the typed text until then | Keyboard Duration; touch Duration | ui | fixed (lane U) |
| FH3-2 | **P2.** On a phone the scopes panel shows a 44x44 Move button that does nothing (the panel is docked full width, 390x322 at 390x844, over the whole Effects sheet). The panel still hides the sliders you want to watch (FP5-3, not fixed). Hide the button on phones, or make it dock above or below the sheet | Scopes phone | ui | fixed (lane U) |
| FH3-3 | **P3.** At 1024x768 landscape the four Effects tabs wrap in the 300 px panel: Effects, Transition, Colour on one row (69, 89, 67 px) and More alone on a second row, 230 px wide. Works but reads as a different control. At 768 portrait, 390 and 360 the row is one line | Effects tabs 1024 | ui | open |
| FH3-4 | **P3.** Moving the scopes by keyboard or touch is not announced (focus stays on Move, whose name already names the next corner; no live message of where the panel went) | Scopes keyboard | ui | open |
| FH3-5 | **P3.** On a phone at 390x844 the Duration slider sits just under the visible sheet after a pick (y 789 in an 844 px screen, behind the tool strip), so it still takes one swipe; at 360x640 it is in view. The fold removed the long scroll but not this swipe | Phone transition | ui | open |

Counts: P0 0, P1 0, P2 2 (FH3-1, FH3-2), P3 3 (FH3-3..5). Rows closed by lane T on the evidence above: FT5-1 (P1), FP5-2, FD5-4/FP5-4/5/6 (More tab for touch and keyboard), FD5-2 and FT5-12 (scopes movable on tablet); FP5-3 stays open (FH3-2).

## Time and method notes
The container is slow (software GL); step times are not reported. Touch drags used CDP touch events; a real thumb slop may differ, and a tablet browser's range input may behave differently from emulated Chromium. No console errors on any run.
