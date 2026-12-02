/**
 * The proxy manager (preview Worker, docs/features/proxies.md): asks the Rust planner per media item whether it gets a lighter copy (4K and up, or a
 * slow-seeking clip, unless the user switched it off; on when the user asked), resumes what storage already holds, builds one item at a time
 * while the foreground is quiet, and hands the player a proxy-backed `MediaHandle` once a proxy is complete. Fail-soft everywhere: any failure
 * means the original keeps playing.
 */
import { canEncodeProxy, createProxyHandle, openProxyPlanner, type MediaApi, type MediaHandle, type ProxyHandle, type ProxyJob, type ProxyMode, type ProxyPlan, type ProxyPlanner, type ProxySegments } from "@app/engine-client";
import { MediaCache, MemoryStore, OpfsStore, type BlobStore } from "../../media/cache";
import { deviceTier, estimateSeekP95, type Tier } from "../strip/policy";
import { buildProxy, manifestKey, segmentKey } from "./builder";
import type { NativeProxyStore } from "./native";
import type { ProxyItemState, ProxyStatus } from "./status";

export const PROXY_STORE = "overcut-proxies";
/** ADR 0016: 2 GB, least recently used first; the UI lowers it so proxies and kept copies share the device budget (ADR 0021). */
export const PROXY_CAP_DEFAULT = 2 * 1024 * 1024 * 1024;

interface Entry {
  id: string;
  handle: MediaHandle;
  fp: string;
  size: number;
  mode: ProxyMode;
  plan?: ProxyPlan;
  job?: ProxyJob;
  state: ProxyItemState;
  /** Frames encoded into the segment being built. */
  partial?: number;
  proxy?: ProxyHandle;
  /** Reads the finished segments while the copy is still being made (the quality ladder plays from it; the original fills the gaps). */
  live?: ProxyHandle;
  /** Segment the playhead is in: the build continues from there (ADR 0016 follow-up, W1-1). */
  focus?: number;
  /** "Clear proxies" ran: no rebuild in this session unless the user turns the item on. */
  cleared?: boolean;
  /** Automatic retries after a failed build this session (W3-1): a few, with growing pauses; then the card's Retry is the way. */
  retries?: number;
  retryTimer?: ReturnType<typeof setTimeout>;
  /** Desktop: the original is a file on disk (opened by path), so its proxy is built and stored natively (D-01). */
  path?: string;
  /** Desktop: the folder that holds this proxy's segment files. */
  dir?: string;
  /** Playback measured this device's decoder too slow for the original (PH-01, `slowDecode`): the plan treats its decode cost as over budget. */
  slow?: boolean;
}

/**
 * The decode cost the plan is given for an item whose playback was measured too slow (`slowDecode`): over the policy's budget (120 ms) by design, so
 * an Auto item gets its lighter copy (reason `decode-cost`) whatever its resolution.
 */
export const MEASURED_SLOW_MS = 1_000;

/** Pauses before the automatic retries of a failed build (ms). After the last one the item stays "failed" with a Retry button. */
export const PROXY_RETRY_DELAYS = [3_000, 15_000, 60_000];

export interface ProxyDeps {
  /** True when the foreground is quiet (not playing, not scrubbing). */
  idle(): boolean;
  /** Opens a segment file (the Worker's decoder). */
  media(): MediaApi | undefined;
  /** State or progress changed (throttled for progress). */
  status(s: ProxyStatus): void;
  /** A proxy became usable or stopped being usable for `id`: the player must redraw from the new source. */
  swapped(id: string): void;
  /**
   * Desktop (D-01): the shell's builder and store, for items registered with a path. Undefined in a browser, or in a shell without the native
   * decoder: then such items get no proxy (the original plays).
   */
  native?: () => NativeProxyStore | undefined;
  /** Desktop: opens a finished native segment file (the Worker's remote native decoder). */
  openPath?: (path: string) => Promise<MediaHandle>;
  /** Test hooks. */
  store?: () => BlobStore;
  planner?: () => Promise<ProxyPlanner>;
  canEncode?: typeof canEncodeProxy;
  tier?: Tier;
  retryDelays?: readonly number[];
}

const dec = new TextDecoder();

