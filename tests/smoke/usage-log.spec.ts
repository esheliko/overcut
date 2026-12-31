import { expect, test, type Page } from "@playwright/test";

/**
 * XT-06c (docs/features/usage-log.md): the usage log is off until turned on in App menu > Privacy; then screens, taps and keys show up in plain
 * words, survive a reload as a second visit, save as a JSON file, and never hold typed text. Turning it off deletes it. The switch says it is sent
 * once a day; that upload is covered by tests/unit/usage-upload.test.ts.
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
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });

  await privacy(page);
  const keep = page.getByTestId("usage-keep");
  await expect(keep).not.toBeChecked();
  await expect(page.getByTestId("privacy-usage")).toContainText("send it to the developer once a day"); // turning it on agrees to the upload: the words say so
  await expect(page.getByTestId("usage-summary")).toHaveCount(0);
  await keep.check();
  await expect(page.getByTestId("usage-summary")).toBeVisible();
  await page.keyboard.press("Escape");

  // Typed text never reaches the log: type a word into the command palette's search.
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("zebrafish");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });

  const sent: string[] = [];
  // Nothing goes to another host (the daily upload, 30 s after start, goes to the site's own /api/report).
  context.on("request", (r) => { if (network(r.url()) && new URL(r.url()).host !== new URL(page.url()).host) sent.push(r.url()); });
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
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("overcut.usage")))).toEqual([]);
  expect(sent, "the usage log never contacts another host").toEqual([]);
});
