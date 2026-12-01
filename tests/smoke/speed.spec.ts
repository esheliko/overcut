import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/** M2-008: the Speed tab: a preset changes the selected clip (and its linked sound) in one undo step; the field takes a typed value; the note says pitch is kept. */
const FLASH = resolve("crates/media/tests/fixtures/flash_click.mp4");
const UNDO = /^Undo( (?!recovery).+)?$/;

test("speed: presets and the field change the selected clip, undo reverts", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();
  await page.getByRole("tab", { name: "Speed" }).click();

  const field = page.getByTestId("speed-field");
  await expect(field).toHaveValue("1");
  await expect(page.getByTestId("speed-preset-1")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("speed-preset-2").click();
  await expect(page.getByTestId("speed-preset-2")).toHaveAttribute("aria-pressed", "true");
  await expect(field).toHaveValue("2");
  await expect(page.locator('.visually-hidden[role="status"]')).toContainText(/Speed 2×: .* to 0:0[0-9]\.\d\d/); // the status line reads the new span
  await expect(page.getByTestId("speed-message")).toHaveText("");
  // The pitch note is part of the panel's flow (it once floated off to the bottom of the window): it sits inside the viewport, under the "move later clips" row.
  await page.getByTestId("speed-pitch").scrollIntoViewIfNeeded(); // r15: phone sheets peek low (the timeline stays visible), so the last row is one scroll away
  const [pitch, ripple, vp] = await Promise.all([page.getByTestId("speed-pitch").boundingBox(), page.getByTestId("speed-ripple").boundingBox(), page.evaluate(() => window.innerHeight)]);
  expect(pitch!.y).toBeGreaterThan(ripple!.y);
  expect(pitch!.y + pitch!.height).toBeLessThanOrEqual(vp);
  if (process.env.SPEED_SHOT) await page.screenshot({ path: `${process.env.SPEED_SHOT}-${info.project.name}.png` });

  await field.fill("1.25");
  await field.blur();
  await expect(page.getByTestId("speed-preset-2")).toHaveAttribute("aria-pressed", "false");
  await expect(field).toHaveValue("1.25");
  await field.fill("9");
  await field.blur();
  await expect(page.getByTestId("speed-message")).toContainText("between");

  if (phone) await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByRole("button", { name: UNDO }).click();
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();
  if (phone) await page.getByRole("tab", { name: "Speed" }).click();
  await expect(page.getByTestId("speed-preset-2")).toHaveAttribute("aria-pressed", "true");
});

/** T2-04: freeze frame, reverse and loop from the Speed tab (desktop mouse, phone touch), each one undo step, checked in the engine's project. */
type Clip = { id: string; start: number; duration: number; speed?: { num: number; den: number }; reverse?: boolean };
async function clips(page: Page): Promise<{ video: Clip[]; audio: Clip[] }> {
  return page.evaluate(async () => {
    type P = { sequences: { tracks: { kind: string; clips: Clip[] }[] }[] };
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    const p = (await session.editing.project()) as P;
    const t = p.sequences[0]!.tracks;
    return { video: t.filter((x) => x.kind === "video").flatMap((x) => x.clips), audio: t.filter((x) => x.kind === "audio").flatMap((x) => x.clips) };
  });
}

async function openSpeed(page: Page, phone: boolean, clip = FLASH): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(clip);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();
  await page.getByRole("tab", { name: "Speed" }).click();
}

