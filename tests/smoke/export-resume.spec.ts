import { expect, test, type Page } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

/**
 * THE M2.1 EXIT TEST (T1-05, ADR 0018): an export survives a reload. A 9 s project (the 1 s fixture nine times on V1, on a 640x360 canvas) is exported
 * through the production pipeline (decode -> evaluate -> compositor -> VP9 -> WebM, software, readback capture, pinned date). Once the first segment
 * (4 s) is safe on storage the page is reloaded mid-way through the second, which kills the worker. After the reload the app offers "Resume export";
 * resuming finishes the file. It must have exactly 270 frames, decode to the same pictures as an uninterrupted export of the same project (the
 * export-parity measure: mean difference on a 64 x 36 area-average, below 4 at every tested frame, while different frames differ clearly) and, with
 * this deterministic encoder, be byte-identical to it (the S12 bar). On the way it checks the unload warning and the "Added to the export queue" toast.
 *
 * Screenshots for review: `RESUME_SHOTS=<dir> npm run smoke -- tests/smoke/export-resume.spec.ts` writes the resume prompt and the queued toast at
 * 1440x900 (desktop project) and 390x844 (phone project).
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const TICKS = 705_600_000;
const COPIES = 9;
const FRAMES = COPIES * 30;
const SHOTS = process.env.RESUME_SHOTS;
const SETTINGS = { container: "webm", videoCodec: "vp9", videoBitrate: 2_000_000, hardware: "prefer-software", creationTime: 1_700_000_000_000, capture: "readback" };

type Hooks = {
  __overcut: { engine: { editing: { project(): Promise<unknown> }; export: { start(s: unknown, o?: unknown): Promise<{ id: string; result: Promise<{ file(): Promise<File>; remove(): Promise<void>; stats: { frames: number } }> }>; resumable(): Promise<{ id: string; safeFrames: number; totalFrames: number; done: boolean }[]> } } };
  __overcutStore: { apply(o: unknown[]): Promise<unknown> };
};

async function boot(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}

async function nineClips(page: Page): Promise<void> {
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await page.evaluate(async ({ TICKS, COPIES }) => {
    const w = window as unknown as Hooks;
    type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string; clips: { id: string }[] }[] }[] };
    const p = (await w.__overcut.engine.editing.project()) as P;
    const seq = p.sequences[0]!;
    const v1 = seq.tracks.find((t) => t.kind === "video")!;
    const id = (n: number) => n.toString(16).padStart(32, "0");
    const ops: unknown[] = [{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false }];
    for (let k = 1; k < COPIES; k++) ops.push({ op: "insert_clip", track: v1.id, clip: { id: id(0x9000 + k), media: p.media[0]!.id, start: k * TICKS, source_in: 0, duration: TICKS } });
    await w.__overcutStore.apply(ops);
  }, { TICKS, COPIES });
  await expect(page.locator("#tl-summary")).toContainText(`${COPIES} clips`); // V1 x9 (the first one with its linked sound)
}

test("export resume: reload mid-export, resume, and the file equals an uninterrupted export (exact length, same frames, same bytes)", async ({ page }, info) => {
  test.setTimeout(300_000);
  if (SHOTS) await page.setViewportSize(info.project.name === "phone" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  else test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  await nineClips(page);
  const bytes = readFileSync(CLIP).toString("base64");
  // The file as the media input hands it over (name and modified time from disk): after the reload the app gives the export its kept copy instead,
  // whose modified time is the copy's (W1-2: the resume used to treat that as "a clip's file changed" and start over at 0%).
  const picked = { name: "h264_aac.mp4", lastModified: Math.round(statSync(CLIP).mtimeMs) };

  // 1. Start the export and reload once the first segment is safe (the worker dies with the page).
  const jobId = await page.evaluate(async ({ bytes, s, picked }) => {
    const { engine } = (window as unknown as Hooks).__overcut;
    const p = (await engine.editing.project()) as { media: { id: string }[]; sequences: { id: string }[] };
    const blob = new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], picked.name, { type: "video/mp4", lastModified: picked.lastModified });
    const job = await engine.export.start({ ...s, sequence: p.sequences[0]!.id, sources: { [p.media[0]!.id]: blob } }, { label: "resume test" });
    void job.result.catch(() => undefined);
    return job.id;
  }, { bytes, s: SETTINGS, picked });
  await expect.poll(() => page.evaluate(async () => (await (window as unknown as Hooks).__overcut.engine.export.resumable())[0]?.safeFrames ?? 0), { timeout: 120_000, intervals: [100] }).toBeGreaterThanOrEqual(120);
  const before = await page.evaluate(async () => (await (window as unknown as Hooks).__overcut.engine.export.resumable())[0]!);
  expect(before.id).toBe(jobId);
  expect(before.safeFrames).toBeLessThan(FRAMES); // killed partway, not after the end
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });

  // 2. The app offers to resume it; resuming goes on from the saved segment.
  const chip = page.getByTestId("export-resume-chip");
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await expect(chip).toContainText(`${Math.floor((before.safeFrames / FRAMES) * 100)}%`);
  await chip.click();
  await expect(page.getByTestId("export-resume")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/resume-${info.project.name}.png` });
  await expect(page.getByTestId("export-resume")).toContainText("s of video already done"); // what is kept, said before resuming
  // Every progress value the bar shows from now on (W1-2: a resumed export starts at the saved point, never at 0%).
  await page.evaluate(() => {
    const seen: number[] = ((window as unknown as { __bar: number[] }).__bar = []);
    new MutationObserver(() => {
      const v = document.querySelector('[data-testid="export-progress"]')?.getAttribute("aria-valuenow");
      if (v !== null && v !== undefined && seen[seen.length - 1] !== Number(v)) seen.push(Number(v));
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-valuenow"] });
  });
  await page.getByTestId("export-resume-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
  await expect(page.getByTestId("export-resumed")).toBeVisible(); // "Continued from 44%: 4 s of video kept"
  // While it runs, leaving the page asks first.
  expect(await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
  // A second Export while one runs is queued, with a toast.
  await page.getByTestId("export-another").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-toast")).toHaveText("Added to the export queue (2nd)");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/queued-${info.project.name}.png` });
  // Finish: the resumed job ends (done view), the queued one is cancelled when it starts.
  await expect(page.getByTestId("export-dialog")).toHaveAttribute("data-phase", "done", { timeout: 180_000 });
  await expect(page.getByTestId("export-chip")).toBeVisible(); // the queued one has started
  // Keep a copy of the resumed file: closing the done view frees it.
  await page.evaluate(async (jobId) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-exports");
    const f = await (await dir.getFileHandle(`${jobId}.webm`)).getFile();
    (window as unknown as { __resumed: Blob }).__resumed = new Blob([await f.arrayBuffer()], { type: f.type });
  }, jobId);
  const resumedStats = await page.evaluate(async (jobId) => {
    const jobs = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-exports")).getDirectoryHandle("jobs");
    const dir = await jobs.getDirectoryHandle(jobId);
    let best: { seq: number; output?: { stats: { resumedFrom?: number; encodedFrames?: number }; warnings: string[] } } | null = null;
    for (const n of ["record-0.json", "record-1.json"]) {
      try { const r = JSON.parse(await (await (await dir.getFileHandle(n)).getFile()).text()); if (!best || r.seq > best.seq) best = r; } catch { /* missing slot */ }
    }
    return { stats: best?.output?.stats, warnings: best?.output?.warnings ?? [], bar: (window as unknown as { __bar: number[] }).__bar };
  }, jobId);
  console.log("export resume, resumed run:", JSON.stringify(resumedStats));
  expect(resumedStats.warnings.join(" "), "the resume continued, it did not start over").not.toContain("started over");
  expect(resumedStats.stats?.resumedFrom).toBe(before.safeFrames);
  expect(resumedStats.stats?.encodedFrames, "fewer frames encoded than a full run").toBe(FRAMES - before.safeFrames);
  expect(Math.min(...resumedStats.bar), "the progress after resume starts above 0").toBeGreaterThanOrEqual(Math.floor((before.safeFrames / FRAMES) * 100));
  await page.getByTestId("export-close").click();
  await page.getByTestId("export-chip").click();
  await page.getByTestId("export-cancel").click();
  await expect(page.getByTestId("export-chip")).toHaveCount(0, { timeout: 15_000 });
  expect(await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(false);

  // 3. The resumed file against an uninterrupted export of the same project.
  const r = await page.evaluate(async ({ bytes, s, jobId }) => {
    const { engine } = (window as unknown as Hooks).__overcut;
    void jobId;
    const resumed = (window as unknown as { __resumed: Blob }).__resumed;
    const p = (await engine.editing.project()) as { media: { id: string }[]; sequences: { id: string }[] };
    const blob = new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" });
    const job = await engine.export.start({ ...s, sequence: p.sequences[0]!.id, sources: { [p.media[0]!.id]: blob } });
    const whole = await job.result;
    const wholeFile = await whole.file();
    const sha = async (f: Blob) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))).map((b) => b.toString(16).padStart(2, "0")).join("");
    type H = { info: { video?: { packets: number } }; videoFrame(i: number): Promise<{ kind: string; rgba: Uint8Array; width: number; height: number; release(): void }>; close(): Promise<void> };
    const media = (engine as unknown as { media: { open(b: Blob, o: unknown): Promise<H> } }).media;
    const W = 64, Hh = 36;
    const decode = async (f: Blob) => {
      const h = await media.open(f, { gpu: false, audioRate: 48_000 });
      const n = h.info.video!.packets;
      const out: Float64Array[] = [];
      for (let i = 0; i < n; i++) {
        const fr = await h.videoFrame(i);
        const small = new Float64Array(W * Hh * 3), cnt = new Float64Array(W * Hh);
        for (let y = 0; y < fr.height; y++) for (let x = 0; x < fr.width; x++) {
          const o = Math.min(Hh - 1, Math.floor((y * Hh) / fr.height)) * W + Math.min(W - 1, Math.floor((x * W) / fr.width));
          const k = (y * fr.width + x) * 4;
          for (let c = 0; c < 3; c++) small[o * 3 + c] = small[o * 3 + c]! + fr.rgba[k + c]!;
          cnt[o] = cnt[o]! + 1;
        }
        for (let o = 0; o < W * Hh; o++) for (let c = 0; c < 3; c++) small[o * 3 + c] = small[o * 3 + c]! / cnt[o]!;
        fr.release();
        out.push(small);
      }
      await h.close();
      return out;
    };
    const a = await decode(resumed), b = await decode(wholeFile);
    const mad = (x: Float64Array, y: Float64Array) => { let t = 0; for (let i = 0; i < x.length; i++) t += Math.abs(x[i]! - y[i]!); return t / x.length; };
    const same = a.map((f, i) => (b[i] ? mad(f, b[i]!) : 255));
    const out = { frames: [a.length, b.length], statsFrames: whole.stats.frames, maxSame: Math.max(...same), apart: mad(a[10]!, a[25]!), shaEqual: (await sha(resumed)) === (await sha(wholeFile)), sizes: [resumed.size, wholeFile.size] };
    await whole.remove();
    return out;
  }, { bytes, s: SETTINGS, jobId });
  console.log("export resume:", JSON.stringify({ ...r, resumedFrom: before.safeFrames }));
  expect(r.frames).toEqual([FRAMES, FRAMES]); // exact length
  expect(r.statsFrames).toBe(FRAMES);
  expect(r.maxSame, "resumed vs uninterrupted, worst frame").toBeLessThan(4);
  expect(r.apart, "two different frames of the project differ clearly (the export-parity rule)").toBeGreaterThan(2 * r.maxSame + 2);
  expect(r.shaEqual, `byte-identical (sizes ${r.sizes.join(" vs ")})`).toBe(true);
  expect(errors).toEqual([]);
});

