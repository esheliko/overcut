# Speed ramps (M4 T3-03, TL-11; schema 22, ABI 19)

A clip's speed becomes a curve over its own time: slow into a moment, fast out of it. Presets (Ease in, Ease out, Bullet time, Montage, Hero
moment) and a graph with 2 to 4 points. Constant speed, reverse, freeze and loop (`speed.md`) are unchanged; a ramp sits on top of them.

## Behaviour
- **A ramp is a shape, not new footage.** The clip keeps its start, its length and its source window; the ramp only decides how the window is
  spread over the length. The average pace stays the clip's constant `speed` (1x by default), so a ramp never moves a neighbour and needs no
  ripple. Change the constant speed in the same tab to change the length.
- Points: 2 to 4. The first is at the clip's start and the last at its end; middle points sit between their neighbours. Each point has a pace
  relative to the clip's average (0.01x to 8x; 1x = average) and, except the last, **Ease to next** (the pace follows a smooth cubic to the next
  point) or a straight line.
- Where: Details > Speed tab (and the Speed section of the Video tab), right after the presets and the Freeze / Backwards / Loop row, above the Speed
  field (M4 UX rethink: it was under the Speed field and the hold/loop settings, and a copy sat in the Effects tool's More tab; palette "ramp" opens Speed). Preset buttons, then the graph
  (pace on a log scale, a dashed line at the average), then one row per point (position %, pace x, ease, remove), Add point, Remove ramp.
- Mouse/touch: drag a point (one undo step per drag). Keyboard: focus a point, arrows move it (Shift = bigger steps), Delete removes a middle
  point; the number fields do the same. Every control is a native button or number field, 44 px.
- **Sound is muted while a ramp is on** (like reverse and freeze). The engine already time-stretches only for a constant speed; a stretch that
  changes by the frame is a new audio path, so a ramped clip and its linked sound go silent and the section says so. Removing the ramp
  brings the sound back unchanged.
- Freeze frame and Loop are disabled on a ramped clip (they copy source ranges at a constant speed); remove the ramp first. Reverse works:
  the same shape plays the mirrored window backwards.
- Trim, split, roll and ripple keep the ramp on every piece: the shape is stretched over the piece's new length. (A split gives both pieces
  the whole shape.) Cut first, then ramp, for exact control.

## Data model
- `Clip.ramp: Option<SpeedRamp>` (absent = constant), `SpeedRamp { points: [RampPoint { at, speed, smooth? }] }`; `at` in thousandths of the
  clip's length (0..1000), `speed` in thousandths of the average (10..8000). Media clips with speed > 0 only (not a freeze, title, adjustment
  layer or nested clip). Validated by the model (`ModelError::BadClip`) and by every op that builds a clip (`OpError::BadRamp`).
- New op `set_clip_ramp { clip, ramp? }` (absent ramp = clear). Inverse: the old ramp. The editor sends one per member of a linked group.
- Schema 21 -> 22 (version only; fixture `project.v22.json`, migration test), `ABI_VERSION` 19 / `EXPECTED_ABI` 19.

## The time map: exact, monotonic, integer (ADR 0010)
The source offset read `d` ticks into a clip of `D` ticks that reads `S = D * speed` source ticks is `floor(S * F(d / D))`, where
`F(u) = integral of the pace from 0 to u, divided by its total over 0..1`. Because the total is divided out, `F(1) = 1`, the clip reads exactly
its window and no tick is invented or dropped at the end. No float anywhere (`crates/model/src/ramp.rs`):
- A segment from pace `a` to `b` over `Δ` thousandths: straight line `Δ(aX + (b-a)X²/2)`, eased `Δ(aX + (b-a)(2X³ - X⁴)/2)`, with `X` the position
  in the segment as a 20-bit fixed point (`X = floor((d*1000 - at_i*D) * 2^20 / (Δ*D))`). Both are exact integer polynomials in `X` over a
  common denominator (2^81), at most about 2^105: far inside `i128`.
- `F` is `floor(area_so_far * 2^20 / total_area)`; the offset is `floor(S * F / 2^20)`, clamped below `S`. Every step is a floor of something
  that grows with `d` (the pace is positive), so **the map never goes backwards** and is the same on every platform and in wasm and native.
  Resolution is `S / 2^20` source ticks (well under a frame). A flat ramp equals the constant map to within that.
- **Reverse**: the ramp replaces only the offset; the clip still reads the mirrored window `-(source_in + off) - 1`, so a reversed ramp is the
  forward ramp mirrored (tested monotonic downwards).
- Frame lookup (`Clip::source_at`, used by `evaluate`, preview and export) goes through this one function; the decode scheduler is unchanged.

## Cost
`source_offset` runs once per ramped layer per frame: at most 3 segments, a few dozen `i128` operations, no allocation beyond a 3-element
area list (a few dozen `i128` operations; not benchmarked on its own, far below the decode and render cost it sits next to); budgets in `docs/PERFORMANCE.md` are untouched.

## Edge cases
- A ramp on a one-tick clip, or a window shorter than the clip: offsets stay in `0..S` and never decrease (property test, tiny sizes included).
- Pace 0.01x for a long stretch repeats the same source frame (as slow motion does); 8x skips frames.
- Old apps refuse a schema-22 file (version check), so they never play a ramped clip at a constant speed.
- Image clips and layers have no Speed tab, so no ramp.

## Test plan
Rust: `crates/model/src/ramp.rs` (flat ramp = constant map, exact integral of a straight and an eased ramp, validation); proptest in
`crates/timeline/src/tests/ramp.rs` (monotonic and inside the window for any ramp, clip length and window); ops (set/clear, undo restores
byte for byte, refusals, reverse, split); migration + fixture `project.v22.json`; wire contract `set_clip_ramp`; patch contract.
TS (`tests/unit/speed-ramp.test.ts`): presets valid and recognised, point edits keep a ramp valid, ops per group member. Smoke
`tests/smoke/speed-ramp.spec.ts` (desktop and phone: preset, arrow keys, typed pace, 44 px, freeze disabled, remove).