function defaultTier(): { tier: Tier; memoryGb: number | null } {
  const n = navigator as Navigator & { deviceMemory?: number };
  return { tier: deviceTier({ cores: n.hardwareConcurrency, memoryGb: n.deviceMemory, mobile: /Android|iPhone|iPad|Mobile/i.test(n.userAgent) }), memoryGb: n.deviceMemory ?? null };
}

export class ProxyManager {
  private entries = new Map<string, Entry>();
  private queue: Entry[] = [];
  private running: Entry | undefined;
  private generation = 0;
  private capBytes = PROXY_CAP_DEFAULT;
  private cache: MediaCache;
  private store: BlobStore;
  private planner: Promise<ProxyPlanner> | undefined;
  private modes: Record<string, ProxyMode> = {};
  private lastPost = 0;
  /** Bytes of the native proxies on this device (desktop), as the shell last reported them. */
  private nativeBytes = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly device: { tier: Tier; memoryGb: number | null };

  constructor(private deps: ProxyDeps) {
    this.device = deps.tier ? { tier: deps.tier, memoryGb: null } : defaultTier();
    this.store = this.makeStore();
    this.cache = new MediaCache(this.store, this.capBytes);
  }

  private makeStore(): BlobStore {
    try {
      return this.deps.store ? this.deps.store() : typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function" ? new OpfsStore(PROXY_STORE) : new MemoryStore();
    } catch { return new MemoryStore(); }
  }

  private plannerOf(): Promise<ProxyPlanner> {
    this.planner ??= (this.deps.planner ?? openProxyPlanner)();
    return this.planner;
  }

  /** The handle the player should decode `id` from: the proxy when one is complete (and not switched off), else undefined (use the original). */
  handle(id: string): ProxyHandle | undefined {
    const e = this.entries.get(id);
    return e && e.state === "ready" && e.mode !== "off" ? e.proxy : undefined;
  }

  /**
   * A handle over the segments finished so far while the copy is still being made (the original is read for the rest), or undefined when no
   * segment is finished, the item is switched off, or the copy is complete (then `handle`).
   */
  partial(id: string): ProxyHandle | undefined {
    const e = this.entries.get(id);
    if (!e || e.mode === "off" || !e.plan || !e.job || e.job.done.length === 0) return undefined;
    if (e.state === "ready") return e.proxy;
    return (e.live ??= createProxyHandle(e.handle, this.segmentsOf(e)));
  }

  /** The playhead is at source frame `index` of `id`: the copy is built from that part outward (the part being edited becomes smooth first). */
  focus(id: string, index: number): void {
    const e = this.entries.get(id);
    if (!e?.plan || !e.job || e.state === "ready") return;
    const seg = Math.max(0, Math.floor(index / Math.max(1, e.plan.shape.segFrames)));
    if (e.focus === seg) return;
    e.focus = seg;
  }

  /** True while a copy is being built (other background decoding of heavy files waits). */
  busy(): boolean { return this.running?.state === "building" || this.running?.state === "waiting"; }

  /** A media item is open. Resolves true when it has or will get a proxy (the scrub strip is then not needed). */
  async register(id: string, handle: MediaHandle, fp: string, size: number, path?: string): Promise<boolean> {
    const e: Entry = { id, handle, fp, size, mode: this.modes[id] ?? "auto", state: "none", ...(path ? { path } : {}) };
    this.entries.set(id, e);
    await this.consider(e);
    return this.entries.get(id) === e && e.state !== "none" && e.state !== "unsupported" && e.state !== "failed";
  }

  forget(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    this.queue = this.queue.filter((q) => q !== e);
    if (this.running === e) this.generation++;
    if (e.retryTimer) clearTimeout(e.retryTimer);
    void e.proxy?.close();
    void e.live?.close();
    this.post(true);
  }

  /**
   * PH-01: playing this item, the decoder could not keep up on this device (the player saw most pictures late with no lighter rung to go to). The
   * resolution rule alone missed it (a phone's 1080p or 60 fps clip), so the plan is made again with the measured cost and an Auto item that had no
   * copy gets one, built while the player is idle as usual. Off, cleared, already built or building: nothing changes.
   */
  slowDecode(id: string): void {
    const e = this.entries.get(id);
    if (!e || e.slow || e.mode !== "auto" || e.cleared || e.state !== "none") return;
    e.slow = true;
    void this.consider(e);
  }