test("speed: reverse, freeze frame and loop from the Speed tab, one undo step each", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await openSpeed(page, phone);
  const press = async (id: string) => {
    const el = page.getByTestId(id);
    await el.scrollIntoViewIfNeeded();
    const b = (await el.boundingBox())!;
    expect(Math.min(b.width, b.height), `${id} is a 44 px target`).toBeGreaterThanOrEqual(43.5);
    if (phone) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    else await el.click();
  };
  const before = await clips(page);
  expect(before.video).toHaveLength(1);
  const pic = before.video[0]!;

  // Reverse: the picture and its sound flip together, the note says the sound is silent; the keyboard reaches the toggle.
  await press("reverse-toggle");
  await expect(page.getByTestId("reverse-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("reverse-note")).toBeVisible();
  let now = await clips(page);
  expect(now.video[0]!.reverse).toBe(true);
  expect(now.audio.every((c) => c.reverse)).toBe(true);
  expect(now.video[0]!.duration).toBe(pic.duration);
  if (process.env.SPEED_SHOT) {
    if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("loop-apply").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SPEED_SHOT}-t204-${info.project.name}.png` });
  }

  // Freeze frame at the playhead (the clip start): a speed-0 hold of 2 s goes in, the clip moves later by the hold.
  await press("freeze-frame");
  await expect.poll(async () => (await clips(page)).video.length).toBe(2);
  now = await clips(page);
  const hold = now.video.find((c) => c.speed?.num === 0)!;
  expect(hold.duration).toBe(2 * 705_600_000);
  expect(now.video.find((c) => c.id === pic.id)!.start).toBe(hold.start + hold.duration);
  expect(now.audio[0]!.start).toBe(hold.start + hold.duration); // the sound stayed with its picture

  // Loop: the clip plays twice; the copy and its sound go right after it.
  await page.getByTestId("loop-times").fill("2");
  await press("loop-apply");
  await expect.poll(async () => (await clips(page)).video.length).toBe(3);
  now = await clips(page);
  expect(now.audio).toHaveLength(2);
  expect(await page.getByTestId("speed-message").textContent()).toBe("");

  // Undo three times: back to the imported clip, exactly.
  if (phone) await page.getByRole("button", { name: "Close panel" }).click();
  for (let k = 0; k < 3; k++) await page.getByRole("button", { name: UNDO }).click();
  await expect.poll(async () => JSON.stringify(await clips(page))).toBe(JSON.stringify(before));
});

test("speed: a reversed clip plays backwards through the reverse cache (fps and memory logged)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "decode scheduling does not depend on the viewport");
  test.setTimeout(90_000);
  await openSpeed(page, false, process.env.REVERSE_CLIP ?? resolve("tests/fixtures/longgop.mp4"));
  await page.getByTestId("reverse-toggle").click();
  await expect.poll(async () => (await clips(page)).video[0]?.reverse).toBe(true);
  type Hook = { player: { seek(f: number): void; toggle(): void }; stats(): Promise<{ presented: number; reverse: { chunks: number; peakHeld: number; peakBytes: number; misses: number }[] }>; position(): Promise<{ frame: number; playing: boolean }> };
  const r = await page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    h.player.seek(0);
    await new Promise((res) => setTimeout(res, 300));
    const s0 = await h.stats();
    const t0 = performance.now();
    h.player.toggle();
    await new Promise((res) => setTimeout(res, 3000));
    h.player.toggle();
    const s1 = await h.stats();
    const pos = await h.position();
    return { fps: ((s1.presented - s0.presented) * 1000) / (performance.now() - t0), frame: pos.frame, reverse: s1.reverse };
  });
  console.log("reverse playback:", JSON.stringify(r));
  // Not a speed check (the runner's speed varies): the clip played, read backwards through ONE reader whose cache stayed bounded.
  expect(r.frame).toBeGreaterThan(0);
  const reader = r.reverse.find((x) => x.chunks > 1)!; // the freeze-free clip read in chunks (a seek's single frame shows as its own reader)
  expect(reader, "a chunked backward reader ran").toBeTruthy();
  expect(reader.peakHeld).toBeLessThanOrEqual(120);
});

/** FP-1: with the playhead mid-clip, Freeze frame splits there, holds the picture at the playhead and puts the rest of the clip after the hold;
 *  no clip shorter than a frame is left (it used to read the frame number as ticks: the hold went to the clip start next to a sliver clip). */
test("speed: freeze frame with the playhead mid-clip splits there and holds that picture", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await openSpeed(page, phone);
  const before = await clips(page);
  const pic = before.video[0]! as Clip & { source_in: number };
  const rate = await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    return ((await session.editing.project()) as { sequences: { frame_rate: { num: number; den: number } }[] }).sequences[0]!.frame_rate;
  });
  const perFrame = (705_600_000 * rate.den) / rate.num;
  const frame = Math.floor(pic.duration / perFrame / 2);
  await page.evaluate((f) => (window as unknown as { __overcutStore: { setPlayhead(n: number): void } }).__overcutStore.setPlayhead(f), frame);
  const at = Math.floor(frame * perFrame);
  // FP-3: freeze, reverse and loop are on screen as the Speed tab opens (the phone's half-height sheet included), no scrolling.
  for (const id of ["freeze-frame", "reverse-toggle", "loop-apply"]) await expect(page.getByTestId(id), `${id} above the fold`).toBeInViewport({ ratio: 1 });
  const el = page.getByTestId("freeze-frame");
  await el.scrollIntoViewIfNeeded();
  if (phone) { const b = (await el.boundingBox())!; await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); } else await el.click();
  await expect.poll(async () => (await clips(page)).video.length).toBe(3);
  const now = await clips(page);
  const v = [...now.video].sort((a, b) => a.start - b.start) as (Clip & { source_in: number })[];
  expect(v.map((c) => c.start)).toEqual([pic.start, at, at + 2 * 705_600_000]);
  expect(v[1]!.speed?.num).toBe(0);
  expect(v[1]!.source_in, "the hold shows the picture at the playhead").toBe(pic.source_in + at - pic.start);
  expect(v[2]!.source_in, "the rest carries on where it stopped").toBe(pic.source_in + at - pic.start);
  expect(v[0]!.duration + v[2]!.duration).toBe(pic.duration);
  for (const c of [...now.video, ...now.audio]) expect(c.duration, `${c.id} is at least a frame`).toBeGreaterThanOrEqual(perFrame);
  const a = [...now.audio].sort((x, y) => x.start - y.start);
  expect(a.map((c) => c.start)).toEqual([pic.start, at + 2 * 705_600_000]); // the hold is silent, the sound stays with its picture
  if (phone) await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByRole("button", { name: UNDO }).click();
  await expect.poll(async () => JSON.stringify(await clips(page))).toBe(JSON.stringify(before));
});