test("W3-2: pause takes effect at the next frame, not the next 4 s segment end, and the resume is exact (every frame, same pictures)", async ({ page }, info) => {
  test.setTimeout(300_000);
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  await nineClips(page);
  const bytes = readFileSync(CLIP).toString("base64");
  const r = await page.evaluate(async ({ bytes, s, FRAMES }) => {
    type Job = { id: string; result: Promise<{ file(): Promise<File>; remove(): Promise<void>; stats: { frames: number; encodedFrames?: number; resumedFrom?: number } }>; onProgress(l: (p: { framesDone: number }) => void): () => void; pause(): void };
    type E = { editing: { project(): Promise<unknown> }; export: { start(s: unknown): Promise<Job>; resume(id: string, src: Record<string, Blob>): Promise<Job> }; media: { open(b: Blob, o: unknown): Promise<H> } };
    type H = { info: { video?: { packets: number } }; videoFrame(i: number): Promise<{ rgba: Uint8Array; width: number; height: number; release(): void }>; close(): Promise<void> };
    const engine = (window as unknown as { __overcut: { engine: E } }).__overcut.engine;
    const p = (await engine.editing.project()) as { media: { id: string }[]; sequences: { id: string }[] };
    const sources = { [p.media[0]!.id]: new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" }) };
    // Pause once a few frames past the first segment end (frame 120): the old pause ran on to frame 240.
    const job = await engine.export.start({ ...s, sequence: p.sequences[0]!.id, sources });
    let askedAt = -1;
    let askedMs = 0;
    job.onProgress((q) => { if (askedAt < 0 && q.framesDone >= 125) { askedAt = q.framesDone; askedMs = performance.now(); job.pause(); } });
    const code = await job.result.then(() => "done", (e: { code?: string }) => e.code);
    const pauseMs = Math.round(performance.now() - askedMs);
    const jobs = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-exports")).getDirectoryHandle("jobs");
    const dir = await jobs.getDirectoryHandle(job.id);
    let rec: { seq: number; safeFrames: number; pausedAt?: number; segmentFrames: number } | null = null;
    for (const n of ["record-0.json", "record-1.json"]) {
      try { const x = JSON.parse(await (await (await dir.getFileHandle(n)).getFile()).text()); if (!rec || x.seq > rec.seq) rec = x; } catch { /* missing slot */ }
    }
    const resumed = await (await engine.export.resume(job.id, sources)).result;
    const whole = await (await engine.export.start({ ...s, sequence: p.sequences[0]!.id, sources })).result;
    const W = 64, Hh = 36;
    const decode = async (f: Blob) => {
      const h = await engine.media.open(f, { gpu: false, audioRate: 48_000 });
      const out: Float64Array[] = [];
      for (let i = 0; i < h.info.video!.packets; i++) {
        const fr = await h.videoFrame(i);
        const small = new Float64Array(W * Hh * 3), cnt = new Float64Array(W * Hh);
        for (let y = 0; y < fr.height; y++) for (let x = 0; x < fr.width; x++) {
          const o = Math.min(Hh - 1, Math.floor((y * Hh) / fr.height)) * W + Math.min(W - 1, Math.floor((x * W) / fr.width));
          for (let c = 0; c < 3; c++) small[o * 3 + c] = small[o * 3 + c]! + fr.rgba[(y * fr.width + x) * 4 + c]!;
          cnt[o] = cnt[o]! + 1;
        }
        for (let o = 0; o < W * Hh; o++) for (let c = 0; c < 3; c++) small[o * 3 + c] = small[o * 3 + c]! / cnt[o]!;
        fr.release();
        out.push(small);
      }
      await h.close();
      return out;
    };
    const a = await decode(await resumed.file()), b = await decode(await whole.file());
    const mad = (x: Float64Array, y: Float64Array) => { let t = 0; for (let i = 0; i < x.length; i++) t += Math.abs(x[i]! - y[i]!); return t / x.length; };
    const out = { code, askedAt, pauseMs, rec, frames: [a.length, b.length], maxSame: Math.max(...a.map((f, i) => (b[i] ? mad(f, b[i]!) : 255))), stats: resumed.stats, total: FRAMES };
    await resumed.remove();
    await whole.remove();
    return out;
  }, { bytes, s: SETTINGS, FRAMES });
  console.log("export pause:", JSON.stringify(r));
  expect(r.code).toBe("paused");
  expect(r.rec!.pausedAt, "the pause ended the segment where it was asked (the early-end path), not at a segment end").toBe(r.rec!.safeFrames);
  expect(r.rec!.safeFrames).toBeGreaterThanOrEqual(r.askedAt);
  expect(r.stats.resumedFrom).toBe(r.rec!.safeFrames);
  expect(r.stats.encodedFrames).toBe(FRAMES - r.rec!.safeFrames);
  expect(r.frames).toEqual([FRAMES, FRAMES]); // exact length
  expect(r.maxSame, "resumed vs uninterrupted, worst frame").toBeLessThan(4);
  expect(errors).toEqual([]);
});
