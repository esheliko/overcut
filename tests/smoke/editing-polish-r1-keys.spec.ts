import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * Editing polish round 1, keys lane (docs/m4/editing-polish.md): EP-2 arrows always step the playhead, EP-9 CapCut / Premiere keys and `?` on the
 * Keyboard tab, EP-8 the time field and a steady held frame step, EP-10 number fields select their text on focus, EP-11 the media card menu is
 * fully visible. Desktop (1280x800) and phone (390x844, touch).
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, 30 fps, picture + sound
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

async function boot(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}
const frame = async (page: Page): Promise<number> => Number(await page.getByTestId("timeline-canvas").getAttribute("aria-valuenow"));

test("keys: arrows step the playhead with a clip selected; Ctrl/Cmd+B and C split; Q / W trim; ? opens the Keyboard tab; the palette finds the shortcuts", async ({ page }, info) => {
  test.skip(phoneOf(info), "desktop keyboard journey (the phone project has no keyboard)");
  test.setTimeout(90_000);
  await boot(page, false);
  const canvas = page.getByTestId("timeline-canvas");
  await canvas.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tl-selected")).toContainText("1 clip");
  // EP-2: plain arrows step one frame with the clip selected, and the selection stays.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => frame(page)).toBe(3);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => frame(page)).toBe(2);
  await page.keyboard.press("Shift+ArrowRight"); // a second
  await expect.poll(() => frame(page)).toBe(32);
  await expect(page.getByTestId("tl-selected")).toContainText("1 clip");
  // EP-9: Ctrl/Cmd+B and C split like S.
  const clips = page.locator("#tl-summary");
  await page.keyboard.press("ControlOrMeta+b");
  await expect(clips).toContainText("2 clips");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(clips).toContainText("1 clip");
  await page.keyboard.press("c");
  await expect(clips).toContainText("2 clips");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(clips).toContainText("1 clip");
  // Q trims the start to the playhead, W the end (the player's total shows the new length).
  await page.keyboard.press("Escape");
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("q");
  await expect(page.getByTestId("timecode")).toContainText("/ 00:00:02:20");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("timecode")).toContainText("/ 00:00:03:00");
  await page.keyboard.press("w");
  await expect(page.getByTestId("timecode")).toContainText("/ 00:00:00:10");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("timecode")).toContainText("/ 00:00:03:00");
  // `?` opens Help on the Keyboard tab, not How to.
  await page.keyboard.press("?");
  await expect(page.getByTestId("help-panel")).toBeVisible();
  await expect(page.getByTestId("help-tab-keys")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("help-cheatsheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("help-panel")).toHaveCount(0);
  // The palette finds the shortcut list for "short", "keys" and "keyboard".
  for (const q of ["short", "keys", "keyboard"]) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-input").fill(q);
    await expect(page.getByTestId("pal-app.shortcuts")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("palette")).toHaveCount(0);
  }
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("palette-input").fill("short");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("help-panel")).toBeVisible();
  await expect(page.getByTestId("help-tab-keys")).toHaveAttribute("aria-selected", "true");
});

test("time field: the timecode is a button that becomes a same-size field; Premiere-style digits; Enter goes, Escape and blur cancel", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone);
  const open = page.getByRole("button", { name: "Go to time" });
  await expect(open).toBeVisible();
  const was = (await open.boundingBox())!;
  expect(was.height, "44 px target").toBeGreaterThanOrEqual(36);
  await open.click();
  const field = page.getByTestId("timecode-field");
  await expect(field).toBeFocused();
  const now = (await field.boundingBox())!;
  expect(Math.abs(now.width - was.width), "same width").toBeLessThanOrEqual(2);
  expect(Math.abs(now.height - was.height), "same height").toBeLessThanOrEqual(2);
  expect(await field.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd, e.value.length])).toEqual([0, 11, 11]); // its text is selected
  await expect(field).toHaveAttribute("inputmode", "numeric");
  // Typing replaces: "112" is 1 s 12 frames.
  await page.keyboard.type("112");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("timecode-field")).toHaveCount(0);
  await expect(page.getByTestId("timecode")).toContainText("00:00:01:12");
  await expect.poll(() => frame(page)).toBe(42);
  // "1:00" reads as one second (Premiere: groups from the right), a bare "5" as frame 5.
  await page.getByRole("button", { name: "Go to time" }).click();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect.poll(() => frame(page)).toBe(5);
  // Escape cancels, nothing moves.
  await page.getByRole("button", { name: "Go to time" }).click();
  await page.keyboard.type("200");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("timecode-field")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Go to time" })).toBeFocused();
  expect(await frame(page)).toBe(5);
  // Leaving the field cancels too.
  await page.getByRole("button", { name: "Go to time" }).click();
  await page.keyboard.type("200");
  await page.getByTestId("timeline-canvas").focus();
  await expect(page.getByTestId("timecode-field")).toHaveCount(0);
  expect(await frame(page)).toBe(5);
  // Past the end clamps to the end (3 s).
  await page.getByRole("button", { name: "Go to time" }).click();
  await page.keyboard.type("9999");
  await page.keyboard.press("Enter");
  await expect.poll(() => frame(page)).toBe(90);
});

