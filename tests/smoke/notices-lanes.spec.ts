import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/** M5 lane H (BL-2): on a phone a notice sits on the picture's foot, never on the timeline, ends by itself or with the next action, and never follows
 *  the person to Projects. Phone project only (touch); the viewport is the small phone of the audit, 360x640. */
const VERTICAL = resolve("crates/media/tests/fixtures/rotated90.mp4");
test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("media-input").setInputFiles(VERTICAL);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
}
const boxes = (page: Page) => page.evaluate(() => {
  const r = (e: Element | null) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, w: b.width, h: b.height } : null; };
  const toast = document.querySelector<HTMLElement>(".toast:not([data-wait])"); // data-wait: placed nowhere yet, unseen
  return { toast: toast?.textContent?.trim() ? r(toast) : null, hint: r(document.querySelector('[data-testid="trim-hint"]:not([hidden]):not([data-slot="none"])')), canvas: r(document.querySelector('[data-testid="timeline-canvas"]')) };
});
const meets = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test.beforeEach(async ({ page }, info) => { test.skip(info.project.name !== "phone" || !page, "touch phone only"); });

test("phone notices: none touches the timeline, the canvas offer is gone within about 4 s, the hint within 3 s", async ({ page }) => {
  await open(page);
  let sawToast = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 9000) {
    const b = await boxes(page);
    expect(b.canvas).not.toBeNull();
    if (b.toast) { sawToast = true; expect(meets(b.toast, b.canvas!), "notice over the timeline").toBe(false); }
    if (b.hint) expect(meets(b.hint, b.canvas!), "hint over the timeline").toBe(false);
    await page.waitForTimeout(150);
  }
  expect(sawToast).toBe(true);
  const end = await boxes(page);
  expect(end.toast, "the notice is gone").toBeNull();
  expect(end.hint, "the hint is gone").toBeNull();
});

test("phone notices: the next action ends the canvas offer", async ({ page }) => {
  await open(page);
  const toast = page.getByTestId("canvas-toast");
  await expect(toast).toContainText("Canvas set to");
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Text" }).click();
  await expect(toast).toHaveCount(0);
});

test("phone notices: none is drawn on Projects", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("canvas-toast")).toContainText("Canvas set to"); // up now: leave with it showing
  await page.getByTestId("topbar-projects").click();
  await expect(page.getByTestId("topbar-projects")).toHaveCount(0);
  await page.waitForTimeout(300);
  const left = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".toast, .toast-hint")].filter((e) => e.getBoundingClientRect().width > 0 && (e.textContent ?? "").trim() !== "").map((e) => e.textContent));
  expect(left).toEqual([]);
});
