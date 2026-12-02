/**
 * The preview quality ladder (PV-02 / T1-02, docs/features/preview.md "Quality ladder"). While playing, the player reports every half second how
 * many frames it presented, dropped (the clock moved on) and how often a layer's picture was late (stalls). When that goes bad, the preview steps
 * DOWN one rung (lighter pictures); when it has been clean for a while it tries one rung UP again. Each failed try doubles the wait before the next
 * one (hysteresis), so a device that cannot hold a rung does not flicker between two. Audio is never on the ladder: it is the clock and is never
 * dropped; video pictures are what gives way (product rule: never drop audio, drop video frames first).
 * Pure logic (no timers, no DOM): unit-tested in tests/unit/ladder.test.ts.
 */

export interface RungSpec {
  /** Short name for stats and the indicator. */
  name: "full" | "proxy" | "half" | "light";
  /** Read pictures from the lighter copy's finished segments even while it is still being made. */
  proxy: boolean;
  /** Largest picture handed to the compositor, as a fraction of the preview canvas's long edge (1 = the decoded size, no scaling). */
  scale: number;
  /** When a layer's decoded picture is late, show the scrub strip's small picture of that frame instead of holding the old one. */
  light: boolean;
  /** Effect quality for this rung (the preview compositor has no costly effects yet; kept so effects follow the ladder when they come). */
  effects: "full" | "draft";
}

export const RUNGS: readonly RungSpec[] = [
  { name: "full", proxy: false, scale: 1, light: false, effects: "full" },
  { name: "proxy", proxy: true, scale: 1, light: false, effects: "full" },
  { name: "half", proxy: true, scale: 0.5, light: false, effects: "draft" },
  { name: "light", proxy: true, scale: 0.25, light: true, effects: "draft" },
];

export const TOP = 0;
export const BOTTOM = RUNGS.length - 1;

/** One half-second of playback. */
export interface LadderWindow {
  presented: number;
  dropped: number;
  /** Layer draws whose next picture was not decoded in time. */
  stalls: number;
  /** Layer draws in the window (stalls are a share of these). */
  layerDraws: number;
  /**
   * Of `dropped`, frames skipped so the sound could be prepared (`yieldedToAudio`). They say the thread was busy with the sound, not that the
   * pictures were too heavy, so they do not count towards a step down (PH-01: on a phone they alone sent a light 1080p clip down the ladder).
   */
  yielded?: number;
}

export interface LadderOptions {
  /** A window is bad when more than this share of the frames due were dropped... */
  dropDown: number;
  /** ...or more than this share of the layer draws stalled. */
  stallDown: number;
  /**
   * A window counts towards a try upwards when both shares are under these. Windows between these and the step-down shares neither count nor
   * reset the count (W3-3: at the lower rungs the resizing itself leaves a few late pictures, so "4 perfect windows in a row" never came and the
   * ladder stayed on "light" for good); only a bad window resets it.
   */
  dropUp: number;
  stallUp: number;
  /** Clean windows needed before the first try upwards; doubled after a try that failed, up to `maxUpAfter`. */
  upAfter: number;
  maxUpAfter: number;
  /** A try upwards that is followed by a bad window within this many windows failed. */
  probeWindows: number;
  /** Windows with fewer frames due than this say nothing (start of playback, a pause). */
  minFrames: number;
}

export const LADDER_DEFAULTS: LadderOptions = { dropDown: 0.15, stallDown: 0.25, dropUp: 0.06, stallUp: 0.1, upAfter: 4, maxUpAfter: 32, probeWindows: 2, minFrames: 6 };

export type LadderMove = "down" | "up" | "stay";

export class Ladder {
  private r = TOP;
  private clean = 0;
  /** Bad windows in a row on the bottom rung (FP-2), the number that earns a blind try upwards, and whether the last try was one. */
  private stuck = 0;
  private stuckWait: number;
  private blind = false;
  private wait: number;
  /** Windows since the last try upwards (Infinity: none pending). */
  private sinceUp = Infinity;
  /** The first window after a change is skipped: the new source is still priming. */
  private settle = false;
  readonly opts: LadderOptions;
  downs = 0;
  ups = 0;

  constructor(opts: Partial<LadderOptions> = {}, start = TOP) {
    this.opts = { ...LADDER_DEFAULTS, ...opts };
    this.wait = this.opts.upAfter;
    this.stuckWait = this.opts.upAfter;
    this.r = clamp(start);
  }

  get rung(): number { return this.r; }
  get spec(): RungSpec { return RUNGS[this.r]!; }
  /** Clean windows currently needed before the next try upwards. */
  get upAfter(): number { return this.wait; }
  /** Bad windows on the bottom rung currently needed before a blind try upwards. */
  get stuckAfter(): number { return this.stuckWait; }

