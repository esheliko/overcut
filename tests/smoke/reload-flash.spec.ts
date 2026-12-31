import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * W1-6: after a reload, media whose kept copy comes back never flashes "File not found" / "Media missing" first. The cards read "Reading…" until
 * the reopen attempt has actually failed. A MutationObserver installed before the page's own scripts records every missing state ever shown.
 */
const fixture = (n: string) => resolve("crates/media/tests/fixtures", n);

async function open(page: Page) {
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}

const keptCount = (page: Page) => page.evaluate(async () => {
  let n = 0;
  try {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
    // @ts-expect-error async iteration of a directory handle
    for await (const h of d.values()) if (h.name.endsWith(".json")) n++;
  } catch { /* none */ }
  return n;
});

test("a clip that comes back after a reload never shows as missing on the way", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await open(page);
  await page.getByTestId("media-input").setInputFiles([fixture("h264_aac.mp4"), fixture("tone.mp3")]);
  await expect(page.locator('[data-testid="bin-item"][data-status="ready"]')).toHaveCount(2, { timeout: 20_000 });
  await expect.poll(() => keptCount(page), { timeout: 20_000 }).toBe(2);

  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __missing: string[] }).__missing = seen;
    const check = () => {
      if (document.querySelector('[data-testid="bin-item"][data-status="offline"]')) seen.push("bin offline");
      if (document.querySelector('[data-testid="media-missing"]')) seen.push("preview missing");
      if (document.querySelector('[data-testid="offline-note"]')) seen.push("offline note");
      if (/File not found|Media missing|Pick this project/.test(document.body?.innerText ?? "")) seen.push("text");
    };
    new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  await page.reload();
  await open(page);
  await expect(page.locator('[data-testid="bin-item"][data-status="ready"]')).toHaveCount(2, { timeout: 20_000 });
  await page.waitForTimeout(500); // anything late would show now
  expect(await page.evaluate(() => [...new Set((window as unknown as { __missing: string[] }).__missing)])).toEqual([]);
});
