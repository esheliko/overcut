import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Editing polish round 12 (docs/m4/editing-polish.md), from the sixth persona audit (Daniel, a laptop interview cut; Noa, a phone montage):
 * Delete / Shift+Delete cut the In/Out range when nothing is selected (K2), two splits in a row select the piece between them (K1/K5), and a
 * Media card's "+" adds at the playhead, not at the end (K6).
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "colour_full.mp4");
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";
const SEC = 705_600_000;

interface Clip { id: string; media: string; start: number; duration: number }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[]; frame_rate: { num: number; den: number } }[] };
type Store = { getState(): { project: Proj | null; selection: Set<string>; playhead: number }; setSelection(s: Set<string>): void; setPlayhead(f: number): void };
const store = "__overcutStore";
const project = async (page: Page): Promise<Proj> => (await page.evaluate((k) => ((window as unknown as Record<string, Store>)[k]!).getState().project ?? null, store)) ?? ({ media: [], sequences: [{ tracks: [], frame_rate: { num: 30, den: 1 } }] } as Proj);
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);
const total = async (page: Page, kind: string) => (await lane(page, kind)).reduce((s, c) => s + c.duration, 0) / SEC;
/** The playhead to `sec` seconds (in the sequence's frames). */
const at = async (page: Page, sec: number) => page.evaluate(([k, s]) => {
  const st = (window as unknown as Record<string, Store>)[k as string]!, r = st.getState().project!.sequences[0]!.frame_rate;
  st.setPlayhead(Math.round(((s as number) * r.num) / r.den));
}, [store, sec] as const);
const selection = async (page: Page) => page.evaluate((k) => [...((window as unknown as Record<string, Store>)[k]!).getState().selection], store);

async function boot(page: Page, files: string[], videos = files.length, phone = false): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(videos);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
}
/** Keys go to the editor, not to a field or the Media panel. */
const keys = async (page: Page) => {
  await page.evaluate((k) => ((window as unknown as Record<string, Store>)[k]!).setSelection(new Set()), store);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

test("K2: with nothing selected, Shift+Delete extracts the In/Out range on picture and sound, one undo step", async ({ page }, info) => {
  test.skip(phoneOf(info), "keyboard");
  await boot(page, [A_FILE, A_FILE]);
  const v0 = await total(page, "video"), a0 = await total(page, "audio");
  await keys(page);
  await at(page, 1); await page.keyboard.press("i");
  await at(page, 4); await page.keyboard.press("o");
  await page.keyboard.press("Shift+Delete");
  await expect.poll(() => total(page, "video")).toBeCloseTo(v0 - 3, 1);
  expect(await total(page, "audio")).toBeCloseTo(a0 - 3, 1);
  // no gap: the main track runs from 0 without a hole
  const v = (await lane(page, "video")).sort((x, y) => x.start - y.start);
  expect(v[v.length - 1]!.start + v[v.length - 1]!.duration).toBe(v.reduce((s, c) => s + c.duration, 0));
  await expect(page.getByTestId("tl-range-cut")).toContainText("between the in and out points");
  await page.getByTestId("tl-range-undo").click();
  await expect.poll(() => total(page, "video")).toBeCloseTo(v0, 1);
});

test("K1/K5: S, S selects the piece between the two cuts, and Delete takes only that piece", async ({ page }, info) => {
  test.skip(phoneOf(info), "keyboard");
  await boot(page, [A_FILE, A_FILE]);
  const v0 = await total(page, "video");
  await keys(page);
  await at(page, 1); await page.keyboard.press("s");
  await expect.poll(async () => (await lane(page, "video")).length).toBe(3);
  await at(page, 1.5); await page.keyboard.press("s");
  await expect.poll(async () => (await lane(page, "video")).length).toBe(4);
  const mid = (await lane(page, "video")).find((c) => Math.abs(c.start / SEC - 1) < 0.05)!;
  await expect.poll(() => selection(page)).toContain(mid.id);
  expect(mid.duration / SEC).toBeCloseTo(0.5, 1);
  await page.keyboard.press("Delete");
  await expect.poll(() => total(page, "video")).toBeCloseTo(v0 - 0.5, 1);
});

test("K6: a Media card's + adds at the playhead, then the playhead goes to the new clip's end", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, [A_FILE], 1, phone);
  await page.getByTestId("media-input").setInputFiles([B_FILE]); // a second video stays in the bin ("Added to Media")
  const b = await expect.poll(async () => (await project(page)).media.find((m) => m.name.startsWith("colour_full"))?.id ?? null, { timeout: 20_000 }).not.toBeNull()
    .then(async () => (await project(page)).media.find((m) => m.name.startsWith("colour_full"))!.id);
  await at(page, 0);
  if (phone && !(await page.getByTestId("bin-item").first().isVisible())) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByRole("button", { name: /^Add colour_full.* to the timeline$/ }).click();
  await expect.poll(async () => (await lane(page, "video")).length).toBe(2);
  const v = (await lane(page, "video")).sort((x, y) => x.start - y.start);
  expect(v[0]!.media).toBe(b); // at the playhead (0), not after the first clip
  const r = (await project(page)).sequences[0]!.frame_rate;
  await expect.poll(async () => page.evaluate((k) => ((window as unknown as Record<string, Store>)[k]!).getState().playhead, store))
    .toBe(Math.round(((v[0]!.duration / SEC) * r.num) / r.den));
});