  /** The card's "Retry" (or any later wish to try again): a failed or stopped build is queued again now, resuming its finished segments. */
  retry(id: string): void {
    const e = this.entries.get(id);
    if (!e || e.mode === "off" || e.state === "ready" || e.state === "queued" || e.state === "building" || e.state === "waiting") return;
    if (e.retryTimer) { clearTimeout(e.retryTimer); e.retryTimer = undefined; }
    e.retries = 0;
    e.cleared = false;
    void this.consider(e);
  }

  /** The per-item switches and the storage cap (bytes). */
  configure(modes: Record<string, ProxyMode>, capBytes: number): void {
    this.modes = { ...modes };
    this.capBytes = Math.max(0, capBytes);
    void this.cache.setLimit(Math.max(1, this.capBytes));
    for (const e of this.entries.values()) {
      const mode = modes[e.id] ?? "auto";
      if (mode === e.mode) continue;
      e.mode = mode;
      if (mode === "on") e.cleared = false;
      if (mode === "off") {
        this.queue = this.queue.filter((q) => q !== e);
        if (this.running === e) this.generation++;
        if (e.state !== "ready") e.state = "none";
        this.deps.swapped(e.id);
      } else {
        if (e.state === "ready") this.deps.swapped(e.id);
        else void this.consider(e);
      }
    }
    this.post(true);
  }

  /** "Clear proxies": stops every build and deletes every proxy on this device. Nothing is rebuilt this session unless an item is switched on. */
  async clear(): Promise<void> {
    this.generation++;
    this.queue = [];
    const had = [...this.entries.values()].filter((e) => e.proxy);
    for (const e of this.entries.values()) {
      void e.proxy?.close();
      void e.live?.close();
      e.proxy = undefined;
      e.live = undefined;
      e.job = undefined;
      e.state = "none";
      e.cleared = true;
    }
    try {
      for (const f of await this.store.list()) await this.store.delete(f.key);
    } catch { /* best effort */ }
    try {
      await this.deps.native?.()?.clear();
      this.nativeBytes = 0;
    } catch { /* best effort */ }
    this.cache = new MediaCache(this.store, Math.max(1, this.capBytes));
    for (const e of had) this.deps.swapped(e.id);
    this.post(true);
  }

  status(): ProxyStatus {
    return {
      bytes: this.cache.bytes + this.nativeBytes,
      capBytes: this.capBytes,
      items: [...this.entries.values()].map((e) => ({
        id: e.id, state: e.state, progress: e.state === "ready" ? 1 : progressOf(e.job, e.state === "building" ? e.partial ?? 0 : 0), reason: e.cleared ? "cleared" : e.plan?.reason ?? "none", mode: e.mode,
        source: this.handle(e.id) ? "proxy" : "original",
        ...(e.retryTimer ? { retrying: true } : {}),
      })),
    };
  }

  dispose(): void {
    this.generation++;
    this.queue = [];
    for (const e of this.entries.values()) { void e.proxy?.close(); void e.live?.close(); if (e.retryTimer) clearTimeout(e.retryTimer); }
    this.entries.clear();
    if (this.timer) clearTimeout(this.timer);
  }

  // --- internals ---------------------------------------------------------------------------------------------------

