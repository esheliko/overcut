import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Editing polish round 5 (docs/m4/editing-polish.md), the rest of the second persona audit (docs/m4/editing-polish/lior.md, ruth.md):
 * L13/L14/R18 a notice never lands on the timeline a person is working on: with a phone sheet up it goes on the picture's foot, at once.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

interface Clip { id: string; media: string; start: number; duration: number; transform?: { position_y?: { value: number } } }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);

async function boot(page: Page, phone: boolean, files: string[]): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(files.length);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}

async function selectFirst(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
}

test("L13: with a phone sheet up, a notice shows at once on the picture's foot, not over the ruler, the playhead or the clip", async ({ page }, info) => {
  test.skip(!phoneOf(info), "a phone sheet");
  await boot(page, true, [A_FILE, B_FILE]);
  await selectFirst(page);
  await page.getByTestId("strip-speed").click();
  await expect(page.locator('.library[data-open="true"]')).toBeVisible();
  await page.waitForTimeout(400); // the sheet settles
  const toast = page.locator(".toast[data-host]");
  await expect(toast).toHaveText(/^$/, { timeout: 8_000 }); // the import's canvas note has gone
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("s"); // the playhead is at 0, the clip's edge: "Nothing to split here"
  // At once: it does not wait unseen for a slot (it waited 1.5 s, then covered the ruler and the clip).
  await expect(toast).toContainText("Nothing to split", { timeout: 600 });
  await expect(toast).not.toHaveAttribute("data-wait", "", { timeout: 600 });
  const t = (await toast.boundingBox())!, cv = (await page.getByTestId("timeline-canvas").boundingBox())!, st = (await page.locator(".stage-view").boundingBox())!;
  const meets = (a: typeof t, b: typeof t) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(meets(t, cv), `notice ${JSON.stringify(t)} on the timeline ${JSON.stringify(cv)}`).toBe(false);
  expect(t.y).toBeGreaterThanOrEqual(st.y);
  expect(t.y + t.height).toBeLessThanOrEqual(st.y + st.height);
});
