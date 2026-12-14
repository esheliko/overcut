/**
 * The preview player (M1-033). Audio is the master clock: timeline position = anchor + (audio clock - anchor time) * rate, so video
 * can only be late or skipped, never drift. Each frame the player asks the engine what is visible (`evaluate`), takes the decoded
 * frame of every layer from its sequential decode feed (one decoder run per clip, prefetching within a byte budget), and hands
 * the layers to the compositor. A frame that cannot be ready in time is skipped, never waited for.
 * Everything platform-specific (clock, audio output, renderer, media) is injected, so the logic runs under fake clocks in unit tests.
 */
import { ClipStretchCache, toStereo, needsClipProcessing, layerOf, syntheticLayerOf, ReverseReader, reverseChunk, type ReverseStats, type AudioSegment, type DecodedFrame, type FrameDescription, type FrameStream, type LayerSource, type MediaHandle, type Stretcher, type Denoiser, type FxProcessor, type DuckSpan } from "@app/engine-client";
import { limit, mixSegment, mixStretched, sampleAtTicks, sourceSamplesFor, trackPeakSlot, type TrackPeaks } from "./audioMix";
import type { RenderLayer, Renderer } from "./renderer";
import { FrameCache, type Thumb } from "./scrubCache";
import { AudibleLog, samplesToTicks } from "./drift";
import { memoryCaps, registerMemoryClient } from "../memory";
import { Ladder, RUNGS, shrinkTo, type LadderOptions, type RungSpec } from "./ladder";
import { frameAtTicks, frameStartTicks, positionAt, prefetchFrames, shuttle, TICKS_PER_SECOND, type Anchor, type Rate } from "./timing";

export interface Clock { now(): number }

export interface AudioOut {
  readonly sampleRate: number;
  /** The clock audio is played against (seconds). */
  readonly clock: Clock;
  /**
   * Play stereo samples starting at clock time `when`. Returns false if the output is not running. `tracks`: the chunk's per-track peaks
   * (`audioMix.ts`) for the mixer's meters; block 0 starts at clock time `tracks.at` (the chunk's start, before any late head was trimmed).
   */
  schedule(left: Float32Array, right: Float32Array, when: number, tracks?: { peaks: TrackPeaks; at: number }): void;
  /** Stop everything scheduled and not yet heard. */
  stop(): void;
  /**
   * Cancel every chunk scheduled to start at or after clock time `from` (an edit while playing: the player schedules the new sound from there).
   * Optional: without it the new sound starts after what is already scheduled.
   */
  cut?(from: number): void;
  /** Start the output (a user gesture is on the stack). Resolves true when running. */
  resume(): Promise<boolean>;
}

export interface PlayerDeps {
  rate: Rate;
  sequence: string;
  size: { width: number; height: number };
  /** Timeline length in ticks. */
  endTicks: number;
  evaluate(ticks: number, audioSamples: number): Promise<FrameDescription>;
  /** Pitch-keeping stretch for clips whose speed is not 1 (the wasm `stretch_audio`); without it they are resampled (pitch shifts). */
  stretch?: Stretcher;
  /** Noise reduction for clips that have some (the wasm `denoise_audio`, in this worker); without it they play as recorded. */
  denoise?: Denoiser;
  /** Sound presets of clips and tracks (the wasm `audio_fx`, in this worker; M3 T2-03); without it they play plain. */
  fx?: FxProcessor;
  media(id: string): MediaHandle | undefined;
  /** A title (M3 T1-03, `layer.text`) as a compositor layer, drawn in its place in the stack; undefined = nothing to draw yet. Synchronous (bitmaps are cached). */
  text?(layer: FrameDescription["layers"][number]): RenderLayer | undefined;
  renderer: Renderer;
  /** Audio output; without it the player runs against `fallbackClock` and is silent. */
  audio?: AudioOut;
  fallbackClock: Clock;
  /** Called whenever the playhead frame changes (each presented frame while playing). */
  onFrame(frame: number): void;
  onState?(playing: boolean, rate: number): void;
  /** Called with a plain message when something cannot be shown (decoder fault). */
  onError?(message: string): void;
  /** Schedule the next presentation tick (requestAnimationFrame). Returns a cancel function. */
  raf(cb: () => void): () => void;
  /** Bytes of decoded frames each clip may hold ahead of the playhead (also the budget of the paused-playhead frame cache). */
  prefetchBytes?: number;
  /** How a decoded frame becomes compositor pixels (the device's chosen upload path, `uploadPath.ts`). `slot` = layer number, for reusable buffers. Default: the frame itself / its RGBA bytes. */
  upload?(frame: DecodedFrame, slot: number): LayerSource | Promise<LayerSource>;
  /** The timeline's filmstrip thumbnail nearest to `seconds` of media `media` (upright), used as a stand-in when nothing decoded is near. */
  standIn?(media: string, seconds: number): Thumb<ImageBitmap> | undefined;
  /**
   * The scrub strip's small picture of source frame `index` of `media` (coded orientation; the player applies the clip's display rotation), when one is built.
   * Shown at once while the exact frame decodes, then replaced. The player closes the bitmap.
   */
  strip?(media: string, index: number): Promise<{ bitmap: ImageBitmap; width: number; height: number; index: number } | undefined>;
  /** An exact (uncached) seek of `media` took `ms`: the measured seek times the strip rule uses. */
  onSeek?(media: string, ms: number): void;
  /**
   * Quality ladder (`ladder.ts`): while playing, step to lighter pictures when frames drop and back up when it is clean again. Off when absent.
   * Audio is never on the ladder.
   */
  ladder?: Partial<LadderOptions>;
  /** The handle to PLAY `media` from at rung `spec` (e.g. the lighter copy's finished segments while it is being made); default `media(id)`. */
  playMedia?(id: string, spec: RungSpec): MediaHandle | undefined;
  /** The preview canvas's long edge in pixels (the ladder's picture scale is a fraction of it). */
  canvasLong?(): number;
  /** The picture of source frame `index` of `media` is on screen (playhead): background work (the lighter copy) goes on from there. */
  onPicture?(media: string, index: number): void;
  /** The ladder moved (for the indicator). */
  onRung?(rung: number, spec: RungSpec): void;
  /**
   * Whether handing the compositor a smaller picture saves work on this device (ladder rungs `half` / `light`). True on the CPU upload path (the
   * pixels are copied, so fewer is cheaper). False when the decoded frame goes to the GPU as it is: resizing it first is an extra copy, on Android
   * phones a GPU readback per frame, so it costs more than the full picture (PH-01). Default true.
   */
  scaledPicturesHelp?(): boolean;
  /** Whether the scrub strip has pictures of `media` (rung `light` shows them for late pictures). Default: unknown, assumed yes. */
  hasStrip?(media: string): boolean;
  /**
   * The decoder of `media` could not keep up with playback on this device (half-second windows where most pictures were late, and no lighter rung
   * to go to): a lighter copy should be made, whatever its resolution (proxy by measured decode cost, PH-01).
   */
  onSlowDecode?(media: string): void;
}

