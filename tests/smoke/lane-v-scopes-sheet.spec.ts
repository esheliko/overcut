import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/** M5 lane V, FP5-3: on a phone the scopes are one compact row that sticks under the Effects sheet's tabs, so a colour slider is tuned with its scope in view. */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } };

test("phone: the scopes card is short and stays in view while the Colour tab scrolls", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the compact card is the phone sheet's");
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => { const s = (window as unknown as Win).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects" }).click();
  await page.getByTestId("fx-tab-colour").click();
  await page.keyboard.press("Alt+v");
  const card = page.getByTestId("scopes");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.height).toBeLessThan(125); // was 199 px at 360x640
  const pic = (await page.locator(".canvas").boundingBox())!;
  expect(pic.height).toBeGreaterThan(150); // the picture keeps its size
  for (const id of ["scopes-waveform", "scopes-parade", "scopes-vector", "scopes-histogram", "scopes-close"]) { const b = (await page.getByTestId(id).boundingBox())!; expect(b.height).toBeGreaterThanOrEqual(43.5); expect(b.width).toBeGreaterThanOrEqual(43.5); }
  // Scroll the tab: the card stays where it is, under the tabs.
  await page.getByTestId("fx-tool").evaluate((el) => { for (let n: HTMLElement | null = el as HTMLElement; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 20 && getComputedStyle(n).overflowY !== "visible") { n.scrollTop = 120; break; } });
  await page.waitForTimeout(300);
  const tabs = (await page.getByRole("tablist", { name: /./ }).first().boundingBox())!;
  const now = (await card.boundingBox())!;
  expect(now.y - (tabs.y + tabs.height)).toBeLessThan(16); // stuck right under the tabs, not scrolled away
  expect(now.y + now.height).toBeGreaterThan(tabs.y + tabs.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
