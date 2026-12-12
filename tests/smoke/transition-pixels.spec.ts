import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M4 sim 8 (owner: "transitions seem to be doing nothing"): the picture, not the stored data. Two solid clips (red, then blue, 2 s each at 30 fps,
 * the cut at frame 60); Dissolve picked through the Effects tool. Right after the pick the paused preview shows the blend (the playhead moves half
 * way through the transition); before the cut it is red, after the transition blue; and playing through the cut shows at least one blended frame.
 * Pixels come from the preview Worker's presented frame (`__overcutPreview.rpc({ name: "pixel" })`), not from the project.
 */
const RED = resolve("tests/fixtures/solid-red.mp4");
const BLUE = resolve("tests/fixtures/solid-blue.mp4");

interface C { id: string; start: number; duration: number; transition?: { effect: string; duration: number } }
type Win = {
  __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: C[] }[] }[] }; playhead: number }; setSelection(s: Set<string>): void; setPlayhead(f: number): void };
  __overcutPreview: { rpc(r: unknown): Promise<unknown>; player: { toggle(): void; frame: number; isPlaying?: boolean } };
};
const clips = (page: Page): Promise<C[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips);
const pixel = (page: Page): Promise<number[]> => page.evaluate(() => (window as unknown as Win).__overcutPreview.rpc({ name: "pixel", u: 0.5, v: 0.5 }) as Promise<number[]>);
const isRed = (p: number[]) => p[0]! > 190 && p[2]! < 60;
const isBlue = (p: number[]) => p[2]! > 190 && p[0]! < 60;
const isMix = (p: number[]) => p[0]! > 50 && p[2]! > 50;
const seek = async (page: Page, f: number) => { await page.evaluate((f) => (window as unknown as Win).__overcutStore.setPlayhead(f), f); };

test("a picked Dissolve shows on the paused picture at once, and while playing through the cut", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([RED, BLUE]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone) await page.keyboard.press("Escape"); // the Media sheet
  const [a, b] = await clips(page);
  expect(b!.start).toBe(a!.start + a!.duration);

  // Somewhere far from the cut, on the first clip: red.
  await seek(page, 10);
  await expect.poll(async () => isRed(await pixel(page)), { timeout: 15_000 }).toBe(true);

  // The playhead on the second clip, well after the cut (where the owner stood): blue. Before the fix a pick left it here, so nothing changed.
  await seek(page, 110);
  await expect.poll(async () => isBlue(await pixel(page)), { timeout: 15_000 }).toBe(true);

  // Select the second clip and pick Dissolve in the Effects tool's Transition tab.
  await page.evaluate((id) => (window as unknown as Win).__overcutStore.setSelection(new Set([id])), b!.id);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await page.getByTestId("fx-tab-transition").click();
  await page.getByTestId("transition-dissolve").first().click();
  await expect.poll(async () => (await clips(page))[1]!.transition?.effect).toBe("overcut.dissolve");

  // The playhead went half way through the 1 s transition (frame 60 + 15) and the paused picture is a blend, not red.
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().playhead)).toBe(75);
  await expect.poll(async () => isMix(await pixel(page)), { timeout: 15_000 }).toBe(true);

  // Before the cut: red. After the transition: blue.
  await seek(page, 40);
  await expect.poll(async () => isRed(await pixel(page)), { timeout: 15_000 }).toBe(true);
  await seek(page, 100);
  await expect.poll(async () => isBlue(await pixel(page)), { timeout: 15_000 }).toBe(true);

  // Playing through the cut: at least one presented frame is a blend.
  await seek(page, 45);
  await expect.poll(async () => isRed(await pixel(page)), { timeout: 15_000 }).toBe(true);
  const seen = await page.evaluate(async () => {
    const w = window as unknown as Win;
    const px = () => w.__overcutPreview.rpc({ name: "pixel", u: 0.5, v: 0.5 }) as Promise<number[]>;
    const pos = () => w.__overcutPreview.rpc({ name: "position" }) as Promise<{ frame: number; playing: boolean }>;
    w.__overcutPreview.player.toggle();
    const out: number[][] = [];
    const until = performance.now() + 8000;
    while (performance.now() < until) {
      out.push(await px());
      if ((await pos()).frame >= 100) break;
    }
    if ((await pos()).playing) w.__overcutPreview.player.toggle();
    return out;
  });
  expect(seen.length).toBeGreaterThan(3);
  expect(seen.some(isMix), JSON.stringify(seen.slice(0, 40))).toBe(true);

  // A new Duration typed and committed with Enter: the playhead goes half way through the new length (60 + 24), the cursor stays in the field,
  // so a Delete right after edits the number instead of deleting the selected clip (M4 sim 8).
  await seek(page, 10);
  const num = page.getByTestId("transition-duration-num");
  await num.fill("1.6");
  await num.press("Enter");
  await expect.poll(async () => (await clips(page))[1]!.transition?.duration).toBe(1.6 * 705_600_000);
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().playhead)).toBe(84);
  await expect(num).toBeFocused();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  expect((await clips(page)).length).toBe(2);
  await expect.poll(async () => isMix(await pixel(page)), { timeout: 15_000 }).toBe(true);
});