  private async consider(e: Entry): Promise<void> {
    if (e.state === "queued" || e.state === "building" || e.state === "waiting") return;
    try {
      const ns = this.nativeOf(e);
      if (e.path && !ns) { e.state = "none"; return; }
      const v = e.handle.info.video;
      const frames = v?.packets ?? 0;
      if (!v || frames < 2) { e.state = "none"; return; }
      const planner = await this.plannerOf();
      const gop = e.handle.gop?.();
      const seconds = e.handle.info.durationTicks / 705_600_000;
      const plan = await planner.plan({
        width: v.width, height: v.height, fpsNum: v.fps?.num ?? 30, fpsDen: v.fps?.den ?? 1, frames,
        bitrate: seconds > 0 ? Math.round((e.size * 8) / seconds) : 0,
        seekP95Ms: e.slow ? Math.max(MEASURED_SLOW_MS, gop ? estimateSeekP95(gop, v.width, v.height, this.device.tier) : 0) : gop ? estimateSeekP95(gop, v.width, v.height, this.device.tier) : null,
        tier: this.device.tier, memoryGb: this.device.memoryGb, mode: e.mode, fingerprint: e.fp,
      });
      if (this.entries.get(e.id) !== e) return;
      e.plan = plan;
      // What storage holds: segment files present + the manifest, through the Rust resume rule (unlisted files are dropped).
      let files: number[] = [];
      let manifest = "";
      if (ns) {
        // Desktop: the shell lists `<n>.mp4` (deleting partial `.tmp.mp4` files) and keeps the manifest beside them.
        const f = await ns.files(plan.key);
        e.dir = f.dir;
        files = f.files.filter((s) => s >= 0 && s < plan.shape.segments);
        manifest = await ns.manifest(plan.key);
      } else {
        for (let s = 0; s < plan.shape.segments; s++) if (await this.cache.has(segmentKey(plan.key, s))) files.push(s);
        const m = await this.cache.get(manifestKey(plan.key));
        manifest = m ? dec.decode(m) : "";
      }
      const r = await planner.resume(plan.shape, manifest, files);
      if (ns) {
        if (r.drop.length > 0) await ns.drop(plan.key, r.drop);
        this.nativeBytes = await ns.evict(plan.key, this.capBytes).catch(() => this.nativeBytes);
      } else for (const s of r.drop) await this.cache.remove(segmentKey(plan.key, s));
      if (this.entries.get(e.id) !== e) return;
      e.job = r.job;
      if (r.job.state.kind === "ready") { this.ready(e); return; }
      if (!plan.build || (e.cleared && e.mode !== "on")) { e.state = "none"; return; }
      // Would the whole proxy fit the cap? (bitrate x duration, with room to spare)
      if ((plan.shape.bitrate / 8) * seconds > this.capBytes * 0.8) { e.state = "none"; return; }
      if (!(await (ns ? ns.canEncode() : (this.deps.canEncode ?? canEncodeProxy)(plan.shape)))) { e.state = "unsupported"; return; }
      e.job = await planner.step(e.job, { kind: "queue" });
      e.state = "queued";
      this.queue.push(e);
      this.post(true);
      void this.pump();
    } catch {
      e.state = "failed";
      this.scheduleRetry(e);
      this.post(true);
    }
  }

  /** A build failed: try again by itself after a pause (the finished segments are kept: the job resumes), a few times per session. */
  private scheduleRetry(e: Entry): void {
    const n = e.retries ?? 0;
    const delays = this.deps.retryDelays ?? PROXY_RETRY_DELAYS;
    if (e.retryTimer || n >= delays.length || e.mode === "off") return;
    e.retryTimer = setTimeout(() => {
      e.retryTimer = undefined;
      if (this.entries.get(e.id) !== e || e.state !== "failed") return;
      e.retries = n + 1;
      void this.consider(e);
    }, delays[n]);
  }

  /** The native store for an item opened by path (desktop), else undefined (the web path). */
  private nativeOf(e: Entry): NativeProxyStore | undefined {
    return e.path ? this.deps.native?.() : undefined;
  }

  private segmentsOf(e: Entry): ProxySegments {
    const plan = e.plan!;
    if (e.path) {
      return {
        segFrames: plan.shape.segFrames,
        frames: plan.shape.frames,
        has: (s: number) => e.job?.done.includes(s) ?? false,
        open: async (s: number) => {
          if (!this.deps.openPath || !e.dir) throw new Error("proxy segment missing");
          return this.deps.openPath(`${e.dir}/${s}.mp4`);
        },
        lost: (s: number) => void this.lost(e, s),
      };
    }
    return {
      segFrames: plan.shape.segFrames,
      frames: plan.shape.frames,
      has: (s: number) => e.job?.done.includes(s) ?? false,
      open: async (s: number) => {
        const api = this.deps.media();
        const bytes = await this.cache.get(segmentKey(plan.key, s));
        if (!api || !bytes) throw new Error("proxy segment missing");
        return api.open(new Blob([bytes as BlobPart], { type: "video/mp4" }), { audioRate: 48_000 });
      },
      lost: (s: number) => void this.lost(e, s),
    };
  }