export interface PlayerStats {
  /** Frames drawn. */
  presented: number;
  /** Sequence frames skipped because the clock moved on before they could be drawn. */
  dropped: number;
  /** Draws where a layer's decoded frame was not ready and the previous one was held. */
  stalls: number;
  /** Worst lateness of a presented frame (ms) against its due time. */
  maxLateMs: number;
  /** Lateness of each presented frame (ms), for percentiles. */
  late: number[];
  /** Latency of each scrub / step (ms): request to pixels. */
  scrubMs: number[];
  /** Presented frame timestamps (clock seconds), for fps. */
  times: number[];
  /** Audio chunks that had to be trimmed because the clock had moved on. */
  audioTrimmed: number;
  /**
   * A/V drift samples (ADR 0017, the S11 method): for each presented frame, the timeline time of the sound audible at that moment (from the chunks
   * actually scheduled) minus the timeline time of the picture on screen (the decoded frame's pts mapped through its clip). Ticks; `drift.ts` reports
   * max and p99 in frames. Only while playing forward with audio output; kept to the last `DRIFT_KEEP` samples.
   */
  drift: number[];
  /** `[frame, audio-clock position in ticks]` when each presented frame's draw completed (A/V alignment checks). */
  marks: [number, number][];
  /** Scrub / step: ms from the request to the first visible update (a stand-in, or the exact frame when it was cached). Target < 16. `scrubMs` is the time to the exact frame. */
  firstUpdateMs: number[];
  /** Scrub draws that showed a stand-in first (nearest cached frame or thumbnail), and how many of those were thumbnails. */
  standIns: number;
  thumbStandIns: number;
  /** How far (frames) each first-picture stand-in was from the frame asked for: 0 = exact. Shows what the strip buys over thumbnails (test and measurement). */
  standInOff: number[];
  /** Scrub draws whose first picture was a scrub-strip frame (exact to within half the strip's stride). */
  stripStandIns: number;
  /** Scrub draws whose exact frame was already in the cache (frame step, small scrub, after decode-ahead). */
  cacheHits: number;
  /**
   * Holes in the sound while playing: a chunk scheduled after its start time had passed (also in `audioTrimmed`), a chunk that does not start where
   * the previous one ended, or the sound stopped and restarted while playing on at normal speed. Must stay 0.
   */
  audioUnderruns: number;
  /** Edits while playing whose new sound replaced the scheduled one at a chunk boundary (the audio clock never stops), and how many of those changed the sound there (crossfaded). */
  audioSwaps: number;
  audioCrossfades: number;
  /** Frames not drawn so the audio could be prepared in time (video gives way to audio). Also counted in `dropped`. */
  yieldedToAudio: number;
  /** Layer draws while playing (stalls are a share of these). */
  layerDraws: number;
  /** Pictures resized before the compositor (ladder rungs `half` / `light`): extra work per frame, only worth it where `scaledPicturesHelp`. */
  scaledPictures: number;
  /** Late layers shown with the scrub strip's small picture instead of holding the old one (ladder rung "light"). */
  lightPictures: number;
  /** Quality ladder: current rung (0 = full), its name, how often it stepped down / up. */
  ladder: { rung: number; name: string; downs: number; ups: number; upAfter: number };
  /** `[frame, rung]` at every ladder move. */
  rungs: [number, number][];
}

const CHUNK_SECONDS = 0.2;
/** One mixed chunk and its per-track peaks (the mixer's meters). */
type MixedChunk = { left: Float32Array; right: Float32Array; peaks?: TrackPeaks };
const AHEAD_SECONDS = 0.8;
/** Time between starting the clock and the first audio sample, so the first chunk is ready. */
const START_LEAD = 0.06;
/** Drift samples kept (about 9 minutes at 30 fps); older halves are dropped. */
const DRIFT_KEEP = 16_384;
/** Below this much sound scheduled ahead (seconds), the next video frame is skipped so the audio loop can run. */
const AUDIO_LOW_SECONDS = 0.25;
/** An edit while playing replaces the sound from the first chunk boundary at least this far ahead of the clock (time to mix it and to reach the output). */
const SWAP_LEAD = 0.15;
/** ...and only if that boundary is still this far ahead once the new chunk is mixed; otherwise the next boundary (the old sound plays on meanwhile). */
const SWAP_SAFE = 0.08;
/** Crossfade where the new sound replaces the old one (samples, 5 ms at 48 kHz): no click where an edit changed the sound at the playhead. */
const FADE_SAMPLES = 240;

/** Source ticks where frame `index` of `media` starts (from its fps; only used for the drift sample of a strip picture). */
function frameStartTicksOf(media: MediaHandle, index: number): number {
  const fps = media.info.video?.fps;
  return fps && fps.num > 0 ? Math.round((index * TICKS_PER_SECOND * fps.den) / fps.num) : 0;
}

interface Feed {
  clip: string;
  media: MediaHandle;
  stream: FrameStream | undefined;
  queue: DecodedFrame[];
  current: DecodedFrame | undefined;
  filling: boolean;
  closed: boolean;
  max: number;
  failed: boolean;
  /** When the last frame was taken from the decoder (test pacing only, see `Player.decodePace`). */
  pacedAt?: number;
}

export class Player {
  readonly stats: PlayerStats = { presented: 0, dropped: 0, stalls: 0, maxLateMs: 0, late: [], scrubMs: [], times: [], audioTrimmed: 0, drift: [], marks: [], firstUpdateMs: [], standIns: 0, thumbStandIns: 0, stripStandIns: 0, standInOff: [], cacheHits: 0,
    audioUnderruns: 0, audioSwaps: 0, audioCrossfades: 0, yieldedToAudio: 0, layerDraws: 0, scaledPictures: 0, lightPictures: 0, ladder: { rung: 0, name: "full", downs: 0, ups: 0, upAfter: 0 }, rungs: [] };
  private cache: FrameCache<DecodedFrame>;
  private warmToken = 0;
  /** The frame the last decode-ahead look started from (playing). */
  private warmedAt = -Infinity;
  private warmStreams = new Set<FrameStream>();
  private frameNo = 0;
  private playing = false;
  private rate = 0;
  private anchor: Anchor = { ticks: 0, at: 0, rate: 0 };
  /** False between `play()` starting and its clock anchor being set: `position()` is the frame the run starts from until then. */
  private anchored = false;
  private clock: Clock;
  private cancelRaf: (() => void) | undefined;
  private feeds = new Map<string, Feed>();
  /** Backward readers and freeze holds per clip (T2-04). */
  private backs = new Map<string, ReverseReader>();
  /** Stats of the last readers closed (at most 8), so a test can read them after pausing. */
  private backsDone: ReverseStats[] = [];
  private presentedFrame = -1;
  private busy = false;
  private audioToken = 0;
  private audioPos = 0; // ticks of the next audio sample to schedule
  private audioWhen = 0;
  /** Samples scheduled since the anchor: `audioWhen` and `audioPos` are computed from it, never accumulated (no float drift over hours). */
  private audioSent = 0;
  /** An edit landed while playing: the audio loop re-mixes from the next chunk boundary and replaces what is scheduled after it. */
  private swapPending = false;
  /** The first `FADE_SAMPLES` of each recently scheduled chunk (by chunk number), to crossfade from when an edit replaces it. */
  private heads = new Map<number, { left: Float32Array; right: Float32Array }>();
  /** Clock time where the last scheduled chunk ends (hole detection). */
  private scheduledEnd: number | undefined;
  /** An edit while playing: redraw the current frame even if the frame number has not moved; `feedsStale`: reopen the decode feeds first (the source changed). */
  private redraw = false;
  private feedsStale = false;
  /** What was scheduled when (for the drift samples). */
  private readonly audible = new AudibleLog();
  /** Picture-to-timeline offset of the first layer drawn last (`pts - source_time`, ticks), for the drift sample. */
  private pictureOffset: number | undefined;
  private scrubTarget: { frame: number; t0: number } | undefined;
  private scrubbing = false;
  private disposed = false;
  private lastActive = 0;
  private readonly ladder: Ladder | undefined;
  /** Counters at the start of the current ladder window, and when it started (clock seconds). */
  private win = { at: 0, presented: 0, dropped: 0, stalls: 0, layerDraws: 0, yielded: 0 };
  /** Media whose pictures were drawn from a decode feed in the last draw (what the ladder could make lighter). */
  private drawnMedia = new Set<string>();
  /** Bad windows in a row (most pictures late) with nothing lighter to go to, per media, and media already reported as slow to decode. */
  private slowWindows = new Map<string, number>();
  private reportedSlow = new Set<string>();
  /** Bitmaps made for this draw (scaled pictures, light pictures): closed after the compositor took them. */
  private temp: ImageBitmap[] = [];
  /**
   * Test hook (`decode-pace` RPC, smoke only): the decoder hands over at most one frame per this many ms, so a test can make "the device cannot
   * decode this in time" happen on any machine instead of relying on the CI runner being slow (proxies.spec.ts, the quality ladder). 0 = off.
   */
  private decodePaceMs = 0;

