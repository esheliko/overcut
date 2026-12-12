import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/**
 * T2-07 (PV-06, M2-029): "editing while playing never drops audio", measured on a 20-track project. While the preview plays, a clip is moved
 * (the op a timeline drag commits) and a clip is trimmed, three edits in all; then:
 *  - audio underruns (the player's counter, #287) stay 0,
 *  - the sound actually scheduled on the Web Audio output (recorded here, on the page's own AudioBufferSourceNode start/stop calls, so a
 *    stop-and-restart around an edit counts even though no chunk was "late") has no hole at all, at an edit or anywhere else (A-02: the player
 *    swaps the new sound in at a chunk boundary without stopping the audio clock; it was a 90-200 ms hole per edit before),
 *  - each edit was swapped in that way (the player's `audioSwaps`), not by a restart,
 *  - presented-frame lateness p95 stays inside one frame of the 30 fps budget (docs/PERFORMANCE.md "Preview").
 * Deterministic: the decoders are paced to 30 pictures a second (`decode-pace` test hook), so a fast runner cannot hide a stall and a slow one does
 * not set the bar; the numbers are attached to the report (`edit-during-play`) and recorded in docs/PERFORMANCE.md. Needs a build with the engine.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, 30 fps, with sound
const TPS = 705_600_000;
const FRAME_MS = 1000 / 30;

type Rec = { starts: { at: number; dur: number }[]; stops: { t: number; i: number }[]; ctx?: BaseAudioContext };

test("editing while playing a 20-track project: no audio underrun, no hole in the sound, frames on time", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Record every chunk the player puts on the audio output, and every stop of a chunk (which one, and when), on the context's own clock.
  await page.addInitScript(() => {
    const rec: Rec = { starts: [], stops: [] };
    (window as unknown as { __audioRec: Rec }).__audioRec = rec;
    const index = new WeakMap<AudioScheduledSourceNode, number>();
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, when?: number, offset?: number, duration?: number) {
      const at = Math.max(when ?? 0, this.context.currentTime);
      index.set(this, rec.starts.length);
      rec.starts.push({ at, dur: this.buffer?.duration ?? 0 });
      rec.ctx = this.context;
      return start.call(this, when, offset, duration);
    };
    const stop = AudioScheduledSourceNode.prototype.stop;
    AudioScheduledSourceNode.prototype.stop = function (this: AudioScheduledSourceNode, when?: number) {
      const i = index.get(this);
      if (i !== undefined) rec.stops.push({ t: Math.max(when ?? 0, this.context.currentTime), i });
      return stop.call(this, when);
    };
  });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });

  // 20 tracks (4 video, 16 audio), three copies of the clip on each: a 9 s timeline, built through the store the panels use.
  const ids = await page.evaluate(async (TPS) => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string; clips: { id: string }[] }[] }[] };
    const p = (await session.editing.project()) as P;
    const seq = p.sequences[0]!;
    const media = p.media[0]!.id;
    const hex = (n: number) => n.toString(16).padStart(32, "0");
    const ops: unknown[] = [];
    const tracks: { id: string; kind: string }[] = seq.tracks.map((t) => ({ id: t.id, kind: t.kind }));
    for (let k = 0; tracks.length < 20; k++) {
      const kind = tracks.filter((t) => t.kind === "video").length < 4 ? "video" : "audio";
      const id = hex(0x9000 + k);
      ops.push({ op: "add_track", sequence: seq.id, index: kind === "video" ? 0 : tracks.length, track: { id, kind, name: `${kind === "video" ? "V" : "A"}${k + 2}`, muted: false, locked: false, clips: [] } });
      tracks.push({ id, kind });
    }
    let n = 0;
    for (const t of tracks) {
      const existing = seq.tracks.find((s) => s.id === t.id);
      for (let c = existing?.clips.length ?? 0; c < 3; c++) ops.push({ op: "insert_clip", track: t.id, clip: { id: hex(0xa000 + n++), media, start: c * 3 * TPS, source_in: 0, duration: 3 * TPS } });
    }
    for (const t of tracks.filter((x) => x.kind === "video" && !seq.tracks.some((s) => s.id === x.id))) {
      const clips = ops.filter((o) => (o as { op: string; track?: string }).op === "insert_clip" && (o as { track: string }).track === t.id) as { clip: { id: string } }[];
      for (const c of clips) ops.push({ op: "set_clip_transform", clip: c.clip.id, transform: { scale_x: { value: 0.35 }, scale_y: { value: 0.35 }, position_x: { value: -0.3 + 0.2 * (ops.length % 4) }, position_y: { value: 0.3 } } });
    }
    await store.apply(ops);
    const q = (await session.editing.project()) as P;
    const all = q.sequences[0]!.tracks;
    const aud = all.filter((t) => t.kind === "audio")[5]!;
    const vid = all.filter((t) => t.kind === "video")[0]!;
    return { tracks: all.length, audioTrack: aud.id, audioClip: aud.clips[2]!.id, videoClip: vid.clips[2]!.id };
  }, TPS);
  expect(ids.tracks).toBe(20);
  await expect(page.locator("#tl-summary")).toContainText("20 tracks", { timeout: 15_000 });

  // Play, and edit three times while it plays: move a clip later (what a timeline drag commits), trim one, move it back.
  const m = await page.evaluate(async ({ ids, TPS }) => {
    type H = { player: { toggle(): void; seek(f: number): void; isPlaying: boolean }; rpc(r: { name: string; ms?: number }): Promise<unknown>; stats(): Promise<{ presented: number; dropped: number; late: number[]; audioUnderruns: number; audioSwaps: number }> };
    const h = (window as unknown as { __overcutPreview: H }).__overcutPreview;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const rec = (window as unknown as { __audioRec: Rec }).__audioRec;
    const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));
    h.player.seek(0);
    await wait(500);
    await h.rpc({ name: "decode-pace", ms: 1000 / 30 });
    const a = await h.stats();
    const from = { starts: rec.starts.length, stops: rec.stops.length };
    h.player.toggle();
    await wait(1200);
    const editMs: number[] = [];
    const editAt: number[] = [];
    const edit = async (ops: unknown[]) => { editAt.push(rec.ctx?.currentTime ?? 0); const t0 = performance.now(); await store.apply(ops); editMs.push(performance.now() - t0); await wait(700); };
    await edit([{ op: "move", clip: ids.audioClip, track: ids.audioTrack, start: 6.5 * TPS }]);
    await edit([{ op: "ripple_trim", clip: ids.videoClip, edge: "out", delta: -TPS / 2 }]);
    await edit([{ op: "move", clip: ids.audioClip, track: ids.audioTrack, start: 6 * TPS }]);
    const playing = h.player.isPlaying;
    h.player.toggle();
    await h.rpc({ name: "decode-pace", ms: 0 });
    const b = await h.stats();
    const late = b.late.slice(a.late.length).sort((x, y) => x - y);
    // Holes in the scheduled sound: cut each stopped chunk where its stop ended it (a chunk not started yet is cancelled), sort, and measure the
    // silence between them.
    const all = rec.starts.map((c) => ({ at: c.at, end: c.at + c.dur }));
    for (const s of rec.stops.slice(from.stops)) { const c = all[s.i]!; if (c.end > s.t) c.end = Math.max(c.at, s.t); }
    const starts = all.slice(from.starts).filter((c) => c.end > c.at);
    starts.sort((x, y) => x.at - y.at);
    const holes: { at: number; ms: number }[] = [];
    let reach = starts[0]?.end ?? 0;
    for (const c of starts.slice(1)) { if (c.at - reach > 0.0005) holes.push({ at: reach, ms: (c.at - reach) * 1000 }); reach = Math.max(reach, c.end); }
    // A hole that opens within half a second after an edit is that edit's; any other is a drop in plain playback.
    const byEdit = (x: { at: number }) => editAt.some((t) => x.at >= t - 0.05 && x.at <= t + 0.5);
    return {
      playing, editMs: editMs.map(Math.round), chunks: starts.length,
      editHolesMs: holes.filter(byEdit).map((x) => Math.round(x.ms)), otherHolesMs: holes.filter((x) => !byEdit(x)).map((x) => Math.round(x.ms)), underruns: b.audioUnderruns - a.audioUnderruns,
      swaps: b.audioSwaps - a.audioSwaps,
      presented: b.presented - a.presented, dropped: b.dropped - a.dropped,
      lateP95: late.length ? late[Math.min(late.length - 1, Math.floor(late.length * 0.95))]! : 0,
    };
  }, { ids, TPS });
  info.annotations.push({ type: "edit-during-play", description: JSON.stringify(m) });
  console.log("edit-during-play", JSON.stringify(m));
  expect(m.playing, "still playing after the edits").toBe(true);
  expect(m.chunks, "sound was scheduled").toBeGreaterThan(8);
  expect(m.underruns, "audio underruns").toBe(0);
  expect(m.presented).toBeGreaterThan(60);
  expect(m.lateP95, "presented-frame lateness p95 (ms)").toBeLessThanOrEqual(FRAME_MS);
  // No hole anywhere (a hole is any silence over 0.5 ms between scheduled chunks): not around the edits, not in plain playback.
  expect(m.otherHolesMs, "holes in the sound away from an edit (ms)").toEqual([]);
  expect(m.editHolesMs, "holes in the sound at an edit (ms)").toEqual([]);
  expect(m.swaps, "each edit swapped the sound in without a restart").toBeGreaterThanOrEqual(3);
  expect(errors).toEqual([]);
});

/**
 * FD-2 (final desktop audit): a trim drag while playing used to stop playback (the preview sought to the frame under the edge, and a seek pauses; on a phone the
 * edge auto-scroll also turned the time under the centred line into a seek) and it did not resume. Now playback goes on through the drag and after it
 * (docs/features/preview.md "Editing while playing"): the edge frame is shown only when paused. Desktop drags with the mouse, the phone with real touch events.
 */