/**
 * M4 sim 9 (Tal, phone): the FIRST play through a fresh Slide skipped it (the preview stalled ~0.3 s at the cut, then cut straight to the next
 * clip; a second play showed it). The outgoing clip's edge picture, held through the transition, was decoded again from its keyframe by a
 * backward reader on the playback path (which also dropped the clip's running decode feed) instead of being taken from that feed. Fresh page,
 * first play from 1 s before the cut: no backward reader is opened, and a presented frame is split between red and blue (the slide itself).
 */
test("the first play through a fresh Slide shows the slide, without re-decoding the held edge picture", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([RED, BLUE]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone) await page.keyboard.press("Escape");
  const [, b] = await clips(page);
  await page.evaluate((id) => (window as unknown as Win).__overcutStore.setSelection(new Set([id])), b!.id);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await page.getByTestId("fx-tab-transition").click();
  await page.getByTestId("transition-pop-slide").click();
  await expect.poll(async () => (await clips(page))[1]!.transition?.effect).toBe("overcut.slide");
  if (phone) await page.keyboard.press("Escape");

  await seek(page, 30);
  await expect.poll(async () => isRed(await pixel(page)), { timeout: 15_000 }).toBe(true);
  const run = await page.evaluate(async () => {
    const w = window as unknown as Win;
    const at = (u: number) => w.__overcutPreview.rpc({ name: "pixel", u, v: 0.5 }) as Promise<number[]>;
    const pos = () => w.__overcutPreview.rpc({ name: "position" }) as Promise<{ frame: number; playing: boolean }>;
    const readers = async () => ((await w.__overcutPreview.rpc({ name: "stats" })) as { reverse: unknown[] }).reverse.length;
    const before = await readers();
    w.__overcutPreview.player.toggle();
    const seen: number[][][] = [];
    const until = performance.now() + 8000;
    while (performance.now() < until) {
      seen.push([await at(0.15), await at(0.5), await at(0.85)]);
      if ((await pos()).frame >= 100) break;
    }
    if ((await pos()).playing) w.__overcutPreview.player.toggle();
    return { seen, opened: (await readers()) - before };
  });
  expect(run.opened, "backward readers opened while playing forward through the transition").toBe(0);
  const split = (s: number[][]) => s.some(isRed) && s.some(isBlue);
  expect(run.seen.some(split), JSON.stringify(run.seen.slice(0, 60))).toBe(true);
});

/**
 * Owner, 2026-12-12 night: "Dissolve was applied to a clip, its start was played, and nothing seemed to happen." A transition on a clip with
 * nothing before it (the only clip, the first one, one after a gap) was skipped by the compositor (no outgoing layer), and the picked card kept
 * the focus, so Space pressed the card again (the playhead jumped back to the middle of the transition) instead of playing. Now such a
 * transition runs from an empty picture (a dissolve fades in from black), and Space after a picked card plays.
 */
test("a Dissolve on a clip with nothing before it fades in from black, and Space plays it", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([RED]);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone) await page.keyboard.press("Escape");
  const [a] = await clips(page);
  await seek(page, 40);
  await expect.poll(async () => isRed(await pixel(page)), { timeout: 15_000 }).toBe(true);

  await page.evaluate((id) => (window as unknown as Win).__overcutStore.setSelection(new Set([id])), a!.id);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await page.getByTestId("fx-tab-transition").click();
  await page.getByTestId("transition-dissolve").first().click();
  await expect.poll(async () => (await clips(page))[0]!.transition?.effect).toBe("overcut.dissolve");

  // Paused half way through: the clip is part way in from black (before the fix: full red, the transition ignored).
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().playhead)).toBe(15);
  const dim = (p: number[]) => p[0]! > 40 && p[0]! < 225 && p[2]! < 60;
  await expect.poll(async () => dim(await pixel(page)), { timeout: 15_000 }).toBe(true);
  await seek(page, 0);
  await expect.poll(async () => (await pixel(page))[0]! < 30, { timeout: 15_000 }).toBe(true);

  // The picked card gave the focus back: Space plays from the start (it does not pick the card again) and the picture rises from black to red.
  if (!phone) await expect(page.getByTestId("transition-dissolve").first()).not.toBeFocused();
  if (phone) await page.keyboard.press("Escape");
  if (!phone) await page.keyboard.press("Space");
  const seen = await page.evaluate(async (phone) => {
    const w = window as unknown as Win;
    const px = () => w.__overcutPreview.rpc({ name: "pixel", u: 0.5, v: 0.5 }) as Promise<number[]>;
    const pos = () => w.__overcutPreview.rpc({ name: "position" }) as Promise<{ frame: number; playing: boolean }>;
    if (phone) w.__overcutPreview.player.toggle();
    const out: number[][] = [];
    const until = performance.now() + 8000;
    while (performance.now() < until) {
      out.push(await px());
      if ((await pos()).frame >= 40) break;
    }
    if ((await pos()).playing) w.__overcutPreview.player.toggle();
    return out;
  }, phone);
  expect(seen.some(dim), JSON.stringify(seen.slice(0, 40))).toBe(true);
  expect(seen.some(isRed), JSON.stringify(seen.slice(-10))).toBe(true);
});
