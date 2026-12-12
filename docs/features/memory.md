# Memory on 3-4 GB phones (M5 lane A, MB-07)

Goal: a 5 min 1080p project edits and exports on a 4 GB phone without the tab being killed; when memory is short the app lets go of what it can
rebuild (and says nothing, or one plain line) instead of crashing. Code: `apps/web/src/memory/` (`policy.ts` pure, `index.ts` runtime).

## What holds memory (rebuildable = a cache; never dropped = project state)
| Holder | Where | Kind | Cap (low / mid / high) |
|---|---|---|---|
| Decoded scrub frames (`FrameCache`, player) | preview Worker | RAM, rebuildable | 48 MB, 4 frames / 96 MB, 12 / 192 MB, 12 |
| Filmstrip bitmaps (`ThumbService`) | page | RAM, rebuildable | 150 / 300 / 600 bitmaps |
| Thumbnail copies for the preview (`ThumbStore`) | preview Worker | RAM, rebuildable | 80 / 200 / 300 |
| Waveform tiles (`WaveformService`) | page | RAM, rebuildable | 16 / 32 / 64 MB |
| Scrub strips, proxies, posters, peaks | OPFS (disk) | disk, rebuildable | strip 128 / 256 / 512 MB, posters 16 / 32 / 32 MB; any `MemoryStore` fallback 32 / 64 / 128 MB |
| Undo history (`History`, engine) | engine | RAM, state | 300 / 1000 / unlimited steps (see below) |
| Project document, the engine's WebAssembly heap | page / engine | state | never shed |
| A running export | export Worker | work in progress | never shed (it reads no cache above) |

`high` equals the numbers used before this lane, so laptops behave as before.

## Tier
`tierOf` (policy.ts) = `deviceTier` plus iOS rules: Safari has no `navigator.deviceMemory`, so an iPhone or iPad (also an iPad that reports a
Mac user agent, `maxTouchPoints > 1`) is **mid** and never guessed low. Android with <= 4 GB or <= 4 cores is low. Unknown values count as capable.
Override: `?mem=low|mid|high` in the page URL (test hook; the page tells its Worker, which cannot see the query).

## Behaviour
- Every cache registers with `registerMemoryClient` and receives its caps (`apply`) at registration and whenever the tier changes.
- `shedMemory("soft")`: page hidden (`visibilitychange` to hidden, `pagehide`). Keeps 25 % of what is held now. `shedMemory("hard")`: a failed
  allocation (`reportAllocationFailure`, once per second at most) or JS heap >= 80 % of its limit (`checkHeap`, Chromium `performance.memory`, read
  when a cache grows, at most every 2 s). Keeps nothing rebuildable.
- A frame being drawn is pinned and survives a shed. Shed caches refill on demand; nothing is persisted or lost.
- No timers or polling. Signals used: `visibilitychange`, `pagehide`, thrown allocation errors, `performance.memory` where it exists.
  `measureUserAgentSpecificMemory` needs cross-origin isolation (not enabled) and is not used.
- Disk caches only follow the tier's cap (OPFS is not RAM); only a `MemoryStore` fallback counts against RAM.

## Undo history and playback decoders (follow-up, same lane)
- **Undo cap**: `Editing.setUndoLimit(n)` (Rust `History::set_limit` -> wasm `set_undo_limit` / Tauri `editor_set_undo_limit` -> both backends). The store sets it from the tier right after `attach`; the oldest steps are dropped, **never the document, the journal (recovery/autosave replay it) or redo**. The store trims its own label list in step, so the History panel shows one "earlier edits" row instead of steps Undo cannot reach. `high` = unlimited, as before. The tier is read when a project is opened.
- **Measured**: a simple edit is ~113 bytes serialized per op (`cargo test -p app-timeline undo_step_cost -- --nocapture`: 1000 steps = 2002 ops held, journal 113 KB); with a step holding the op and its inverse, 1000 steps are well under 1 MB. Undo history is therefore **not** a big holder; the caps only bound a runaway session (text typing and caption edits cost more per step). Not capped: the journal (needed for recovery; 113 bytes per op).
- **Idle decoders**: on any shed (hidden page or hard pressure) `Player.closeIdleDecoders` closes the playback feeds, reverse readers and warm-up streams when the player is paused and not scrubbing. They reopen from the nearest keyframe when playing resumes; the drawn picture stays. Never while playing or scrubbing.
- Wasm heap: it only grows; nothing here shrinks it. A session that hits the browser's limit relies on the frame/bitmap caps above staying small; a device run reads it.

## Edge cases
- iOS kills tabs without warning; the soft shed on `pagehide` is best effort, the real protection is the low caps.
- A cache that throws in `apply`/`shed` does not stop the others.
- The user's strip-cap setting wins when smaller than the tier cap.

## Test plan
- `tests/unit/memory.test.ts`: tiers (4 GB Android low, iPhone mid, iPad mid, unknown high), caps monotonic and `high` = old numbers, shed fan-out,
  allocation-failure burst, `FrameCache.shed/setBudget` (pinned survives), `ThumbStore.shed/setMax`.
- `tests/smoke/memory.spec.ts` (`?mem=low`): 40 scrubs + 2.4 s play keep frames <= 4 and <= 48 MB; hidden page sheds to <= 25 %; project still loaded; a 3 s export completes and heap < 512 MB.
- `cargo test -p app-timeline the_undo_limit`, `tests/unit/editing.test.ts` (setUndoLimit crosses as an integer), `tests/unit/project-store.test.ts` (limit set from the tier, step list trimmed); smoke: hard shed while paused closes the decoders, playing again works.
- Device (lane D/E device runs): 5 min 1080p edit + export on the S24 and the Android emulator at 4 GB; read `/diagnostics` memory rows.

## Not done here
The wasm heap itself (cannot shrink) and the device-run peak numbers (owner's device run).