  constructor(private d: PlayerDeps) {
    this.clock = d.fallbackClock;
    this.cache = new FrameCache<DecodedFrame>(d.prefetchBytes ?? memoryCaps().frameBytes, memoryCaps().frameCount, (f) => (f.kind === "cpu" ? f.rgba.byteLength : f.width * f.height * 4));
    this.offMemory = registerMemoryClient({
      name: "scrub-frames",
      apply: (caps) => this.cache.setBudget(d.prefetchBytes ?? caps.frameBytes, caps.frameCount),
      shed: (_level, keep) => { this.cache.shed(keep); this.closeIdleDecoders(); },
    });
    if (d.ladder) {
      this.ladder = new Ladder(d.ladder);
      this.stats.ladder.upAfter = this.ladder.upAfter;
    }
  }

  /** Test hook: pace every decoder to at most one frame per `ms` (0 = off). See `decodePaceMs`. */
  setDecodePace(ms: number): void { this.decodePaceMs = Math.max(0, ms); }

  /** The rung pictures are played at now (full when the ladder is off). */
  get rung(): RungSpec { return this.ladder?.spec ?? RUNGS[0]!; }

  /** The handle a layer plays from at the current rung. */
  private playing_(id: string): MediaHandle | undefined {
    return this.d.playMedia?.(id, this.rung) ?? this.d.media(id);
  }

  /** Every half second of forward playback: one ladder window. */
  private ladderTick(): void {
    const l = this.ladder;
    if (!l || this.rate !== 1) return;
    const now = this.d.fallbackClock.now();
    if (now - this.win.at < 0.5) return;
    const s = this.stats;
    const w = { presented: s.presented - this.win.presented, dropped: s.dropped - this.win.dropped, stalls: s.stalls - this.win.stalls, layerDraws: s.layerDraws - this.win.layerDraws, yielded: s.yieldedToAudio - this.win.yielded };
    const canHelp = this.lighterRungHelps();
    this.noteSlowDecode(w);
    const move = l.observe(w, canHelp);
    this.resetWindow(now);
    if (move === "stay") return;
    s.ladder = { rung: l.rung, name: l.spec.name, downs: l.downs, ups: l.ups, upAfter: l.upAfter };
    s.rungs.push([this.frameNo, l.rung]);
    this.d.onRung?.(l.rung, l.spec);
  }

  private resetWindow(now = this.d.fallbackClock.now()): void {
    const s = this.stats;
    this.win = { at: now, presented: s.presented, dropped: s.dropped, stalls: s.stalls, layerDraws: s.layerDraws, yielded: s.yieldedToAudio };
  }

  /**
   * PH-01: would any rung below `full` make the pictures on screen lighter? Only if a drawn clip has a lighter source than `full` plays (the lighter
   * copy's finished segments), a smaller picture saves work on this upload path, or rung `light` has strip pictures to show. Otherwise the lower
   * rungs only add a resize per frame, and the ladder stays on `full`. Nothing drawn yet: unknown, assumed yes.
   */
  private lighterRungHelps(): boolean {
    if (this.drawnMedia.size === 0) return true;
    if (this.d.scaledPicturesHelp?.() ?? true) return true;
    for (const id of this.drawnMedia) {
      if (this.d.playMedia && this.d.playMedia(id, RUNGS[1]!) !== this.d.playMedia(id, RUNGS[0]!)) return true;
      if (this.d.hasStrip?.(id) ?? true) return true;
    }
    return false;
  }

  /**
   * Windows where most layer draws were late (the decoder did not keep up): after 4 in a row, each media drawn that has no lighter source to play
   * from is reported once (`onSlowDecode`). Lighter pictures and strip pictures hide late pictures; only a lighter copy makes the decode itself cheaper.
   */
  private noteSlowDecode(w: { stalls: number; layerDraws: number; presented: number; dropped: number }): void {
    if (!this.d.onSlowDecode || w.presented + w.dropped < 6 || w.layerDraws === 0) return;
    const bad = w.stalls / w.layerDraws > 0.5;
    for (const id of this.drawnMedia) {
      const lighter = !!this.d.playMedia && this.d.playMedia(id, RUNGS[1]!) !== this.d.playMedia(id, RUNGS[0]!);
      const n = bad && !lighter ? (this.slowWindows.get(id) ?? 0) + 1 : 0;
      this.slowWindows.set(id, n);
      if (n >= 4 && !this.reportedSlow.has(id)) { this.reportedSlow.add(id); this.d.onSlowDecode(id); }
    }
  }

  /** A clip's source got lighter (its lighter copy is complete): the ladder goes back up at once instead of waiting out its hysteresis (W3-3). */
  relieve(): void {
    const l = this.ladder;
    if (!l || l.relief() === "stay") return;
    this.resetWindow();
    const s = this.stats;
    s.ladder = { rung: l.rung, name: l.spec.name, downs: l.downs, ups: l.ups, upAfter: l.upAfter };
    s.rungs.push([this.frameNo, l.rung]);
    this.d.onRung?.(l.rung, l.spec);
  }

  /** A media item left the project: its cached frames go. */
  dropMedia(id: string): void { this.cache.dropMedia(id); }

  /** Cached paused-playhead frames (test and measurement). */
  get cached(): number { return this.cache.size; }
  /** Playback decoders currently open (memory report). */
  get openFeeds(): number { return this.feeds.size + this.backs.size + this.warmStreams.size; }
  /** Bytes of decoded frames held for scrubbing (memory policy, `rpc memory`). */
  get cachedBytes(): number { return this.cache.usedBytes; }

  get frame(): number { return this.frameNo; }
  get isPlaying(): boolean { return this.playing; }

  /** True when nobody is playing or scrubbing and nothing happened for 400 ms: background work (the scrub strip) may run. */
  /** Why `isIdle` is false, for the device report. */
  idleState(): string { return `playing=${this.playing} scrubbing=${this.scrubbing} target=${!!this.scrubTarget} quietMs=${Math.round(performance.now() - this.lastActive)}`; }
  isIdle(): boolean { return !this.playing && !this.scrubbing && !this.scrubTarget && performance.now() - this.lastActive > 400; }
  get speed(): number { return this.rate; }
  get endFrame(): number { return Math.ceil((this.d.endTicks * this.d.rate.num) / (TICKS_PER_SECOND * this.d.rate.den)); }

  /**
   * The project changed under the player (edit, undo, import, a media file became readable): take the new rate, size, length or sequence,
   * drop every decode feed (clips may have moved or been trimmed) and redraw the frame the playhead is on, clamped to the new end.
   * Playback that was running carries on from the same frame (re-anchored on the new timeline). No restart, no new player. At normal speed
   * forward nothing stops at all: the sound is swapped at a chunk boundary (PV-06, docs/features/preview.md "Editing while playing").
   */
  reconfigure(patch: Partial<Pick<PlayerDeps, "rate" | "size" | "endTicks" | "sequence">>): void {
    if (this.disposed) return;
    // Playing forward at normal speed through an edit (PV-06): nothing stops. The clock and its anchor stay, the frame on screen is redrawn from the
    // new project at the next tick, and the audio loop swaps in the new sound at the next chunk boundary (`swapAudio`). Only a new frame rate or
    // sequence (not an edit) restarts.
    const sameRate = !patch.rate || (patch.rate.num === this.d.rate.num && patch.rate.den === this.d.rate.den);
    if (this.playing && this.anchored && this.rate === 1 && sameRate && (patch.sequence === undefined || patch.sequence === this.d.sequence)) {
      this.d = { ...this.d, ...patch };
      if (Object.keys(patch).length === 0) this.feedsStale = true; // a source changed (media added, removed or swapped for its proxy)
      this.redraw = true;
      if (this.d.audio) this.swapPending = true;
      return;
    }
    const resume = this.playing ? this.rate : 0;
    if (this.playing) this.pause();
    const at = this.frameNo;
    this.d = { ...this.d, ...patch };
    this.closeFeeds();
    this.seek(at);
    if (resume !== 0 && this.frameNo < this.endFrame) void this.play(resume);
  }