  /**
   * Feed one window; returns what the ladder did. `canHelp` false = no rung below `full` makes this playback lighter (PH-01: no lighter copy, no
   * strip, and a smaller picture costs MORE than the decoded one on this upload path): the ladder then stays on `full`, and goes straight back to
   * it from a lower rung, because those rungs would only add work.
   */
  observe(w: LadderWindow, canHelp = true): LadderMove {
    if (!canHelp) {
      this.clean = 0;
      this.stuck = 0;
      this.sinceUp = Infinity;
      if (this.r === TOP) return "stay";
      this.r = TOP;
      this.ups++;
      this.settle = true;
      return "up";
    }
    const due = w.presented + w.dropped;
    if (due < this.opts.minFrames) return "stay";
    if (this.settle) { this.settle = false; return "stay"; }
    const drop = Math.max(0, w.dropped - (w.yielded ?? 0)) / due;
    const stall = w.layerDraws > 0 ? w.stalls / w.layerDraws : 0;
    const bad = drop > this.opts.dropDown || stall > this.opts.stallDown;
    const good = drop < this.opts.dropUp && stall < this.opts.stallUp;
    if (this.sinceUp !== Infinity) this.sinceUp++;
    if (bad) {
      this.clean = 0;
      // The last try upwards did not hold: wait twice as long before the next one of that kind. A blind try from the bottom (below) has
      // its own wait, so failed blind tries never slow the climb once windows are clean again.
      if (this.sinceUp <= this.opts.probeWindows) {
        if (this.blind) this.stuckWait = Math.min(this.opts.maxUpAfter, this.stuckWait * 2);
        else this.wait = Math.min(this.opts.maxUpAfter, this.wait * 2);
      }
      this.sinceUp = Infinity;
      if (this.r >= BOTTOM) {
        // FP-2: bad at the bottom too, so the lighter rungs are not what helps (on a slow phone the complete copy itself decodes late, and
        // "light" then has no strip picture to show). Bad windows here used to reset the count for good and the ladder never left "light";
        // now `wait` of them earn a try upwards like clean ones, with the same doubling when it does not hold.
        if (++this.stuck < this.stuckWait) return "stay";
        return this.stepUp(true);
      }
      this.r++;
      this.downs++;
      this.stuck = 0;
      this.settle = true;
      return "down";
    }
    this.stuck = 0;
    if (!good) return "stay";
    this.clean++;
    // A try that held for longer than the probe: the device is fine here, the wait starts over from the default.
    if (this.sinceUp !== Infinity && this.sinceUp > this.opts.probeWindows) { this.sinceUp = Infinity; this.wait = this.opts.upAfter; this.stuckWait = this.opts.upAfter; }
    if (this.r > TOP && this.clean >= this.wait) return this.stepUp(false);
    return "stay";
  }

  private stepUp(blind: boolean): LadderMove {
    this.blind = blind;
    this.r--;
    this.ups++;
    this.clean = 0;
    this.stuck = 0;
    this.sinceUp = 0;
    this.settle = true;
    return "up";
  }

  /**
   * The work got lighter by itself (a clip's lighter copy is now complete, W3-3): the rungs below "proxy" were only there to cope with the heavy
   * original, so go straight back to "proxy" (with a complete copy it reads the same pictures as "full") and let the normal rule try "full" after
   * the usual wait. Treated as a try upwards: a bad window right after steps down again and doubles the wait.
   */
  relief(): LadderMove {
    this.wait = this.opts.upAfter;
    this.clean = 0;
    this.stuck = 0;
    if (this.r <= 1) return "stay";
    this.r = 1;
    this.ups++;
    this.sinceUp = 0;
    this.settle = true;
    return "up";
  }
}

const clamp = (r: number): number => Math.max(TOP, Math.min(BOTTOM, Math.round(r)));

/**
 * The size to hand a picture of `w` x `h` to the compositor at rung `spec`, given the canvas's long edge: `undefined` = as decoded (rung scale 1, or
 * the picture is small enough already). Keeps the aspect, even sizes, never upscales.
 */
export function shrinkTo(spec: RungSpec, w: number, h: number, canvasLong: number): { width: number; height: number } | undefined {
  if (spec.scale >= 1) return undefined;
  const target = Math.max(160, Math.round(canvasLong * spec.scale));
  const long = Math.max(w, h);
  if (long <= target * 1.25) return undefined; // not worth a resample
  const k = target / long;
  return { width: Math.max(2, Math.round((w * k) / 2) * 2), height: Math.max(2, Math.round((h * k) / 2) * 2) };
}
