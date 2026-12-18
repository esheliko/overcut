import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M12 (lane L): a speed change on a clip offers to move the overlays and titles over it by the same factor (one undo step); the offer is not shown on Undo.
 * A 3 s clip with a 1 s overlay at 1 to 2 s on a track above; at 2x the clip is 1.5 s and the overlay, once offered and accepted, is 0.5 s at 0.5 s.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s
const TPS = 705_600_000;

type Clip = { id: string; start: number; duration: number };
type Store = { getState(): { project: { sequences: { id: string; tracks: { id: string; kind: string; clips: Clip[] }[] }[] } }; apply(o: unknown[], c?: number, label?: string): Promise<unknown>; undo(): Promise<unknown> };

test("a speed change offers to move the overlays over the clip with it", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const ids = await page.evaluate(async (TPS) => {
    const s = (window as unknown as { __overcutStore: Store }).__overcutStore;
    const seq = s.getState().project.sequences[0]!;
    const v1 = seq.tracks.find((t) => t.kind === "video")!;
    const media = (await (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ media: { id: string }[] }> } } } }).__overcut.session.editing.project()).media[0]!.id;
    const hex = (n: number) => n.toString(16).padStart(32, "0");
    await s.apply([
      { op: "add_track", sequence: seq.id, index: 0, track: { id: hex(0x7001), kind: "video", name: "V2", muted: false, locked: false, clips: [] } },
      { op: "insert_clip", track: hex(0x7001), clip: { id: hex(0x7002), media, start: 1 * TPS, source_in: 0, duration: 1 * TPS } },
    ]);
    return { clip: v1.clips[0]!.id, overlay: hex(0x7002) };
  }, TPS);
  const overlay = () => page.evaluate((id) => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project.sequences[0]!.tracks.flatMap((t) => t.clips).find((c) => c.id === id)!, ids.overlay);
  await page.evaluate(async (id) => {
    await (window as unknown as { __overcutStore: Store }).__overcutStore.apply([{ op: "set_clip_speed", clip: id, speed: { num: 2, den: 1 }, ripple: false, links: true }]);
  }, ids.clip);
  await expect(page.getByTestId("tl-speed-follow")).toBeVisible();
  expect(await overlay()).toMatchObject({ start: 1 * TPS, duration: 1 * TPS }); // not moved until asked
  await page.getByTestId("tl-speed-follow-go").click();
  await expect.poll(overlay).toMatchObject({ start: 0.5 * TPS, duration: 0.5 * TPS });
  // Undo takes the follow back in one step, and does not offer again
  await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.undo());
  await expect.poll(overlay).toMatchObject({ start: 1 * TPS, duration: 1 * TPS });
  await expect(page.getByTestId("tl-speed-follow")).toHaveCount(0);
});