test("FD-2: a trim drag while playing does not stop playback; the trim lands", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name.endsWith("phone");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  // Nine more copies on V1: a 30 s timeline, so playback is still going long after the drag.
  const first = await page.evaluate(async (TPS) => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    type P = { media: { id: string }[]; sequences: { tracks: { id: string; kind: string; clips: { id: string }[] }[] }[] };
    const p = (await session.editing.project()) as P;
    const v1 = p.sequences[0]!.tracks.find((t) => t.kind === "video")!;
    const ops: unknown[] = [];
    for (let k = 1; k < 10; k++) ops.push({ op: "insert_clip", track: v1.id, clip: { id: (0xb000 + k).toString(16).padStart(32, "0"), media: p.media[0]!.id, start: k * 3 * TPS, source_in: 0, duration: 3 * TPS } });
    await store.apply(ops);
    return v1.clips[0]!.id;
  }, TPS);
  const durationOf = (id: string) => page.evaluate(async (id) => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    type P = { sequences: { tracks: { clips: { id: string; duration: number }[] }[] }[] };
    return ((await session.editing.project()) as P).sequences[0]!.tracks.flatMap((t) => t.clips).find((c) => c.id === id)!.duration;
  }, id);
  const canvas = page.getByTestId("timeline-canvas");
  const pause = page.getByTestId("panel-preview").getByRole("button", { name: "Pause", exact: true });
  let pps = 0;
  await expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); const b = Number(await canvas.getAttribute("data-pps")); pps = b; return a === b && b > 0; }).toBe(true);
  const box = (await canvas.boundingBox())!;
  const y = box.y + 30 + 30; // the middle of the V1 lane
  if (phone) {
    await page.touchscreen.tap(box.x + 48 + (await originShift(page)) + 1.5 * pps, y); // select the first clip: a touch trims the selected clip's handles
    await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" }).first()).toBeAttached(); // the picture (and its linked sound)
  }
  await page.getByTestId("panel-preview").getByRole("button", { name: "Play", exact: true }).click();
  await expect(pause).toBeVisible();
  await page.waitForTimeout(300);
  // Trim the first clip's end 1 s shorter, from where it is drawn right now (the phone's content scrolls under the centred playhead while playing).
  const x0 = box.x + 48 + (await originShift(page)) + 3 * pps - 2;
  const x1 = x0 - pps;
  if (phone) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", x0);
    for (let k = 1; k <= 8; k++) await touch("touchMove", x0 + ((x1 - x0) * k) / 8);
    await expect(pause).toBeVisible(); // still playing mid-drag
    await expect(canvas).toHaveAttribute("data-trim-frame", ""); // no edge frame while playing: that would seek, and a seek pauses
    await touch("touchEnd", x1);
    await cdp.detach();
  } else {
    await page.mouse.move(x0, y);
    await page.mouse.down();
    await page.mouse.move(x1, y, { steps: 8 });
    await expect(pause).toBeVisible();
    await expect(canvas).toHaveAttribute("data-trim-frame", "");
    await page.mouse.up();
  }
  await expect.poll(() => durationOf(first)).toBeLessThan(3 * TPS); // the trim landed
  // Still playing, and the playhead keeps moving.
  await expect(pause).toBeVisible();
  const at = Number(await canvas.getAttribute("aria-valuenow"));
  await expect.poll(async () => Number(await canvas.getAttribute("aria-valuenow")), { timeout: 5_000 }).toBeGreaterThan(at);
  await pause.click();
  expect(errors).toEqual([]);
});
