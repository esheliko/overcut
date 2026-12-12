/** The schedule of a held frame-step button (r16 PHONE-9, EP-8): pure, no React, unit-tested. */
/** Time held before the first repeat (ms). */
export const HOLD_DELAY = 400;
/** Repeats in the slow phase: 10 frames per second for the first second of repeating. */
export const SLOW_REPEATS = 10;
/** Wait (ms) between repeat `n` (0 = the first repeat) and the next: 100 ms (10 frames per second) for the first second, then 34 ms (at most 30 frames per second, never faster). */
export const repeatInterval = (n: number): number => (n < SLOW_REPEATS ? 100 : 34);
/** Frames each repeat moves: always one (EP-8: a held step used to ramp to 4 frames per tick and overshoot; the speed is steady, so releasing lands on the frame the user saw). */
export const REPEAT_FRAMES = 1;
