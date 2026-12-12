import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Editing polish round 13 (docs/m4/editing-polish.md), from the final persona audit (Avi, a first-timer on a phone; Maya, a YouTuber on a
 * laptop): the transition picker opens on Popular with Dissolve ("a soft fade") first and in sight (A4, M3), and cutting an In/Out range leaves
 * the music whole (M1).
 */
const CLIP = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const TONE = resolve("crates/media/tests/fixtures", "tone.mp3");
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";
const SEC = 705_600_000;

interface Clip { id: string; media: string; start: number; duration: number; link?: string | null; transition?: { effect: string } }
interface Track { kind: string; clips: Clip[] }
type Proj = { sequences: { tracks: Track[]; frame_rate: { num: number; den: number } }[] };
type Store = { getState(): { project: Proj | null }; setSelection(s: Set<string>): void; setPlayhead(f: number): void };
type W = { __overcutStore: Store };
const tracks = async (page: Page): Promise<Track[]> => (await page.evaluate(() => (window as unknown as W).__overcutStore.getState().project?.sequences[0]?.tracks ?? []));
const vclips = async (page: Page) => (await tracks(page)).filter((t) => t.kind === "video").flatMap((t) => t.clips).sort((a, b) => a.start - b.start);

async function boot(page: Page, phone: boolean, files: string[]): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await vclips(page)).length, { timeout: 30_000 }).toBe(files.filter((f) => f === CLIP).length);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}

test("A4/M3: the transition picker opens on Popular, Dissolve first and in sight, said to be a fade", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [CLIP, CLIP]);
  const [a] = await vclips(page);
  await page.evaluate((id) => (window as unknown as W).__overcutStore.setSelection(new Set([id])), a!.id);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await page.getByTestId("fx-tab-transition").click();
  const pop = page.getByTestId("transition-popular");
  await expect(pop).toBeVisible();
  const first = pop.locator(".tp-card").first();
  await expect(first).toHaveAttribute("data-testid", "transition-pop-dissolve");
  await expect(first).toContainText("A soft fade");
  await expect(first).toBeInViewport();
  await first.click();
  await expect.poll(async () => (await vclips(page))[1]!.transition?.effect).toBe("overcut.dissolve");
  // typing a search does not move Popular (no jump under the pointer)
  const y = (await pop.boundingBox())!.y;
  await page.getByTestId("transition-search").fill("slide");
  expect((await pop.boundingBox())!.y).toBeCloseTo(y, 0);
});

test("M1: Shift+Delete on an In/Out range leaves the music whole", async ({ page }, info) => {
  test.skip(phoneOf(info), "keyboard");
  await boot(page, false, [CLIP, CLIP, TONE]);
  const music = async () => (await tracks(page)).filter((t) => t.kind === "audio").flatMap((t) => t.clips).filter((c) => !c.link);
  await expect.poll(async () => (await music()).length, { timeout: 20_000 }).toBe(1);
  const m0 = (await music())[0]!;
  const v0 = (await vclips(page)).reduce((s, c) => s + c.duration, 0);
  await page.evaluate(() => { (window as unknown as W).__overcutStore.setSelection(new Set()); (document.activeElement as HTMLElement | null)?.blur(); });
  const at = (s: number) => page.evaluate((s) => { const st = (window as unknown as W).__overcutStore, r = st.getState().project!.sequences[0]!.frame_rate; st.setPlayhead(Math.round((s * r.num) / r.den)); }, s);
  await at(1); await page.keyboard.press("i");
  await at(2); await page.keyboard.press("o");
  await page.keyboard.press("Shift+Delete");
  await expect.poll(async () => (await vclips(page)).reduce((s, c) => s + c.duration, 0)).toBeLessThan(v0);
  const m = await music();
  expect(m.length).toBe(1);
  expect(m[0]!.start).toBe(m0.start);
  expect(m[0]!.duration).toBe(m0.duration);
  expect(((v0 - (await vclips(page)).reduce((s, c) => s + c.duration, 0)) / SEC)).toBeCloseTo(1, 1);
});
