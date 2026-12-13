import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * M3 AU-02 mixer (`docs/features/mixer.md`), desktop and phone: the Audio tool opens the mixer (rail / tool strip; also the timeline's More menu and
 * the palette on desktop) with a strip per audio track and the master; lowering A2 by 12 dB in the mixer exports a file 12 dB quieter (the
 * production export pipeline, then the file decoded again); the fader is reachable and named from the keyboard; every control is 44 px; the track
 * meters move while playing, and what that costs per frame is printed.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s, testsrc + sine
const BYTES = readFileSync(CLIP).toString("base64");

type Win = {
  __overcut: { engine: { editing: { project(): Promise<unknown> } } };
  __overcutStore: { apply(o: unknown[]): Promise<unknown> };
};
type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string; name: string; gain_db?: number; muted: boolean; clips: { id: string; link?: string }[] }[] }[] };

async function open(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // A2: the same sound again on a second audio track (not linked), so the mix has two tracks to balance.
  await page.evaluate(async () => {
    const w = window as unknown as Win;
    const p = (await w.__overcut.engine.editing.project()) as P & { sequences: { tracks: { clips: Record<string, unknown>[] }[] }[] };
    const seq = p.sequences[0]!;
    const a1 = seq.tracks.find((t) => t.kind === "audio")!;
    const id = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const clip: Record<string, unknown> = { ...(a1.clips[0] as Record<string, unknown>), id: id() };
    delete clip["link"];
    await w.__overcutStore.apply([{ op: "add_track", sequence: seq.id, index: seq.tracks.length, track: { id: id(), kind: "audio", name: "A2", muted: false, locked: false, clips: [clip] } }]);
  });
}

async function project(page: Page): Promise<P> {
  return page.evaluate(async () => (await (window as unknown as Win).__overcut.engine.editing.project()) as P);
}

/** Export the project as it is; RMS of the decoded sound over 0.1-0.9 s (both channels). */
async function exportedRms(page: Page): Promise<number> {
  return page.evaluate(async (bytes) => {
    type Engine = {
      editing: { project(): Promise<unknown> };
      export: { start(s: unknown): Promise<{ result: Promise<{ file(): Promise<File>; remove(): Promise<void> }> }> };
      media: { open(b: Blob, o: unknown): Promise<{ audio(start: number, count: number): Promise<Float32Array>; close(): Promise<void> }> };
    };
    const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
    const p = (await engine.editing.project()) as { media: { id: string }[]; sequences: { id: string }[] };
    const blob = new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" });
    const job = await engine.export.start({ sequence: p.sequences[0]!.id, sources: { [p.media[0]!.id]: blob }, container: "webm", videoCodec: "vp9", videoBitrate: 1_000_000, hardware: "prefer-software", creationTime: 1_700_000_000_000 });
    const res = await job.result;
    const h = await engine.media.open(await res.file(), { gpu: false, audioRate: 48_000 });
    const pcm = await h.audio(0, 48_000);
    await h.close();
    await res.remove();
    let s = 0, n = 0;
    for (let i = Math.floor(0.1 * 48_000) * 2; i < Math.floor(0.9 * 48_000) * 2 && i < pcm.length; i++) { s += pcm[i]! * pcm[i]!; n++; }
    return Math.sqrt(s / Math.max(1, n));
  }, BYTES);
}

