import { expect, test, type Page } from "@playwright/test";

/**
 * XT-06c (docs/features/usage-log.md): the usage log is on by default (a one-time note says so) and kept on the device; screens, taps and keys
 * show up in plain words, survive a reload as a second visit, save as a JSON file, and never hold typed text. Turning it off asks, deletes it
 * and stays off. No request is made.
 */
const network = (u: string) => /^(https?|wss?):/.test(u);

async function privacy(page: Page) {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByTestId("menu-privacy").click();
  await expect(page.getByTestId("privacy-usage")).toBeVisible();
}

test("the usage log records named actions only, on the device", async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true }));
  await page.goto("/?e2e&usagenotice");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });

  // On by default, and the app says so once.
  await expect(page.getByTestId("usage-notice")).toBeVisible();
  await page.getByTestId("usage-notice-ok").click();
  await expect(page.getByTestId("usage-notice")).toHaveCount(0);
  await privacy(page);
  const keep = page.getByTestId("usage-keep");
  await expect(keep).toBeChecked();
  await expect(page.getByTestId("usage-summary")).toBeVisible();
  await page.keyboard.press("Escape");

  // Typed text never reaches the log: type a word into the command palette's search.
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("zebrafish");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("usage-notice"), "the note shows once").toHaveCount(0);

  const sent: string[] = [];
  // Only the app's own files may load (a lazy chunk when a panel opens): nothing to /api and no other host.
  context.on("request", (r) => { if (network(r.url()) && (new URL(r.url()).host !== new URL(page.url()).host || new URL(r.url()).pathname.startsWith("/api"))) sent.push(r.url()); });
  await privacy(page);
  await expect(page.getByTestId("usage-summary")).toContainText("2 visits");
  await page.getByTestId("usage-show").click();
  const now = page.getByTestId("usage-visit-0");
  await now.locator("summary").click();
  await expect(now).toContainText("Opened privacy dialog");
  await expect(now).toContainText("Tapped menu privacy");
  const older = page.getByTestId("usage-visit-1");
  await older.locator("summary").click();
  await expect(older).toContainText("Pressed Ctrl+k");
  await expect(older).toContainText("Opened palette");
  await expect(older).toContainText("Left the app");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("usage-save").click()]);
  expect(download.suggestedFilename()).toMatch(/^overcut-usage-\d{4}-\d{2}-\d{2}\.json$/);
  const text = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
  const file = JSON.parse(text) as { overcut_usage_log: number; device: string; visits: { app: string; lines: unknown[][] }[] };
  expect(file.overcut_usage_log).toBe(1);
  expect(file.device.length).toBeGreaterThan(5);
  expect(file.visits).toHaveLength(2);
  expect(file.visits[1]!.app).not.toBe("unknown");
  expect(text).not.toContain("zebrafish");

  // Off deletes everything, after asking: "Keep it on" leaves the log as it was.
  await keep.click();
  await expect(page.getByTestId("usage-off-ask")).toBeVisible();
  await expect(keep).toBeChecked();
  await page.getByTestId("usage-off-cancel").click();
  await expect(page.getByTestId("usage-off-ask")).toHaveCount(0);
  await expect(page.getByTestId("usage-summary")).toContainText("2 visits");
  await keep.click();
  await page.getByTestId("usage-off-confirm").click();
  await expect(keep).not.toBeChecked();
  // Only the "off" choice is left, and it holds after a reload.
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("overcut.usage")))).toEqual(["overcut.usage.on"]);
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await privacy(page);
  await expect(page.getByTestId("usage-keep")).not.toBeChecked();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("overcut.usage")))).toEqual(["overcut.usage.on"]);
  expect(sent, "the usage log must never make a request").toEqual([]);
});