  private ready(e: Entry): void {
    const segs = this.segmentsOf(e);
    void e.live?.close();
    e.live = undefined;
    e.state = "ready";
    void e.proxy?.close();
    e.proxy = createProxyHandle(e.handle, segs);
    this.deps.swapped(e.id);
    this.post(true);
  }

  /** A finished segment could not be read (evicted): back to the original for the item, and rebuild what is missing when the policy still says so. */
  private async lost(e: Entry, s: number): Promise<void> {
    if (!e.job?.done.includes(s) || this.entries.get(e.id) !== e) return;
    try {
      e.job = await (await this.plannerOf()).step(e.job, { kind: "evicted", segment: s });
      const ns = this.nativeOf(e);
      if (ns) {
        await ns.saveManifest(e.plan!.key, JSON.stringify(e.job));
        await ns.drop(e.plan!.key, [s]);
      } else await this.cache.put(manifestKey(e.plan!.key), new TextEncoder().encode(JSON.stringify(e.job)));
    } catch { /* keep going */ }
    if (e.state === "ready") {
      e.state = "none";
      void e.proxy?.close();
      e.proxy = undefined;
      this.deps.swapped(e.id);
    }
    void this.consider(e);
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const e = this.queue.shift();
    if (!e) { this.post(true); return; }
    this.running = e;
    const gen = this.generation;
    e.state = "building";
    this.post(true);
    let res: Awaited<ReturnType<typeof buildProxy>> = "failed";
    const ns = this.nativeOf(e);
    const plan = e.plan!;
    try {
      res = await buildProxy({
        native: ns && e.path ? {
          segment: async (s) => {
            await ns.segment(e.path!, plan.key, s, plan.shape);
            // Same cap as the web cache: least recently used proxies go first, never this one.
            this.nativeBytes = await ns.evict(plan.key, this.capBytes).catch(() => this.nativeBytes);
          },
          saveManifest: (job) => ns.saveManifest(plan.key, JSON.stringify(job)),
        } : undefined,
        handle: e.handle, plan: e.plan!, planner: await this.plannerOf(), cache: this.cache, job: e.job!,
        cancelled: () => gen !== this.generation || this.entries.get(e.id) !== e || e.mode === "off",
        idle: () => this.deps.idle(),
        focus: () => e.focus,
        partial: (n) => { e.partial = n; this.post(); },
        onJob: (job) => {
          e.job = job;
          const kind = job.state.kind;
          e.state = kind === "waiting" ? "waiting" : kind === "building" ? "building" : e.state;
          this.post(kind !== "building" || job.done.length === 0);
        },
      });
    } catch { res = "failed"; }
    if (ns && e.path) await ns.release(e.path).catch(() => undefined); // the shell's decoder of the original, opened for the build
    this.running = undefined;
    if (this.entries.get(e.id) === e) {
      if (res === "done") this.ready(e);
      else if (res === "cancelled") {
        try { e.job = await (await this.plannerOf()).step(e.job!, { kind: "cancel" }); } catch { /* fine */ }
        e.state = "none";
      } else {
        // Failed: the finished segments stay listed (the next run resumes them); the original keeps playing meanwhile.
        try { e.job = await (await this.plannerOf()).step(e.job!, { kind: "fail" }); } catch { /* fine */ }
        e.state = "failed";
        this.scheduleRetry(e);
      }
    }
    this.post(true);
    void this.pump();
  }

  private post(now = false): void {
    const t = performance.now();
    if (!now && t - this.lastPost < 200) {
      this.timer ??= setTimeout(() => { this.timer = undefined; this.post(true); }, 200);
      return;
    }
    this.lastPost = t;
    this.deps.status(this.status());
  }
}

function progressOf(job: ProxyJob | undefined, partial = 0): number {
  if (!job || job.frames <= 0) return 0;
  let done = partial;
  for (const s of job.done) done += Math.max(0, Math.min(job.segFrames, job.frames - s * job.segFrames));
  return Math.min(1, done / job.frames);
}
