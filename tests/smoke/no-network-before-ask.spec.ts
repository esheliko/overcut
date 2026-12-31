import { expect, test, type Page } from "@playwright/test";

/**
 * M5 MB-12 (B0-23): the app contacts no other host until the person presses Download. With the real model registry (Hugging Face URLs),
 * open Captions, tap "Make captions from speech" (which opens AI models), open App menu > AI models, and read the rows: every request of the
 * page, its Workers and the service worker is recorded and none may leave the app's own origin. Only after that, Download is pressed and
 * the request to the model host is seen (answered with a 404 here, so nothing real is fetched).
 */
const external = (url: string, origin: string): boolean => /^(https?|wss?):/.test(url) && new URL(url).origin !== origin;

async function openCaptions(page: Page, phone: boolean): Promise<void> {
  if (phone) await page.getByTestId("strip-captions").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Captions" }).click();
  await expect(page.getByTestId("captions-run")).toBeVisible();
}

test("no request leaves the app before Download is pressed", async ({ page, context, baseURL }, info) => {
  test.setTimeout(90_000);
  const origin = new URL(baseURL!).origin;
  const seen: string[] = [];
  context.on("request", (r) => { if (external(r.url(), origin)) seen.push(r.url()); });
  await context.route((u) => external(u.href, origin), (r) => r.fulfill({ status: 404, body: "" }));
  const phone = info.project.name === "phone";
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.waitForTimeout(1500);
  expect(seen, "on load").toEqual([]);

  // Captions: the panel and the tap that opens AI models.
  await page.getByTestId("media-input").setInputFiles("tests/fixtures/speech/jfk.wav");
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await openCaptions(page, phone);
  await page.waitForTimeout(1500);
  expect(seen, "captions panel open").toEqual([]);
  await page.getByTestId("captions-run").click();
  await expect(page.getByTestId("models-dialog")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(seen, "AI models dialog open").toEqual([]);

  // Only the click on Download may go out.
  await page.getByTestId("model-download").first().click();
  await expect.poll(() => seen.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(new URL(seen[0]!).host).toMatch(/huggingface\.co$/);
});

const SHOTS = process.env.LANE_F_SHOTS;

test("on mobile data the first Download asks once, and Wait for Wi-Fi sends nothing", async ({ page, context, baseURL }, info) => {
  const origin = new URL(baseURL!).origin;
  const seen: string[] = [];
  context.on("request", (r) => { if (external(r.url(), origin)) seen.push(r.url()); });
  await context.route((u) => external(u.href, origin), (r) => r.fulfill({ status: 404, body: "" }));
  await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { type: "cellular", saveData: false }, configurable: true }));
  if (info.project.name === "phone") await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:open-models", { detail: null })));
  const row = page.getByTestId("models-dialog").getByTestId("model-whisper-tiny_timestamped");
  await expect(row.getByTestId("model-wifi")).toContainText("Wi-Fi recommended");
  await row.getByTestId("model-download").click();
  await expect(row.getByTestId("model-wifi-ask")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/download-prompt-${info.project.name === "phone" ? "360x640" : "1280x800"}.png` });
  await row.getByTestId("model-wifi-wait").click();
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  await row.getByTestId("model-download").click();
  await row.getByTestId("model-wifi-go").click();
  await expect.poll(() => seen.length, { timeout: 15_000 }).toBeGreaterThan(0);
});

test("a waiting update shows one calm line, and an export in progress holds the reload", async ({ page }, info) => {
  if (info.project.name === "phone") await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("update-line")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { __overcutUpdateWaiting(): void }).__overcutUpdateWaiting());
  const line = page.getByTestId("update-line");
  await expect(line).toContainText("A new version of OverCut is ready");
  const box = await line.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/update-line-${info.project.name === "phone" ? "360x640" : "1280x800"}.png` });
  // A running export (its chip is on screen) refuses the reload and says why; nothing reloads.
  await page.evaluate(() => { const b = document.createElement("button"); b.setAttribute("data-testid", "export-chip"); b.hidden = true; document.body.append(b); });
  await page.getByTestId("update-reload").click();
  await expect(line).toContainText("An export is running");
});

test("the Android app's Install line fits, holds during an export, and Later hides it (docs/features/updates.md)", async ({ page }, info) => {
  if (info.project.name === "phone") await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  type Hook = { __overcutUpdateInstall(phase?: string): void };
  const line = page.getByTestId("update-line");
  for (const [phase, text] of [["allow", "Allow OverCut to install updates"], ["downloading", "Downloading the update"], ["ready", "An update is ready to install"]] as const) {
    await page.evaluate((p) => (window as unknown as Hook).__overcutUpdateInstall(p), phase);
    await expect(line).toContainText(text);
    const box = await line.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    for (const b of await line.getByRole("button").all()) { const r = (await b.boundingBox())!; expect(r.height).toBeGreaterThanOrEqual(info.project.name === "phone" ? 44 : 32); /* --target: 44 px on touch */ expect(r.x + r.width).toBeLessThanOrEqual(box!.x + box!.width); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
  await expect(page.getByTestId("update-install")).toBeVisible();
  await page.evaluate(() => { const b = document.createElement("button"); b.setAttribute("data-testid", "export-chip"); b.hidden = true; document.body.append(b); });
  await page.getByTestId("update-install").click();
  await expect(line).toContainText("An export is running. Install when it finishes.");
  await page.getByTestId("update-later").click();
  await expect(line).toHaveCount(0);
});
