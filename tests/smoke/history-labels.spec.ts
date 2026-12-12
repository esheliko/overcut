import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * FU-9 (M5 lane L): after a crash (a reload with no clean exit) the History panel still names the steps (the engine's journal keeps the steps; their names are kept beside it, in
 * this device's local storage, and used only when they are exactly as many as the recovered steps).
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");
const TPS = 705_600_000;

test("history step names survive a reload", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  // A crash or a killed tab never runs `pagehide`, which is what makes the next open a recovery with its history (a clean exit saves the project and starts
  // the next session's history empty). So the page here never hears it.
  await page.addInitScript(() => {
    const add = window.addEventListener.bind(window) as typeof window.addEventListener;
    window.addEventListener = ((t: string, ...r: unknown[]) => (t === "pagehide" ? undefined : (add as (...a: unknown[]) => void)(t, ...r))) as typeof window.addEventListener;
  });
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(async (TPS) => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { id: string; kind: string; clips: { id: string }[] }[] }[] } }; apply(o: unknown[], c?: number, label?: string): Promise<unknown> } }).__overcutStore;
    const tr = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!;
    await s.apply([{ op: "move", clip: tr.clips[0]!.id, track: tr.id, start: 1 * TPS }], undefined, "Lane L step one");
  }, TPS);
  await page.evaluate(async () => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; apply(o: unknown[], c?: number, label?: string): Promise<unknown> } }).__overcutStore;
    const id = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id;
    await s.apply([{ op: "set_clip_transform", clip: id, transform: { scale_x: { value: 0.5 }, scale_y: { value: 0.5 } } }], undefined, "Lane L step two");
  });
  // The journal is written after each edit: wait until it is durable before the page goes away.
  await page.evaluate(() => (window as unknown as { __overcut: { session: { whenDurable(): Promise<void> } } }).__overcut.session.whenDurable());
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.getByTestId("tl-more").click();
  await page.getByTestId("tl-history").click();
  await expect(page.getByTestId("history-list")).toContainText("Lane L step one");
  await expect(page.getByTestId("history-list")).toContainText("Lane L step two");
});