  /** Jump to `frame` and draw it (paused). Latest call wins: scrubbing never queues stale work. */
  seek(frame: number, t0 = performance.now()): void {
    const f = Math.min(this.endFrame, Math.max(0, Math.floor(frame)));
    this.lastActive = performance.now();
    if (this.playing) this.pause();
    this.frameNo = f;
    this.cancelWarm();
    this.scrubTarget = { frame: f, t0 };
    if (!this.scrubbing) void this.scrubLoop();
  }

  step(delta: number): void { this.seek(this.frameNo + delta); }

  /** Normal-speed play (or pause when playing). */
  toggle(): void {
    if (this.playing) this.pause();
    else void this.play(1);
  }

  /** J/K/L. */
  key(k: "J" | "K" | "L"): void {
    if (k === "K") { this.pause(); return; }
    const next = shuttle(this.playing ? this.rate : 0, k);
    void this.play(next);
  }

  async play(rate = 1): Promise<void> {
    if (this.disposed) return;
    this.lastActive = performance.now();
    if (this.frameNo >= this.endFrame && rate > 0) this.frameNo = 0;
    if (this.frameNo <= 0 && rate < 0) this.frameNo = this.endFrame;
    const wasPlaying = this.playing;
    // Stopping the sound and starting it again while playing on at normal speed is a hole, whatever caused it: counted, never hidden.
    if (wasPlaying && this.rate === 1 && rate === 1 && this.d.audio) this.stats.audioUnderruns++;
    this.cancelWarm();
    this.warmedAt = -Infinity;
    const gen = ++this.audioToken;
    this.rate = rate;
    this.playing = true;
    this.d.onState?.(true, rate);
    // Pick the clock for this run: the audio clock when the output starts, else the fallback.
    if (!wasPlaying) {
      this.clock = this.d.fallbackClock;
      if (this.d.audio && (await this.d.audio.resume())) this.clock = this.d.audio.clock;
      if (gen !== this.audioToken || !this.playing) return;
    }
    // Bring the first frame up (and the feeds' first frames) before the clock starts, so playback begins without a stall.
    if (!wasPlaying || rate < 0) await this.draw(this.frameNo, true);
    if (gen !== this.audioToken || !this.playing) return;
    const startTicks = Math.min(this.d.endTicks, frameStartTicks(this.frameNo, this.d.rate));
    const lead = rate === 1 && this.d.audio ? START_LEAD : 0;
    const ticks = wasPlaying ? this.position() : startTicks;
    // The first sound is mixed BEFORE the clock starts, so it can never be late (a late first chunk is a cut at the start of every play).
    const firstChunk = rate === 1 && this.d.audio ? await this.mixChunk(ticks, 0).catch(() => undefined) : undefined;
    if (gen !== this.audioToken || !this.playing) return;
    this.anchor = { ticks, at: this.clock.now() + lead, rate };
    this.anchored = true;
    this.presentedFrame = frameAtTicks(ticks, this.d.rate);
    this.resetWindow();
    this.d.audio?.stop();
    if (rate === 1 && this.d.audio) {
      this.audioPos = ticks;
      this.audioWhen = this.anchor.at;
      this.audioSent = 0;
      this.audible.clear();
      this.heads.clear();
      this.scheduledEnd = undefined;
      this.swapPending = false;
      void this.audioLoop(gen, firstChunk);
    }
    this.cancelRaf?.();
    this.cancelRaf = this.d.raf(this.tick);
  }

  pause(): void {
    this.lastActive = performance.now();
    if (!this.playing) return;
    const end = this.position();
    this.playing = false;
    this.rate = 0;
    this.anchored = false;
    this.swapPending = false;
    this.redraw = false;
    this.feedsStale = false;
    this.audioToken++;
    this.d.audio?.stop();
    this.cancelRaf?.();
    this.cancelRaf = undefined;
    this.frameNo = Math.min(this.endFrame, frameAtTicks(end, this.d.rate));
    this.closeFeeds();
    this.d.onState?.(false, 0);
    this.d.onFrame(this.frameNo);
    // Show exactly the frame the playhead stopped on.
    this.scrubTarget = { frame: this.frameNo, t0: performance.now() };
    if (!this.scrubbing) void this.scrubLoop();
  }

  /** Timeline position now, in ticks. */
  position(): number {
    if (!this.playing || !this.anchored) return frameStartTicks(this.frameNo, this.d.rate);
    // During the start lead (the clock starts a few ms after the anchor is set) the position holds at the start: running back before it drew an
    // earlier frame, which restarted the decode feeds and left the first ~0.3 s of every play without pictures.
    const now = this.clock.now();
    return now < this.anchor.at ? this.anchor.ticks : positionAt(this.anchor, now, this.d.endTicks);
  }

  private offMemory: (() => void) | undefined;

  /**
   * Memory pressure (hidden page, failed allocation): while paused and not scrubbing, close the decoders held for playback (feeds, reverse readers,
   * warm-up streams). They reopen from the nearest keyframe the next time they are needed; a paused picture already drawn stays. Never while playing.
   */
  closeIdleDecoders(): void {
    if (this.disposed || this.playing || this.scrubbing || this.scrubTarget) return;
    this.cancelWarm();
    this.closeFeeds();
  }

  dispose(): void {
    this.offMemory?.();
    this.disposed = true;
    this.pause();
    this.cancelWarm();
    this.closeFeeds();
    this.cache.clear();
    this.d.renderer.dispose();
  }

  // --- presentation -----------------------------------------------------------------------------------------------

  private tick = (): void => {
    if (!this.playing || this.disposed) return;
    const pos = this.position();
    const end = this.anchor.rate > 0 ? pos >= this.d.endTicks : pos <= 0;
    const want = Math.min(this.endFrame, frameAtTicks(pos, this.d.rate));
    this.ladderTick();
    // Video gives way to audio: when the sound scheduled ahead is about to run out, this frame is not drawn (counted as dropped) so the audio
    // loop gets the thread. Never the other way round.
    const starving = this.anchor.rate === 1 && !!this.d.audio && this.audioWhen - this.clock.now() < AUDIO_LOW_SECONDS && this.audioWhen > this.anchor.at;
    const fresh = want !== this.presentedFrame || this.redraw;
    if (fresh && !this.busy && starving) { this.stats.yieldedToAudio++; }
    else if (fresh && !this.busy) void this.advance(want, pos);
    if (end && !this.busy) {
      this.frameNo = want;
      this.pause();
      return;
    }
    this.cancelRaf = this.d.raf(this.tick);
  };

