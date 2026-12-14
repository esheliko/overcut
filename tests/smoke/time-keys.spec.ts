import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

const CLIP = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound

// M5 lane AC, M5P-1: In and Out points land at the playhead's own time (and say it in the player's timecode) in a 25 and a 23.976 fps project.
const SEC = 705_600_000;
type Store = { getState(): { project: { sequences: { id: string; range?: { start: number; end: number } | null; frame_rate: { num: number; den: number } }[] } | null }; setPlayhead(f: number): void; apply(ops: unknown[]): Promise<unknown> };
const RATES = [{ name: "25", num: 25, den: 1, nominal: 25 }, { name: "23.976", num: 24000, den: 1001, nominal: 24 }];

for (const r of RATES) {
  test(`In and Out in a ${r.name} fps project: stored ticks and notice match the playhead (M5P-1)`, async ({ page }) => {
    await page.goto("/?e2e=bare");
    await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
    if (test.info().project.name === "phone") await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
    await page.getByTestId("media-input").setInputFiles(CLIP);
    await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
    const live = page.locator('[data-announcer="polite"]');
    await page.evaluate(async (rate) => {
      const s = (window as unknown as Record<string, Store>).__overcutStore!;
      const seq = s.getState().project!.sequences[0]!;
      await s.apply([{ op: "set_canvas", sequence: seq.id, frame_rate: { num: rate.num, den: rate.den }, resolution: { width: 1280, height: 720 }, size_fixed: true, rate_fixed: true }]);
    }, r);
    await expect.poll(() => page.evaluate(() => (window as unknown as Record<string, Store>).__overcutStore!.getState().project!.sequences[0]!.frame_rate.num)).toBe(r.num);
    const pick = async (id: string) => { await page.getByTestId("tl-more").click(); await page.getByTestId(id).click(); };
    const at = () => page.evaluate(() => (window as unknown as Record<string, { getState(): { playhead: number } }>).__overcutStore!.getState().playhead);
    // On a slow runner the preview finishing its load used to put the playhead back to 0 right after the seek: seek, let it settle, and make sure it held.
    const seek = async (f: number) => {
      await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
      await expect(async () => {
        await page.evaluate((n) => (window as unknown as Record<string, Store>).__overcutStore!.setPlayhead(n), f);
        await page.waitForTimeout(250);
        expect(await at()).toBe(f);
      }).toPass({ timeout: 15_000 });
    };
    const range = () => page.evaluate(() => (window as unknown as Record<string, Store>).__overcutStore!.getState().project!.sequences[0]!.range ?? null);
    const frameSec = (r.den) / r.num; // seconds in one frame
    await seek(r.nominal * 2); // 2 s 0 frames in the player
    await pick("tl-range-in");
    await expect(live).toContainText("In point set at 00:00:02:00");
    await seek(r.nominal * 4 + 12);
    await pick("tl-range-out");
    await expect(live).toContainText("Out point set at 00:00:04:12");
    const got = (await range())!;
    expect(Math.abs(got.start / SEC - r.nominal * 2 * frameSec)).toBeLessThan(0.001);
    expect(Math.abs(got.end / SEC - (r.nominal * 4 + 12) * frameSec)).toBeLessThan(0.001);
  });
}

// M5P-5: a J cut. A clip with its sound is split; Alt-drag on the SOUND's edge at the cut moves only the sound's cut, the picture's cut stays.
test("Alt-drag on the sound's edge at a linked cut rolls the sound alone (J cut)", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "mouse and keyboard");
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  type Clip = { start: number; duration: number };
  const kinds = () => page.evaluate(() => {
    const p = (window as unknown as Record<string, Store>).__overcutStore!.getState().project as unknown as { sequences: { tracks: { kind: string; clips: Clip[] }[] }[] };
    const cut = (kind: string) => p.sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips).sort((a, b) => a.start - b.start).map((c) => c.start);
    return { video: cut("video"), audio: cut("audio") };
  });
  await page.evaluate(() => (window as unknown as Record<string, Store>).__overcutStore!.setPlayhead(30 * 1));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("s");
  await expect.poll(async () => (await kinds()).audio.length).toBe(2);
  const before = await kinds();
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  await expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); pps = Number(await canvas.getAttribute("data-pps")); return a === pps && pps > 0; }).toBe(true);
  const box = (await canvas.boundingBox())!;
  const cutSec = before.audio[1]! / SEC;
  const x = box.x + 48 + (await originShift(page)) + cutSec * pps, y = box.y + 30 + 60 + 30; // the sound lane is the second row
  await page.keyboard.down("Alt");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 0.2 * pps, y, { steps: 4 });
  await page.mouse.move(x - 0.4 * pps, y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect.poll(async () => (await kinds()).audio[1]).toBeLessThan(before.audio[1]!);
  const after = await kinds();
  expect(after.video, "the picture keeps its cut").toEqual(before.video);
  expect(after.audio[1]! / SEC).toBeCloseTo(cutSec - 0.4, 1);
});
