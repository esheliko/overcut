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
| Project, undo history, the engine's WebAssembly heap | page / engine | state | never shed |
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

## Edge cases
- iOS kills tabs without warning; the soft shed on `pagehide` is best effort, the real protection is the low caps.
- A cache that throws in `apply`/`shed` does not stop the others.
- The user's strip-cap setting wins when smaller than the tier cap.

## Test plan
- `tests/unit/memory.test.ts`: tiers (4 GB Android low, iPhone mid, iPad mid, unknown high), caps monotonic and `high` = old numbers, shed fan-out,
  allocation-failure burst, `FrameCache.shed/setBudget` (pinned survives), `ThumbStore.shed/setMax`.
- `tests/smoke/memory.spec.ts` (`?mem=low`): 40 scrubs + 2.4 s play keep frames <= 4 and <= 48 MB; hidden page sheds to <= 25 %; project still loaded; a 3 s export completes and heap < 512 MB.
- Device (lane D/E device runs): 5 min 1080p edit + export on the S24 and the Android emulator at 4 GB; read `/diagnostics` memory rows.

## Not done here (proposed rows)
Undo history and WebAssembly heap caps (engine/store, outside this lane's files); decoder-instance idling in the player under hard pressure.