  private async advance(want: number, pos: number): Promise<void> {
    this.busy = true;
    const gen = this.audioToken;
    // After an edit: reopen the feeds if the source changed (no draw is in flight here), and bring up any feed that restarted (a moved clip).
    const first = this.redraw;
    this.redraw = false;
    if (this.feedsStale) { this.feedsStale = false; this.closeFeeds(); }
    try {
      // An edit redraws the frame already on screen: new pixels, but not a new frame (not counted as presented or late).
      const repeat = want === this.presentedFrame;
      const skipped = Math.abs(want - this.presentedFrame) - 1;
      if (skipped > 0) this.stats.dropped += skipped;
      this.presentedFrame = want;
      const due = frameStartTicks(want, this.d.rate);
      await this.draw(Math.min(want, Math.max(0, this.endFrame - 1)), first);
      if (gen !== this.audioToken || repeat) return;
      // Lateness: how far the audio clock is past this frame's due time when its pixels are on screen.
      const nowTicks = positionAt(this.anchor, this.clock.now(), Number.MAX_SAFE_INTEGER);
      const lateMs = Math.max(0, ((this.anchor.rate >= 0 ? nowTicks - due : due - nowTicks) / TICKS_PER_SECOND) * 1000);
      this.stats.presented++;
      this.stats.late.push(lateMs);
      this.stats.marks.push([want, nowTicks]);
      const heard = this.anchor.rate === 1 ? this.audible.timelineAt(this.clock.now(), this.d.audio?.sampleRate ?? 48_000) : undefined;
      if (heard !== undefined && this.pictureOffset !== undefined) {
        if (this.stats.drift.length >= DRIFT_KEEP) this.stats.drift.splice(0, DRIFT_KEEP >> 1);
        this.stats.drift.push(heard - (due + this.pictureOffset));
      }
      this.stats.maxLateMs = Math.max(this.stats.maxLateMs, lateMs);
      this.stats.times.push(this.d.fallbackClock.now());
      this.frameNo = want;
      this.d.onFrame(want);
      if (want - this.warmedAt >= 12 || want < this.warmedAt) { this.warmedAt = want; void this.warm(want); }
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
      void pos;
    }
  }

