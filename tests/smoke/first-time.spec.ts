import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { gutterShift } from "./timeline-geometry";
import { canvasOpen } from "./canvas-open";

/** Fixes for what a first-time user trips over (docs/M1-STATUS.md section 4): import, split, undo, tool rail, fit, canvas. Needs a build with the engine. */
const FLASH = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, 30 fps, picture + sound

test("first import: rail shows only working tools, the zoom fits the clip, undo says what it undoes, split at the clip start explains itself, the phone sheet closes", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });

  // No dead promises: only tools that work (Media, and Edit for the clip transform from M2) in the rail; the Details panel is docked on wide screens.
  const rail = page.getByRole("navigation", { name: "Tools" }).getByRole("button");
  if (phone) {
    await expect(rail).toHaveCount(7); // nothing selected: Media, Audio, Text, Effects, Captions, Canvas, More (M5 lane N, M5A-29: Edit and Add as overlay are under More, Split at the playhead is in the timeline's bar; Voice-over is inside Audio)
    await expect(rail.first()).toHaveText("Media");
    await expect(rail.last()).toHaveText("More");
  } else await expect(rail).toHaveText(["Media", "Audio", "Text", "Captions", "Effects"]); // full UX pass: Voice-over opens from Audio. // Details is docked on a wide screen: the rail switches Media, Audio (the mixer), Text and Captions (M3), Effects (M4 UX-2)
  await expect(page.getByTestId("panel-inspector")).toHaveCount(phone ? 0 : 1);

  // The shape control is the project's canvas (not just the preview), and says what it is.
  const shape = canvasOpen(page);
  await expect(shape).toHaveAttribute("title", /shape, size and frame rate of your video/);
  await expect(shape).toHaveAccessibleName(/^Canvas: 16:9 · 1920 × 1080 · 30 fps/);

  const canvas = page.getByTestId("timeline-canvas");
  const pps = async () => Number(await canvas.getAttribute("data-pps"));
  const before = await pps();
  if (phone) await rail.first().click();
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");

  // Phone: the Media sheet closed itself, so the Split / Undo toolbar is reachable.
  if (phone) await expect(page.getByTestId("panel-tool")).toBeHidden();
  // Zoom to fit the content, and the visible Fit control does it again after the user zooms out.
  await expect.poll(pps).toBeGreaterThan(before * 1.5); // 3 s over the whole width, not 40 px per second
  const fitted = await pps();
  const box = (await canvas.boundingBox())!;
  expect(Math.abs(fitted - (box.width - 48 - (await gutterShift(page)) - 96) / 3)).toBeLessThan(1);
  const fit = page.getByRole("button", { name: "Fit timeline to the window" });
  await expect(fit).toBeVisible();
  if (phone) expect((await fit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Phones keep only Fit in the bar (pinch zooms); Zoom in / out are rows of the More menu.
  const zoomOut = async () => { if (phone) { await page.getByTestId("tl-more").click(); await page.getByRole("menuitem", { name: "Zoom out" }).click(); } else await page.getByRole("button", { name: "Zoom out" }).click(); };
  await zoomOut();
  await zoomOut();
  await expect.poll(pps).toBeLessThan(fitted * 0.7);
  await fit.click();
  await expect.poll(async () => Math.abs((await pps()) - fitted)).toBeLessThan(1);

  // Split with the playhead on the clip start: a visible hint, and nothing changed.
  await page.getByRole("button", { name: "Split at playhead" }).click();
  await expect(page.locator(".toast")).toContainText("Nothing to split here");
  // The toast never lies over a lane or the picture (M2.1-UX-5). Since M2.1-UX-30 it takes the first free slot: a toolbar gap, or the empty space
  // under the last lane (lanes: 60 px each under the 30 px ruler).
  await expect.poll(async () => {
    const [tb, cv, pic] = await Promise.all([page.locator(".toast").boundingBox(), page.getByTestId("timeline-canvas").boundingBox(), page.locator(".stage .canvas").boundingBox()]);
    const tracks = Number(/(\d+) tracks?/.exec((await page.locator("#tl-summary").textContent()) ?? "")?.[1] ?? 0);
    if (!tb || !cv || !pic) return false;
    const over = (a: typeof tb, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    // M5 BL-2: on a phone the notice sits on the picture's foot and must stay off the whole timeline; elsewhere it stays off the picture.
    return info.project.name === "phone" ? !over(tb, cv) : !over(tb, { x: cv.x, y: cv.y + 30, width: cv.width, height: tracks * 60 }) && !over(tb, pic);
  }, { timeout: 5_000 }).toBe(true);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");

  // Undo names the import; using it announces what was undone (no toast since r15: the timeline change is the feedback).
  const undo = page.getByRole("button", { name: "Undo import of flash_click.mp4" });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(page.locator('[data-announcer="polite"]')).toContainText("Undid import of flash_click.mp4");
  await expect(page.locator(".toast")).not.toContainText("Undid");
  await expect(page.locator("#tl-summary")).toContainText("0 clips");
  await expect(page.getByRole("button", { name: "Redo import of flash_click.mp4" })).toBeVisible();

  // Redo, then leave for the projects list while a toast is up: the editor's message must not follow, and the card counts the import as one clip.
  await page.getByRole("button", { name: "Redo import of flash_click.mp4" }).click();
  await page.getByRole("button", { name: "Split at playhead" }).click();
  await expect(page.locator(".toast")).toContainText("Nothing to split here");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Projects" }).click();
  await expect(page.getByTestId("projects-new")).toBeVisible();
  await expect(page.locator(".toast")).toHaveText("");
  await expect(page.getByTestId("project-card").first()).toContainText("1 clip");
});