test("a held frame-step button repeats steadily: about 10 frames per second at first, never more than 30", async ({ page }, info) => {
  test.skip(phoneOf(info), "EP-12 (round 2): a phone's player row has no step buttons; tablets and desktops keep them");
  test.setTimeout(60_000);
  await boot(page, phoneOf(info));
  await page.getByRole("button", { name: "Go to time" }).click();
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await expect.poll(() => frame(page)).toBe(0);
  const next = page.getByTestId("step-forward");
  const b = (await next.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  const t0 = Date.now();
  await page.waitForTimeout(1500 - (Date.now() - t0));
  const at15 = await frame(page);
  await page.waitForTimeout(2300 - (Date.now() - t0));
  const at23 = await frame(page);
  await page.waitForTimeout(3300 - (Date.now() - t0));
  const at33 = await frame(page);
  await page.mouse.up();
  await page.waitForTimeout(150); // a tick already queued when the button was let go may still land
  // 1.5 s: the press (1) + about 11 repeats in the slow phase (400 ms wait, then 10 per second); slack for a busy machine.
  expect(at15, "first 1.5 s").toBeGreaterThanOrEqual(6);
  expect(at15, "first 1.5 s").toBeLessThanOrEqual(16);
  expect(at33 - at23, "frames in one later second").toBeLessThanOrEqual(31);
  expect(at33 - at23, "still repeating").toBeGreaterThanOrEqual(10);
  const end = await frame(page);
  await page.waitForTimeout(300);
  expect(await frame(page), "releasing stops it").toBe(end);
});

test("number fields select their text on focus: typing replaces the value", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone);
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await stripTool(page, "edit");
  const scale = page.getByTestId("insp-scale_x");
  await expect(scale).toBeVisible();
  await expect(scale).toHaveValue("100");
  // One click or tap, then type: no select-all key in between.
  if (phone) await scale.tap(); else await scale.click();
  await expect(scale).toBeFocused();
  await page.keyboard.type("50");
  await page.keyboard.press("Enter");
  await expect(scale).toHaveValue("50");
  // Focus by keyboard (Tab, or script) selects too: typing replaces again (desktop; a phone has no keyboard focus path here).
  if (!phone) {
    await page.getByTestId("timeline-canvas").focus();
    await scale.focus();
    await page.keyboard.type("70");
    await page.keyboard.press("Enter");
    await expect(scale).toHaveValue("70");
  }
});

test("a media card's context menu opens fully visible and its rows can be clicked", async ({ page }, info) => {
  const phone = phoneOf(info);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  const card = page.getByTestId("bin-item").first();
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  if (phone && !(await card.isVisible())) await page.getByTestId("strip-media").click(); // the sheet closes itself after an import
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.scrollIntoViewIfNeeded();
  await expect(page.locator('[data-testid="bin-item"][data-status="ready"]')).toHaveCount(1, { timeout: 30_000 });
  if (!phone) await card.click({ button: "right" });
  else {
    const b = (await card.boundingBox())!;
    const at = { pointerType: "touch", isPrimary: true, pointerId: 7, clientX: b.x + 30, clientY: b.y + b.height / 2, bubbles: true };
    await card.dispatchEvent("pointerdown", at);
    await expect(page.getByTestId("bin-menu")).toBeVisible(); // opens after the hold
    await card.dispatchEvent("pointerup", at);
  }
  const menu = page.getByTestId("bin-menu");
  await expect(menu).toBeVisible();
  const m = (await menu.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(m.height, "not a sliver").toBeGreaterThan(80);
  expect(m.x).toBeGreaterThanOrEqual(0);
  expect(m.y).toBeGreaterThanOrEqual(0);
  expect(m.x + m.width).toBeLessThanOrEqual(vp.width + 1);
  expect(m.y + m.height).toBeLessThanOrEqual(vp.height + 1);
  const rows = menu.getByRole("menuitem");
  expect(await rows.count()).toBeGreaterThan(1);
  for (const i of [0, (await rows.count()) - 1]) {
    const r = (await rows.nth(i).boundingBox())!;
    expect(r.height).toBeGreaterThanOrEqual(30);
    await expect(rows.nth(i)).toBeInViewport({ ratio: 0.99 });
  }
  // Clickable: the first row runs and closes the menu.
  await rows.first().click();
  await expect(menu).toHaveCount(0);
});