  /**
   * Start decoding the clips that come into view in the next half second (a cut should not stall for a keyframe's worth of decode). Each feed is
   * opened at the first frame its clip shows inside that window (found by halving), not where the window ends: a feed opened a few frames into
   * the clip has no picture for the cut itself, so the first frames of a transition into it went missing on the first play.
   */
  private async warm(from: number): Promise<void> {
    if (this.rate <= 0) return;
    const ahead = Math.ceil((this.d.rate.num / this.d.rate.den) * 0.5);
    const last = Math.min(this.endFrame - 1, from + ahead);
    const at = (f: number) => this.d.evaluate(frameStartTicks(f, this.d.rate), 0).catch(() => undefined);
    const desc = await at(last);
    if (!desc || !this.playing) return;
    for (const l of desc.layers) {
      const media = this.playing_(l.media);
      if (!media?.info.video || l.reverse || l.freeze || this.feeds.has(l.clip)) continue;
      let lo = from;
      let hi = last;
      let source = l.source_time;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        const seen = (await at(mid))?.layers.find((m) => m.clip === l.clip);
        if (!this.playing) return;
        if (seen) { hi = mid; source = seen.source_time; } else lo = mid;
      }
      if (!this.feeds.has(l.clip)) this.feed(l.clip, media, media.frameIndexAt(source));
    }
  }

  /** Evaluate frame `f` and draw it. `first` brings every feed up at this frame (start of playback); otherwise feeds are only read. */
  private async draw(f: number, first: boolean): Promise<void> {
    const ticks = frameStartTicks(f, this.d.rate);
    const desc = await this.d.evaluate(ticks, 0);
    this.pictureOffset = undefined;
    const layers: RenderLayer[] = [];
    const held: DecodedFrame[] = [];
    const reverse = this.rate < 0;
    const spec = this.rung;
    this.drawnMedia.clear();
    try {
      for (const l of desc.layers) {
        if (l.text) { const g = this.d.text?.(l); if (g) layers.push(g); continue; } // a title: no media to decode
        const synthetic = syntheticLayerOf(l, this.d.size); // an adjustment layer or a nested clip (M4 T2-03): no media either
        if (synthetic) { layers.push(synthetic); continue; }
        // T2-04: a reversed clip under forward play (or a forward clip under reverse play) reads backwards: chunked decode + reverse cache.
        // A freeze frame holds one decoded picture. Both read the proxy when the ladder picked it (ADR 0016: short GOP, cheap run-ups).
        const backward = reverse !== !!l.reverse;
        const media = reverse && !backward ? this.d.media(l.media) : this.playing_(l.media) ?? this.d.media(l.media);
        if (!media?.info.video) continue;
        const idx = media.frameIndexAt(l.source_time);
        let frame: DecodedFrame | undefined;
        if (l.freeze || (backward && this.playing)) {
          // A clip's edge picture held through a transition (a freeze layer) while the clip's forward feed is open: the feed holds that picture
          // already. A backward reader instead dropped the feed and decoded the frame from its keyframe on the playback path: the preview stalled
          // ~0.3 s at the cut on the first play and skipped the start of the transition.
          const fwd = l.freeze && !reverse && this.playing ? this.feeds.get(l.clip) : undefined;
          if (fwd && !fwd.closed && fwd.media === media) frame = this.take(fwd, idx);
          frame ??= await this.backReader(l.clip, media, l.freeze ? 1 : undefined).frame(idx).catch(() => undefined);
          if (this.playing) this.stats.layerDraws++;
        } else if (reverse) {
          frame = await media.videoFrame(idx).catch(() => undefined);
          if (frame) held.push(frame);
        } else {
          const feed = this.feed(l.clip, media, idx);
          this.drawnMedia.add(l.media);
          if (first) await this.prime(feed, idx);
          if (f % 15 === 0) this.d.onPicture?.(l.media, idx);
          const stalls = this.stats.stalls;
          frame = this.take(feed, idx);
          if (this.playing) this.stats.layerDraws++;
          // Rung "light": a late picture is replaced by the scrub strip's small picture of the right frame (when one is built), not held.
          if (spec.light && this.playing && this.stats.stalls > stalls && this.d.strip) {
            const pic = await this.d.strip(l.media, idx).catch(() => undefined);
            if (pic) {
              this.temp.push(pic.bitmap);
              this.stats.lightPictures++;
              if (layers.length === 0) this.pictureOffset = frameStartTicksOf(media, pic.index) - l.source_time;
              layers.push(this.stripLayer(l, pic, media));
              continue;
            }
          }
        }
        if (!frame) continue;
        if (layers.length === 0) this.pictureOffset = frame.ptsTicks - l.source_time; // source ticks: equal to timeline ticks at speed 1
        layers.push(await this.layer(l, frame, media, layers.length, this.playing ? spec : undefined));
      }
      this.d.renderer.render(layers, this.d.size, desc.background);
    } finally {
      for (const h of held) h.release();
      for (const b of this.temp.splice(0)) b.close();
    }
  }

  private async layer(l: FrameDescription["layers"][number], frame: DecodedFrame, media: MediaHandle, slot: number, spec?: RungSpec): Promise<RenderLayer> {
    const v = media.info.video;
    const rotation = v?.rotation ?? 0;
    // A proxy frame is smaller than the original: the layer keeps the original's display size, so the picture lands exactly where the original would.
    const turned = rotation === 90 || rotation === 270;
    const displayOf = (w: number, h: number) => (v && (v.width !== w || v.height !== h) ? { width: turned ? v.height : v.width, height: turned ? v.width : v.height } : undefined);
    // Ladder rungs below "proxy": hand the compositor a smaller picture (the upload and the draw of a 4K frame are what a slow device cannot keep up with).
    const gpuFrame = frame.kind === "gpu" ? frame.frame : undefined;
    const small = spec && gpuFrame && (this.d.scaledPicturesHelp?.() ?? true) ? shrinkTo(spec, frame.width, frame.height, this.d.canvasLong?.() ?? 1920) : undefined;
    if (small && gpuFrame) {
      try {
        const bmp = await createImageBitmap(gpuFrame, { resizeWidth: small.width, resizeHeight: small.height, resizeQuality: "low" });
        this.temp.push(bmp);
        this.stats.scaledPictures++;
        return layerOf(l, { source: bmp, width: small.width, height: small.height, rotation, display: displayOf(small.width, small.height) }, this.d.size);
      } catch { /* this browser cannot scale a VideoFrame: draw it as decoded */ }
    }
    const source = this.d.upload ? await this.d.upload(frame, slot) : frame.kind === "gpu" ? frame.frame : { rgba: frame.rgba };
    return layerOf(l, { source, width: frame.width, height: frame.height, rotation, display: displayOf(frame.width, frame.height) }, this.d.size);
  }

  /** A scrub-strip picture as a layer (coded orientation, the clip's display rotation applies, display size kept). */
  private stripLayer(l: FrameDescription["layers"][number], p: { bitmap: ImageBitmap; width: number; height: number }, media: MediaHandle): RenderLayer {
    const v = media.info.video!;
    const turned = v.rotation === 90 || v.rotation === 270;
    return layerOf(l, { source: p.bitmap, width: p.width, height: p.height, rotation: v.rotation ?? 0, display: { width: turned ? v.height : v.width, height: turned ? v.width : v.height } }, this.d.size);
  }

  /** A filmstrip thumbnail as a layer: it is upright already (rotation 0) and small, so the layer's scale grows by display size / thumbnail size. */
  private thumbLayer(l: FrameDescription["layers"][number], t: Thumb<ImageBitmap>, media: MediaHandle): RenderLayer {
    const v = media.info.video!;
    const turned = v.rotation === 90 || v.rotation === 270;
    const display = { width: turned ? v.height : v.width, height: turned ? v.width : v.height };
    return layerOf(l, { source: t.bitmap, width: t.width, height: t.height, rotation: 0, display }, this.d.size);
  }

  // --- paused: scrub and step -------------------------------------------------------------------------------------

  private async scrubLoop(): Promise<void> {
    this.scrubbing = true;
    try {
      while (this.scrubTarget && !this.disposed) {
        const { frame, t0 } = this.scrubTarget;
        this.scrubTarget = undefined;
        this.d.onFrame(frame);
        try {
          await this.drawOne(frame, t0);
        } catch (e) {
          if ((e as { kind?: string }).kind !== "cancelled") this.fail(e);
        }
      }
    } finally {
      this.scrubbing = false;
      this.lastActive = performance.now();
    }
  }

  /**
   * One-shot draw (paused). Per layer: the exact frame from the cache if it is there; else a stand-in is drawn at once (the nearest cached frame of
   * that media, else the nearest filmstrip thumbnail) while the exact frame decodes (the handle cancels older requests: latest wins), then the exact
   * frame replaces it. `firstUpdateMs` = request to the first visible update, `scrubMs` = request to the exact frame. Export never sees stand-ins.
   */
  private async drawOne(f: number, t0: number): Promise<void> {
    const ticks = frameStartTicks(f, this.d.rate);
    const desc = await this.d.evaluate(ticks, 0);
    if (this.scrubTarget) return; // a newer target arrived while evaluating
    const pinned: DecodedFrame[] = [];
    const wants: { l: FrameDescription["layers"][number]; media: MediaHandle; idx: number; exact?: DecodedFrame; strip?: { bitmap: ImageBitmap; width: number; height: number; index: number } }[] = [];
    // Titles (M3 T1-03) keep their place in the stack: `slots` is the drawing order, a title or a picture to decode.
    const slots: ({ text: RenderLayer } | { want: (typeof wants)[number] })[] = [];
    try {
      for (const l of desc.layers) {
        if (l.text) { const g = this.d.text?.(l); if (g) slots.push({ text: g }); continue; }
        const synthetic = syntheticLayerOf(l, this.d.size);
        if (synthetic) { slots.push({ text: synthetic }); continue; }
        const media = this.d.media(l.media);
        if (!media?.info.video) continue;
        const idx = media.frameIndexAt(l.source_time);
        const exact = this.cache.get(l.media, idx);
        if (exact) pinned.push(exact);
        this.d.onPicture?.(l.media, idx);
        wants.push({ l, media, idx, exact });
        slots.push({ want: wants[wants.length - 1]! });
      }
      // The scrub strip's small picture of the exact frame index (a few ms) beats the nearest cached frame or thumbnail as the first picture.
      if (this.d.strip) {
        await Promise.all(wants.map(async (w) => { if (!w.exact) w.strip = await this.d.strip!(w.l.media, w.idx).catch(() => undefined); }));
      }
      const draw = async (allowStandIns: boolean): Promise<boolean> => {
        const layers: RenderLayer[] = [];
        let shown = false;
        for (const s of slots) {
          if ("text" in s) { layers.push(s.text); continue; }
          const w = s.want;
          let frame = w.exact;
          if (!frame && !allowStandIns) continue;
          if (frame) layers.push(await this.layer(w.l, frame, w.media, layers.length));
          else if (w.strip) {
            layers.push(layerOf(w.l, { source: w.strip.bitmap, width: w.strip.width, height: w.strip.height, rotation: w.media.info.video?.rotation ?? 0 }, this.d.size));
            this.stats.standIns++;
            this.stats.stripStandIns++;
            this.stats.standInOff.push(Math.abs(w.strip.index - w.idx));
            shown = true;
          } else {
            frame = this.cache.nearest(w.l.media, w.idx);
            if (frame) { pinned.push(frame); layers.push(await this.layer(w.l, frame, w.media, layers.length)); this.stats.standIns++; this.stats.standInOff.push(Math.abs(frame.index - w.idx)); shown = true; continue; }
            const t = this.d.standIn?.(w.l.media, w.l.source_time / TICKS_PER_SECOND);
            if (t) {
              layers.push(this.thumbLayer(w.l, t, w.media));
              this.stats.standIns++;
              this.stats.thumbStandIns++;
              const fps = w.media.info.video?.fps;
              this.stats.standInOff.push(Math.round(Math.abs(t.seconds - w.l.source_time / TICKS_PER_SECOND) * (fps && fps.den > 0 ? fps.num / fps.den : 30)));
              shown = true;
            }
          }
        }
        if (this.scrubTarget || this.playing || this.disposed) return false; // stale: drop it
        if (shown || !allowStandIns) this.d.renderer.render(layers, this.d.size, desc.background);
        return shown;
      };
      const missing = wants.filter((w) => !w.exact);
      if (missing.length === 0) {
        // Everything is cached (frame step, small scrub, decode-ahead did its job): one draw is both the first update and the exact frame.
        this.stats.cacheHits++;
        await draw(false);
        const ms = performance.now() - t0;
        this.stats.firstUpdateMs.push(ms);
        this.stats.scrubMs.push(ms);
        void this.warmAround(wants);
        return;
      }
      // Stand-in first (only when something better than the held picture exists), then the exact frames.
      const standIn = await draw(true);
      const firstMs = performance.now() - t0;
      if (standIn) this.stats.firstUpdateMs.push(firstMs);
      // A newer target (or playback) replaced this scrub before its exact frame: it did not finish, so its first update is not counted either
      // (`firstUpdateMs` and `scrubMs` stay one-to-one: every entry is a scrub that reached its exact frame).
      const dropFirst = () => { if (standIn) { const i = this.stats.firstUpdateMs.lastIndexOf(firstMs); if (i >= 0) this.stats.firstUpdateMs.splice(i, 1); } };
      if (this.scrubTarget || this.playing) { dropFirst(); return; }
      // One decode per distinct picture: layers showing the same frame of the same media (a clip stacked on itself, a duplicate) share it. The handle runs
      // "latest request wins", so asking for the same media several times at once cancelled all but the last and the scrub never reached its exact frame.
      const distinct = new Map<string, typeof missing>();
      for (const w of missing) {
        const key = `${w.l.media}:${w.idx}`;
        const group = distinct.get(key);
        if (group) group.push(w); else distinct.set(key, [w]);
      }
      // Different media decode in parallel; two different pictures of one media go one after the other (the handle would cancel the first).
      const perMedia = new Map<string, (typeof missing)[]>();
      for (const group of distinct.values()) {
        const list = perMedia.get(group[0]!.l.media);
        if (list) list.push(group); else perMedia.set(group[0]!.l.media, [group]);
      }
      await Promise.all([...perMedia.values()].map(async (groups) => {
        for (const group of groups) {
          const first = group[0]!;
          const t1 = performance.now();
          const frame = await first.media.videoFrame(first.idx);
          this.d.onSeek?.(first.l.media, performance.now() - t1);
          const exact = this.cache.put(first.l.media, frame);
          for (const w of group) w.exact = exact;
          pinned.push(exact);
        }
      }));
      if (this.scrubTarget || this.playing) { dropFirst(); return; }
      await draw(false);
      if (this.scrubTarget || this.playing || this.disposed) { dropFirst(); return; } // replaced while the exact frame was being drawn
      const ms = performance.now() - t0;
      if (!standIn) this.stats.firstUpdateMs.push(ms); // nothing was shown before: the first update is the exact frame
      this.stats.scrubMs.push(ms);
      void this.warmAround(wants);
    } finally {
      for (const p of pinned) this.cache.unpin(p);
      for (const w of wants) w.strip?.bitmap.close();
    }
  }

  // --- decode-ahead around a paused playhead ------------------------------------------------------------------------

  private cancelWarm(): void {
    this.warmToken++;
    for (const s of this.warmStreams) s.close();
    this.warmStreams.clear();
  }

  /**
   * Decode a few frames each side of the paused playhead in one sequential run (from `idx - K`), so frame steps and small scrubs hit the cache. The cache
   * budget bounds it; any seek, play or reconfigure cancels it at once (closing the stream).
   */
  private async warmAround(wants: { media: MediaHandle; l: { media: string }; idx: number }[]): Promise<void> {
    this.cancelWarm();
    const token = this.warmToken;
    const list = wants.slice(0, 2);
    const k = Math.max(1, Math.min(3, Math.floor((12 / Math.max(1, list.length) - 1) / 2)));
    for (const w of list) {
      if (token !== this.warmToken || this.disposed) return;
      let stream: FrameStream | undefined;
      try {
        stream = w.media.stream(Math.max(0, w.idx - k), 2);
        this.warmStreams.add(stream);
        for (;;) {
          const fr = await stream.next();
          if (!fr) break;
          if (token !== this.warmToken || fr.index > w.idx + k) { fr.release(); break; }
          if (this.cache.has(w.l.media, fr.index)) fr.release();
          else this.cache.unpin(this.cache.put(w.l.media, fr));
        }
      } catch {
        /* decode-ahead is only an aid: a failing stream just means a cache miss later */
      } finally {
        if (stream) { this.warmStreams.delete(stream); stream.close(); }
      }
    }
  }

  // --- feeds (sequential decode while playing) ---------------------------------------------------------------------

  /** The backward reader of `clip` (T2-04), re-made when the clip's source or chunk changes. `chunk` 1 = freeze frame. */
  private backReader(clip: string, media: MediaHandle, chunk?: number): ReverseReader {
    let r = this.backs.get(clip);
    const v = media.info.video!;
    const want = chunk ?? reverseChunk((this.d.prefetchBytes ?? memoryCaps().frameBytes) / 2, v.width, v.height);
    if (r && (r.media !== media || r.chunk !== want)) { r.close(); r = undefined; }
    if (!r) {
      r = new ReverseReader(media, want);
      this.backs.set(clip, r);
      const f = this.feeds.get(clip);
      if (f) this.dropFeed(f); // the forward feed of this clip is idle while it reads backwards
    }
    return r;
  }

  /** Reverse-cache numbers of the clips read backwards (smoke and diagnostics: peak frames and bytes held, chunks, misses). */
  reverseStats(): ReverseStats[] {
    return [...this.backsDone, ...[...this.backs.values()].map((r) => ({ ...r.stats }))];
  }

  private feed(clip: string, media: MediaHandle, idx: number): Feed {
    let f = this.feeds.get(clip);
    if (f && !f.closed && f.media !== media) this.dropFeed(f); // the ladder switched this clip's source (original <-> lighter copy)
    else if (f && !f.closed) {
      // Jumped backwards, or the decoder fell far behind: restart at the wanted frame rather than decode through everything.
      const behind = f.current && idx < f.current.index;
      const far = f.queue.length === 0 && f.current && idx - f.current.index > Math.max(8, f.max * 2);
      if (!behind && !far) return f;
      this.dropFeed(f);
    }
    const v = media.info.video!;
    f = {
      clip, media, stream: undefined, queue: [], current: undefined, filling: false, closed: false, failed: false,
      max: prefetchFrames(this.d.prefetchBytes ?? memoryCaps().frameBytes, v.width, v.height, 2, memoryCaps().streamFrames),
    };
    f.stream = media.stream(idx, f.max);
    this.feeds.set(clip, f);
    void this.fill(f);
    return f;
  }

  private async fill(f: Feed): Promise<void> {
    if (f.filling) return;
    f.filling = true;
    try {
      while (!f.closed && f.stream && f.queue.length < f.max) {
        const fr = await f.stream.next();
        if (!fr) break;
        if (f.closed) { fr.release(); break; }
        if (this.decodePaceMs > 0) {
          const wait = (f.pacedAt ?? 0) + this.decodePaceMs - performance.now();
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          f.pacedAt = performance.now();
          if (f.closed) { fr.release(); break; }
        }
        f.queue.push(fr);
      }
    } catch (e) {
      if (!f.closed && !f.failed) { f.failed = true; this.fail(e); }
    } finally {
      f.filling = false;
    }
  }

  /** Wait (bounded) for the feed's first frame at `idx`, so playback starts with a picture. */
  private async prime(f: Feed, idx: number): Promise<void> {
    const until = performance.now() + 1500;
    while (!f.closed && f.queue.length === 0 && !f.current && performance.now() < until && !f.failed) await new Promise((r) => setTimeout(r, 4));
    void idx;
  }

  /** The decoded frame for media frame `idx`: skip frames the clock has passed, hold the previous one if the next is not ready. */
  private take(f: Feed, idx: number): DecodedFrame | undefined {
    while (f.queue.length > 0 && f.queue[0]!.index < idx) {
      const old = f.queue.shift()!;
      if (old !== f.current) old.release();
    }
    if (f.queue.length > 0 && f.queue[0]!.index === idx) {
      const next = f.queue.shift()!;
      if (f.current && f.current !== next) f.current.release();
      f.current = next;
    } else if (!f.current || f.current.index !== idx) {
      if (f.queue.length === 0 || f.queue[0]!.index > idx) {
        // Either a repeated media frame (media slower than the sequence: expected) or the decoder is late.
        if (!f.current || idx > f.current.index) this.stats.stalls += f.queue.length === 0 ? 1 : 0;
      }
    }
    if (!f.filling && f.queue.length < f.max) void this.fill(f);
    // Nothing shown from this feed yet but a later frame is decoded: show that rather than drop the layer (a transition would lose its partner).
    return f.current ?? f.queue[0];
  }

  private dropFeed(f: Feed): void {
    f.closed = true;
    f.stream?.close();
    for (const q of f.queue.splice(0)) q.release();
    f.current?.release();
    f.current = undefined;
    this.feeds.delete(f.clip);
  }

  private closeFeeds(): void {
    for (const f of [...this.feeds.values()]) this.dropFeed(f);
    for (const r of this.backs.values()) { r.close(); this.backsDone.push({ ...r.stats }); }
    this.backsDone.splice(0, Math.max(0, this.backsDone.length - 8));
    this.backs.clear();
  }

  // --- audio ------------------------------------------------------------------------------------------------------

  /** One chunk of mixed sound starting at timeline `startTicks` (the first `skip` samples left silent: they are cut). */
  private async mixChunk(startTicks: number, skip: number): Promise<MixedChunk> {
    const n = Math.round(CHUNK_SECONDS * (this.d.audio?.sampleRate ?? 48_000));
    const desc = await this.d.evaluate(startTicks, n);
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    const peaks: TrackPeaks = {};
    await Promise.all(desc.audio.map((seg) => this.mixOne(left, right, seg, skip, trackPeakSlot(peaks, seg.track, n), desc.duck)));
    limit(left);
    limit(right);
    return { left, right, peaks };
  }

  private async audioLoop(gen: number, first?: MixedChunk): Promise<void> {
    const a = this.d.audio;
    if (!a) return;
    const rate = a.sampleRate;
    const n = Math.round(CHUNK_SECONDS * rate);
    try {
      while (gen === this.audioToken && this.playing) {
        if (this.swapPending) {
          const c = await this.swapAudio(gen, a, n);
          if (!c) return;
          first = c;
        }
        const ahead = this.audioWhen - a.clock.now();
        if (ahead > AHEAD_SECONDS) { await new Promise((r) => setTimeout(r, 40)); continue; }
        const startTicks = this.audioPos;
        // Past the end: idle (an edit may lengthen the timeline; the presentation loop pauses at the end).
        if (startTicks >= this.d.endTicks) { first = undefined; await new Promise((r) => setTimeout(r, 40)); continue; }
        // The clock may have passed this chunk's start while it was prepared (slow decode): drop the late head instead of drifting.
        const lateBefore = Math.max(0, a.clock.now() - this.audioWhen);
        const { left, right, peaks } = first ?? (await this.mixChunk(startTicks, Math.min(n, Math.floor(lateBefore * rate))));
        first = undefined;
        if (gen !== this.audioToken || !this.playing) return;
        if (this.swapPending) continue; // an edit landed while this chunk was mixed from the old project
        const late = Math.max(0, a.clock.now() - this.audioWhen);
        const skip = Math.min(n, Math.floor(late * rate));
        const when = this.audioWhen + skip / rate;
        if (skip > 0) this.stats.audioTrimmed++;
        // Any hole counts: a late (trimmed) chunk, or one that does not start where the last one ended.
        if (skip > 0 || (this.scheduledEnd !== undefined && Math.abs(this.audioWhen - this.scheduledEnd) * rate > 1.5)) this.stats.audioUnderruns++;
        const k = Math.round(this.audioSent / n);
        this.heads.set(k, { left: left.slice(0, FADE_SAMPLES), right: right.slice(0, FADE_SAMPLES) });
        this.heads.delete(k - 12);
        a.schedule(skip > 0 ? left.subarray(skip) : left, skip > 0 ? right.subarray(skip) : right, when, peaks && { peaks, at: this.audioWhen });
        this.audible.add(this.audioWhen, startTicks);
        this.audioSent += n;
        this.audioWhen = this.anchor.at + this.audioSent / rate;
        this.audioPos = this.anchor.ticks + samplesToTicks(this.audioSent, rate);
        this.scheduledEnd = this.audioWhen;
      }
    } catch (e) {
      if (gen === this.audioToken) this.fail(e);
    }
  }

  /**
   * An edit while playing (PV-06): mix the new project's sound from the first chunk boundary far enough ahead (`SWAP_LEAD`), then cancel what was
   * scheduled from that boundary on and hand back the new chunk to be scheduled there. The clock never stops and the old sound plays until the
   * boundary, so there is no hole; the first `FADE_SAMPLES` crossfade from the old chunk where the sound at that point changed. Chunks stay on the
   * sample grid of the anchor (vfr-drift.md: audio is scheduled from the sample count). Undefined when playback stopped meanwhile.
   */
  private async swapAudio(gen: number, a: AudioOut, n: number): Promise<MixedChunk | undefined> {
    const rate = a.sampleRate;
    for (;;) {
      this.swapPending = false;
      const sent = Math.round(this.audioSent / n);
      const k = a.cut ? Math.min(sent, Math.max(0, Math.ceil(((a.clock.now() + SWAP_LEAD - this.anchor.at) * rate) / n))) : sent;
      const ticks = this.anchor.ticks + samplesToTicks(k * n, rate);
      const chunk = ticks < this.d.endTicks ? await this.mixChunk(ticks, 0) : undefined;
      if (gen !== this.audioToken || !this.playing) return undefined;
      if (this.swapPending) continue; // another edit landed while mixing: mix again from the newer project
      const at = this.anchor.at + (k * n) / rate;
      if (k < sent && at < a.clock.now() + SWAP_SAFE) continue; // too late to replace this boundary: the old sound plays on, try the next one
      if (k < sent) {
        a.cut?.(at);
        this.audible.dropFrom(at);
        const old = this.heads.get(k);
        if (old && chunk) {
          let changed = false;
          for (let i = 0; i < FADE_SAMPLES; i++) {
            const w = (i + 0.5) / FADE_SAMPLES;
            const l = chunk.left[i]!;
            const r = chunk.right[i]!;
            if (Math.abs(l - old.left[i]!) > 1e-6 || Math.abs(r - old.right[i]!) > 1e-6) changed = true;
            chunk.left[i] = old.left[i]! * (1 - w) + l * w;
            chunk.right[i] = old.right[i]! * (1 - w) + r * w;
          }
          if (changed) this.stats.audioCrossfades++;
        }
        for (const key of [...this.heads.keys()]) if (key >= k) this.heads.delete(key);
      }
      this.stats.audioSwaps++;
      this.audioSent = k * n;
      this.audioWhen = at;
      this.audioPos = ticks;
      this.scheduledEnd = at;
      return chunk ?? { left: new Float32Array(0), right: new Float32Array(0) };
    }
  }

  private stretched?: ClipStretchCache;

  /** Whole clips stretched and/or cleaned once and kept (a few at a time); built on first use, rate = the audio output's. */
  private stretchCache(rate: number): ClipStretchCache | undefined {
    const { stretch, denoise, fx } = this.d;
    if (!stretch && !denoise && !fx) return undefined;
    return (this.stretched ??= new ClipStretchCache(rate, stretch, async (id, start, count) => {
      const m = this.d.media(id);
      const ch = m?.info.audio?.channels ?? 0;
      const planar = [new Float32Array(count), new Float32Array(count)];
      if (!m || !ch) return planar;
      const pcm = toStereo(await m.audio(start, count), ch); // surround: voices in the centre channel stay (lane AL)
      const n = Math.min(ch, 2);
      const frames = Math.min(count, Math.floor(pcm.length / n));
      for (let i = 0; i < frames; i++) {
        planar[0]![i] = pcm[i * n]!;
        planar[1]![i] = pcm[i * n + (n > 1 ? 1 : 0)]!;
      }
      return planar;
    }, 3, denoise, fx));
  }

  private async mixOne(left: Float32Array, right: Float32Array, seg: AudioSegment, skip: number, peaks?: Float32Array, spans?: DuckSpan[]): Promise<void> {
    const media = this.d.media(seg.media);
    const ch = media?.info.audio?.channels;
    if (!media || !ch) return;
    if (needsClipProcessing(seg)) {
      const clip = await this.stretchCache(media.audioRate)?.get(seg);
      if (clip) return mixStretched(left, right, seg, clip, skip, peaks, spans);
    }
    const start = sampleAtTicks(seg.source_start, media.audioRate);
    const src = await media.audio(start, sourceSamplesFor(seg));
    mixSegment(left, right, seg, src, ch, skip, peaks, spans);
  }

  private fail(e: unknown): void {
    this.d.onError?.(e instanceof Error ? e.message : String(e));
  }
}
