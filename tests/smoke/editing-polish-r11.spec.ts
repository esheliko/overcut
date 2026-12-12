import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Editing polish round 11 (docs/m4/editing-polish.md), from the sixth persona audit (Noa, a 360x640 phone birthday montage; Daniel, a laptop
 * interview cut): photos come in at 3 s (N1), the selected music offers Beats (N2), a photo's toolbar has no Speed (N17), the lower third keeps
 * its role line when a name is typed (K10), and the fades are full rows on a phone (N14).
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

interface Clip { id: string; media: string; start: number; duration: number; transform?: { position_y?: { value: number } } }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);

async function boot(page: Page, phone: boolean, files: string[], videos = files.length): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(videos);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const close = page.getByRole("button", { name: "Close panel" }).first();
  if (phone && (await close.isVisible())) await close.click({ timeout: 5_000 }).catch(() => undefined); // it may be closing by itself
}

const sel = (page: Page, ids: string[]) => page.evaluate((ids) => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set(ids)), ids);
const STILL = resolve("crates/media/tests/fixtures", "still_red.png");
const SEC = 705_600_000;

test("N1: a photo comes in at 3 s", async ({ page }, info) => {
  await boot(page, phoneOf(info), [A_FILE, STILL], 2);
  const still = (await project(page)).media.find((m) => m.name.endsWith(".png"))!;
  const clip = (await lane(page, "video")).find((c) => c.media === still.id)!;
  expect(clip.duration / SEC).toBeCloseTo(3, 2);
});

test("K10: typing a name into the Name and role lower third keeps its role line", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE]);
  await page.keyboard.press("Escape");
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("button", { name: /^Text$/ }).first().click();
  await page.getByTestId("text-template-lower_third").click();
  const words = page.getByTestId("text-words");
  await expect(words).toBeFocused();
  await page.keyboard.type("Dana Levi");
  await expect(words).toHaveValue("Dana Levi\nPresenter");
});

test("N2, N17, N14: on a phone the selected music offers Beats and full-width fades; a photo has no Speed", async ({ page }, info) => {
  test.skip(!phoneOf(info), "the phone's tool strip and sheet");
  await boot(page, true, [A_FILE, STILL], 2);
  const sound = (await lane(page, "audio"))[0]!;
  await sel(page, [sound.id]);
  await expect(page.getByTestId("strip-beats")).toBeVisible();
  await expect(page.getByTestId("strip-crop")).toHaveCount(0);
  await page.getByTestId("strip-volume").click();
  const fades = page.getByTestId("audio-fades").locator(".insp-field");
  await expect(fades).toHaveCount(2);
  const [a, b] = [(await fades.nth(0).boundingBox())!, (await fades.nth(1).boundingBox())!];
  expect(Math.abs(b.x - a.x)).toBeLessThan(2); // one under the other, not side by side
  expect(b.y).toBeGreaterThan(a.y + 20);
  expect(a.width).toBeGreaterThan(250);
  await page.getByRole("button", { name: "Close panel" }).first().click();
  const still = (await project(page)).media.find((m) => m.name.endsWith(".png"))!;
  await sel(page, [(await lane(page, "video")).find((c) => c.media === still.id)!.id]);
  await expect(page.getByTestId("strip-length")).toBeVisible(); // M5 lane N: Length took a strip slot, so a photo's Crop is under More
  await expect(page.getByTestId("strip-speed")).toHaveCount(0);
  await page.getByTestId("strip-more").click();
  await expect(page.getByTestId("strip-more-menu").getByTestId("strip-crop")).toBeVisible();
  await expect(page.getByTestId("strip-speed")).toHaveCount(0);
});
