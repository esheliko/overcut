import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { canvasOpen } from "./canvas-open";

/**
 * M3 T3-05 (PV-03): full-screen preview and safe-area guides. Desktop takes the browser's full screen (or the in-page fallback), a phone the
 * in-page full-window view; the controls hide after 2 s idle and come back on a move, tap or key; Esc leaves. The Safe areas switch draws
 * action-safe (90%) and title-safe (80%) frames, plus the social zones on a vertical canvas, and an export never contains them.
 */
const FIX = resolve("crates/media/tests/fixtures");

async function withPicture(page: Page, file = "still_red.png"): Promise<void> {
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, file));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 20_000 });
}
const stage = (page: Page) => page.getByTestId("panel-preview");

test("full screen: enter, controls hide after 2 s and come back, guides on and off, Esc leaves", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await withPicture(page);
  await page.getByTestId("fullscreen-toggle").click();
  await expect(stage(page)).toHaveAttribute("data-fs", phone ? "overlay" : /native|overlay/);
  const box = (await stage(page).boundingBox())!;
  const vp = page.viewportSize()!;
  expect(Math.round(box.width)).toBe(vp.width);
  expect(Math.round(box.height)).toBe(vp.height);

  // Idle: after 2 s the bar fades and takes no taps; a move (mouse) or a tap (touch) brings it back.
  await expect(stage(page)).toHaveAttribute("data-idle", "true", { timeout: 4_000 });
  await expect(page.locator(".player-bar")).toHaveCSS("opacity", "0");
  const view = page.locator(".stage-view");
  const vb = (await view.boundingBox())!;
  if (phone) await page.touchscreen.tap(vb.x + vb.width / 2, vb.y + vb.height / 2);
  else await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
  await expect(stage(page)).not.toHaveAttribute("data-idle", /.*/);
  await expect(page.locator(".player-bar")).toHaveCSS("opacity", "1");
  // A key also wakes it (and still does its job).
  await expect(stage(page)).toHaveAttribute("data-idle", "true", { timeout: 4_000 });
  await page.keyboard.press("Shift");
  await expect(stage(page)).not.toHaveAttribute("data-idle", /.*/);

  // Safe areas: 44 px switch, guides at 90% and 80% of the picture, no social zones on a landscape canvas.
  const safe = page.getByTestId("safe-toggle");
  expect((await safe.boundingBox())!.height).toBeGreaterThanOrEqual(phone ? 44 : 36);
  await safe.click();
  await expect(safe).toHaveAttribute("aria-pressed", "true");
  const canvas = (await page.locator(".stage .canvas").boundingBox())!;
  const action = (await page.getByTestId("safe-action").boundingBox())!;
  const title = (await page.getByTestId("safe-title").boundingBox())!;
  expect(Math.abs(action.width - canvas.width * 0.9)).toBeLessThan(2);
  expect(Math.abs(title.height - canvas.height * 0.8)).toBeLessThan(2);
  expect(Math.abs(action.x - (canvas.x + canvas.width * 0.05))).toBeLessThan(2);
  await expect(page.locator(".safe-social")).toHaveCount(0);
  await safe.click();
  await expect(page.getByTestId("safe-guides")).toHaveCount(0);
  await safe.click(); // on again: the switch is remembered on this device
  await expect(page.getByTestId("safe-guides")).toBeVisible();

  // Esc leaves full screen; the guides stay on the normal preview.
  await page.keyboard.press("Escape");
  await expect(stage(page)).not.toHaveAttribute("data-fs", /.*/);
  await expect(stage(page)).not.toHaveAttribute("data-idle", /.*/);
  await expect(page.getByTestId("safe-guides")).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("safe-guides")).toBeVisible({ timeout: 20_000 });

  // F enters again (the registry's key), the button leaves.
  await page.locator("body").press("f");
  await expect(stage(page)).toHaveAttribute("data-fs", /native|overlay/);
  await page.getByTestId("fullscreen-toggle").click();
  await expect(stage(page)).not.toHaveAttribute("data-fs", /.*/);
});

test("safe areas on a vertical canvas show the social zones", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "geometry is the same on a phone; the desktop run covers it");
  await page.addInitScript(() => localStorage.setItem("overcut.safeAreas", "on"));
  await withPicture(page, "still_blue_portrait.jpg");
  await expect(canvasOpen(page)).toHaveAccessibleName(/^Canvas: 200 × 300/); // the portrait picture set the canvas
  await expect(page.getByTestId("safe-guides")).toBeVisible();
  await expect(page.locator(".safe-social")).toHaveCount(3);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running")); // the canvas eases to its new shape
  const guides = (await page.getByTestId("safe-guides").boundingBox())!;
  const side = (await page.locator('.safe-social[data-zone="side"]').boundingBox())!;
  expect(Math.abs(side.x + side.width - (guides.x + guides.width))).toBeLessThan(1); // the buttons column sits on the right edge
  expect(Math.abs(side.width - guides.width * 0.16)).toBeLessThan(1);
});

test("the guides never reach an export: an exported frame is plain red where the guide lines are drawn on the preview", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "one export is enough; the overlay is the same DOM on every size");
  test.setTimeout(120_000);
  let ffmpeg = true;
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { ffmpeg = false; }
  test.skip(!ffmpeg, "needs ffmpeg to read the exported frame");
  await page.addInitScript(() => localStorage.setItem("overcut.safeAreas", "on"));
  await withPicture(page);
  await expect(page.getByTestId("safe-guides")).toBeVisible();
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const path = info.outputPath(`guides.${download.suggestedFilename().split(".").pop()}`);
  await download.saveAs(path);
  expect(readFileSync(path).length).toBeGreaterThan(1000);
  const [w, h] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", path]).toString().trim().split(",").map(Number) as [number, number];
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", "2.5", "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
  expect(raw.length).toBe(w * h * 3);
  const px = (x: number, y: number) => { const i = (Math.round(y) * w + Math.round(x)) * 3; return [raw[i]!, raw[i + 1]!, raw[i + 2]!]; };
  // On the action-safe (5%) and title-safe (10%) lines, and the label corner: red, no white, yellow or black guide pixels.
  for (const [fx, fy] of [[0.05, 0.5], [0.95, 0.5], [0.5, 0.05], [0.1, 0.5], [0.5, 0.9], [0.06, 0.07], [0.11, 0.12]] as const) {
    const [r, g, b] = px(fx * (w - 1), fy * (h - 1));
    expect(r, `${fx},${fy}`).toBeGreaterThan(200);
    expect(g, `${fx},${fy}`).toBeLessThan(60);
    expect(b, `${fx},${fy}`).toBeLessThan(60);
  }
});