test("mixer: open it, lower A2 by 12 dB, and the export is 12 dB quieter", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(240_000);
  await open(page, phone);
  // Open the mixer from the Audio tool: the tool strip on a phone, the rail on desktop.
  if (phone) await page.getByTestId("strip-audio").click();
  else await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio" }).click();
  const mixer = page.getByTestId("mixer");
  await expect(mixer).toBeVisible();
  const a1 = page.getByTestId("mixer-strip-A1");
  const a2 = page.getByTestId("mixer-strip-A2");
  await expect(a1).toBeVisible();
  await expect(a2).toBeVisible();
  await expect(page.getByTestId("mixer-master")).toBeVisible();
  await expect(a2.getByRole("slider", { name: "A2 level" })).toHaveAttribute("aria-valuetext", "0.0 dB");
  // Every control of a strip is a 44 px target, nothing sticks out of the page.
  for (const sel of ["mixer-mute-A2", "mixer-solo-A2", "mixer-db-A2"]) {
    const b = (await page.getByTestId(sel).boundingBox())!;
    expect(b.height, sel).toBeGreaterThanOrEqual(44);
  }
  expect((await page.getByTestId("mixer-mute-A2").boundingBox())!.width).toBeGreaterThanOrEqual(44);
  expect((await a2.locator(".mx-fader").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(`mixer-${info.project.name}.png`) });

  // Only A2 is heard (A1 muted from its strip): the reference level.
  await page.getByTestId("mixer-mute-A1").click({ timeout: 10_000 });
  await expect(page.getByTestId("mixer-mute-A1")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await project(page)).sequences[0]!.tracks.find((t) => t.name === "A1")!.muted).toBe(true);
  const before = await exportedRms(page);
  expect(before, "the test clip has sound").toBeGreaterThan(0.01);

  // Lower A2 by 12 dB: type it into the strip's dB field.
  const db = page.getByTestId("mixer-db-A2");
  await db.click({ timeout: 10_000 });
  await db.fill("-12", { timeout: 10_000 });
  await db.press("Enter");
  await expect(a2).toHaveAttribute("data-gain", "-12");
  await expect(db).toHaveValue("−12.0 dB");
  expect((await project(page)).sequences[0]!.tracks.find((t) => t.name === "A2")!.gain_db).toBe(-12);
  // The keyboard reaches the fader by its name and moves it in 0.5 dB steps.
  const fader = a2.getByRole("slider", { name: "A2 level" });
  await fader.focus({ timeout: 10_000 });
  await page.keyboard.press("ArrowUp");
  await expect(a2).toHaveAttribute("data-gain", "-11.5");
  await page.keyboard.press("ArrowDown");
  await expect(a2).toHaveAttribute("data-gain", "-12");

  const after = await exportedRms(page);
  const drop = 20 * Math.log10(after / before);
  console.log(`mixer export (${info.project.name}): A2 at 0 dB rms ${before.toFixed(4)}, at -12 dB rms ${after.toFixed(4)}, drop ${drop.toFixed(2)} dB`);
  expect(drop).toBeGreaterThan(-13);
  expect(drop).toBeLessThan(-11);
});

test("mixer: the track meters move while playing; cost per frame with the mixer open", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(120_000);
  await open(page, phone);
  if (phone) await page.getByTestId("strip-audio").click();
  else {
    // Desktop: the timeline's More menu opens it too.
    await page.getByTestId("tl-more").click();
    await page.getByTestId("tl-mixer").click();
  }
  const mixer = page.getByTestId("mixer");
  await expect(mixer).toBeVisible();
  const a1 = page.getByTestId("mixer-strip-A1");
  const a2 = page.getByTestId("mixer-strip-A2");
  // A1 at -inf: its bar stays down while A2 plays.
  await page.getByTestId("mixer-db-A1").fill("-inf");
  await page.getByTestId("mixer-db-A1").press("Enter");
  await expect(a1).toHaveAttribute("data-gain", "-60");
  if (phone && (await page.getByTestId("sheet-scrim").count()) > 0) await page.getByTestId("sheet-scrim").click();
  const playBtn = page.getByRole("toolbar", { name: "Playback" }).getByRole("button", { name: "Play" });
  // Frame pacing while it plays with the mixer open (main thread: the mixer's own paint is in data-cost-us).
  await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[] };
    w.__gaps = [];
    let last = performance.now();
    const tick = (t: number) => { w.__gaps.push(t - last); last = t; if (w.__gaps.length < 600) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  // EP-12: the mixer sheet stays open at half over the strip while Play is tapped; reopen it only if it closed.
  if (phone) { await playBtn.tap(); if (!(await mixer.isVisible())) await page.getByTestId("strip-audio").click(); } else await playBtn.click();
  await expect.poll(async () => Number((await a2.getAttribute("data-peak")) || "-999"), { timeout: 10_000 }).toBeGreaterThan(-40);
  expect(Number((await a1.getAttribute("data-peak")) || "-999")).toBeLessThan(-80);
  await expect.poll(async () => Number((await mixer.getAttribute("data-cost-us")) || "-1"), { timeout: 5_000 }).toBeGreaterThan(-1);
  const cost = Number(await mixer.getAttribute("data-cost-us"));
  const gaps = await page.evaluate(() => (window as unknown as { __gaps: number[] }).__gaps.slice(5).sort((a, b) => a - b));
  const mean = gaps.reduce((s, g) => s + g, 0) / Math.max(1, gaps.length);
  const p95 = gaps[Math.floor(gaps.length * 0.95)] ?? 0;
  console.log(`mixer meters (${info.project.name}): A2 ${await a2.getAttribute("data-peak")} dBFS, ${cost} us per frame, frame interval mean ${mean.toFixed(1)} ms p95 ${p95.toFixed(1)} ms`);
  expect(cost).toBeLessThan(1000);
});

test("mixer: the palette's Open the mixer", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the palette is the desktop path; the phone uses the tool strip");
  await open(page, false);
  await page.getByTestId("palette-open").click();
  await page.keyboard.type("mixer");
  await page.getByRole("option", { name: /Open the mixer/ }).click();
  await expect(page.getByTestId("mixer")).toBeVisible();
  await expect(page.getByTestId("mixer-strip-A2")).toBeVisible();
});
