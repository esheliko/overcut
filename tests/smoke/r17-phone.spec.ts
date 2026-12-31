import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * UX round 17, lane L2 (phone sheets, media and Details): on a phone you see what you are editing while you edit it, the Media sheet leaves the
 * transport and the playhead in view, Details values are easy to grab; small first-run and polish gaps. Needs a build with the engine.
 */
const FIX = resolve("crates/media/tests/fixtures");
const CLIP = resolve(FIX, "h264_aac.mp4"); // picture and sound: Details has Video | Audio | Speed
const UHD = resolve("tests/fixtures/uhd4k.mp4"); // gets a smooth-editing copy by itself (proxies.spec.ts)
/** The picture's height with the Edit sheet open at 390x844 before r17 (r16 formula: 239.6 px; measured on main before this lane). */
const PICTURE_BEFORE = 239;

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
}
const tools = (page: Page) => page.getByRole("navigation", { name: "Tools" });
async function importClip(page: Page, phone: boolean, file = CLIP) {
  if (phone) await tools(page).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(file);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  if (phone) await page.getByRole("button", { name: "Close panel" }).click({ timeout: 3000 }).catch(() => undefined);
}
const rect = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; });
/** Opens the phone Edit sheet for the first clip (tap it, then Edit on the tool strip) and waits for the sheet to settle. */
async function openEdit(page: Page) {
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.touchscreen.tap(box.x + (await originShift(page)) + 68, box.y + 60);
  await stripTool(page, "edit");
  const sheet = page.locator('.library[data-open="true"][data-detent="half"]'); // EP-12: a tool sheet opens at half (it opened at the peek)
  await expect(sheet).toBeVisible();
  await expect.poll(async () => Math.round((await rect(page, ".canvas")).height)).toBeGreaterThan(0);
  await page.waitForTimeout(400); // the height transition
  return sheet;
}
/** One touch drag through CDP (real touch events: pointerType "touch"). */
async function touchDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const at = (x: number, y: number) => [{ x, y }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from.x, from.y) });
  for (let k = 1; k <= steps; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("UX-19: the phone Edit sheet keeps the clip's lane and the playhead above it, the picture as large as before, three values in view", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  await ready(page);
  await importClip(page, true);
  const sheet = await openEdit(page);
  const s = await rect(page, '.library[data-open="true"]');
  const cv = await rect(page, '[data-testid="timeline-canvas"]');
  const pic = await rect(page, ".canvas");
  // The selected clip sits on the first lane: the ruler (30 px) then one 60 px lane, all of it above the sheet, nothing on top of it.
  const lane = { top: cv.top + 30, bottom: cv.top + 90 };
  expect(lane.bottom).toBeLessThanOrEqual(s.top + 0.5);
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.getAttribute("data-testid"), [cv.left + cv.width / 2 + 20, lane.top + 30]);
  expect(hit).toBe("timeline-canvas"); // not covered by the sheet, a notice or the grab bar
  expect(cv.top + 30).toBeGreaterThan((await rect(page, ".transport")).bottom); // the ruler (with the playhead) is in view
  expect(pic.height).toBeGreaterThanOrEqual(PICTURE_BEFORE);
  // Video tab: the first three values whole inside the sheet; Audio tab: Volume and both fades.
  for (const id of ["position_x", "position_y", "scale_x"]) {
    const row = await page.getByTestId(`insp-slider-${id}`).evaluate((e) => e.closest(".insp-field")!.getBoundingClientRect().bottom);
    expect(row, id).toBeLessThanOrEqual(s.bottom + 0.5);
  }
  await sheet.getByRole("tab", { name: "Audio" }).click();
  for (const id of ["volume", "fadeIn", "fadeOut"]) {
    const row = await page.getByTestId(`audio-${id}`).evaluate((e) => e.closest(".insp-field")!.getBoundingClientRect().bottom);
    expect(row, id).toBeLessThanOrEqual(s.bottom + 0.5);
  }
});

test("UX-21: phone Video sliders are wide, a sideways drag 18 px above the line edits, a vertical swipe scrolls (D-05)", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  await ready(page);
  await importClip(page, true);
  await openEdit(page);
  const slider = page.getByTestId("insp-slider-position_x");
  const sb = (await slider.boundingBox())!;
  const row = (await slider.evaluate((e) => { const r = e.closest(".insp-field")!.getBoundingClientRect(); return { top: r.top, width: r.width, height: r.height }; }));
  expect(sb.width).toBeGreaterThanOrEqual(row.width * 0.45); // was 102 of 388 px
  expect(row.height).toBeGreaterThanOrEqual(44);
  const line = sb.y + sb.height - 12; // the track is drawn in the middle of the slider's lower 24 px (its box is the row's 44 px on touch, M3 FP-9)
  const y = line - 18;
  expect(y).toBeGreaterThanOrEqual(row.top); // still on the row
  const before = await page.getByTestId("insp-slider-position_x").inputValue();
  await touchDrag(page, { x: sb.x + sb.width * 0.3, y }, { x: sb.x + sb.width * 0.6, y });
  await expect.poll(() => page.getByTestId("insp-slider-position_x").inputValue()).not.toBe(before);
  // A vertical swipe over the same row scrolls the panel and edits nothing.
  const body = page.locator('.library[data-open="true"] .insp-body');
  const was = await page.getByTestId("insp-slider-position_y").inputValue();
  const yb = (await page.getByTestId("insp-slider-position_y").boundingBox())!;
  const top0 = await body.evaluate((e) => e.scrollTop);
  await touchDrag(page, { x: yb.x + yb.width / 2, y: yb.y + 4 }, { x: yb.x + yb.width / 2 + 2, y: yb.y - 70 });
  await expect.poll(() => body.evaluate((e) => e.scrollTop)).toBeGreaterThan(top0);
  expect(await page.getByTestId("insp-slider-position_y").inputValue()).toBe(was);
});

test("UX-20: the phone Media sheet leaves the transport and the playhead in view; each tile has a 44 px menu with Preview and Remove; a double tap does not add", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  await ready(page);
  await importClip(page, true);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await tools(page).getByRole("button", { name: "Media" }).click();
  const sheet = page.locator('.library[data-open="true"]');
  await expect(sheet).toHaveAttribute("data-detent", "peek");
  await page.waitForTimeout(400);
  const s = await rect(page, '.library[data-open="true"]');
  const cv = await rect(page, '[data-testid="timeline-canvas"]');
  expect((await rect(page, ".transport")).bottom).toBeLessThanOrEqual(s.top);
  expect(cv.top + 30).toBeLessThanOrEqual(s.top + 0.5); // the ruler, where the playhead's head sits
  // A quick double tap on the tile's poster selects it; it does not add a second clip.
  const tile = page.getByTestId("bin-item").first();
  const poster = (await tile.locator(".bin-thumb").boundingBox())!;
  await page.touchscreen.tap(poster.x + poster.width / 2, poster.y + poster.height - 10);
  await page.touchscreen.tap(poster.x + poster.width / 2, poster.y + poster.height - 10);
  await page.waitForTimeout(600);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  // The tile menu: a 44 px button, Preview opens the file on its own, Remove is refused while the clip is on the timeline.
  const more = tile.getByTestId("bin-menu-btn");
  const mb = (await more.boundingBox())!;
  expect(Math.min(mb.width, mb.height)).toBeGreaterThanOrEqual(44);
  await more.click();
  await expect(page.getByTestId("bin-menu-preview")).toBeVisible();
  await expect(page.getByTestId("bin-menu-remove")).toBeDisabled();
  await page.getByTestId("bin-menu-preview").click();
  await expect(page.getByTestId("bin-preview")).toBeVisible();
  await expect(page.getByTestId("bin-preview-media")).toBeVisible({ timeout: 10_000 });
});

test("UX-20: Remove takes an unused media out of the project, and Undo brings it back", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  await ready(page);
  await importClip(page, false);
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.click(box.x + (await originShift(page)) + 68, box.y + 60);
  await page.keyboard.press("Delete"); // the clip leaves the timeline; the media stays in Media
  await expect(page.locator("#tl-summary")).toContainText("0 clips");
  const tile = page.getByTestId("bin-item").first();
  await tile.hover();
  await tile.getByTestId("bin-menu-btn").click(); // the tile's menu button (right-click opens the same menu)
  await page.getByTestId("bin-menu-remove").click();
  await expect(page.getByTestId("bin-item")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("bin-item")).toHaveCount(1);
});

test("UX-22: the bin card says what the smooth-editing copy does in plain words and keeps its height while it is made and when it is done", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  test.setTimeout(150_000);
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(UHD);
  const card = page.getByTestId("bin-item").first();
  const progress = page.getByTestId("bin-proxy-progress");
  await expect(progress).toContainText(/Preparing smooth playback \d+%/, { timeout: 60_000 });
  const h0 = (await card.boundingBox())!.height;
  const heights: number[] = [];
  // A sample counts only if the progress line is still there after it was taken: on a busy runner the copy can finish between the check and the
  // measure, and the card then rightly shrinks (CI on PR 564: 132.5 px with the line already gone, against 170.5 px while it showed).
  while (await progress.count()) { const h = (await card.boundingBox())!.height; if (await progress.count()) heights.push(h); await page.waitForTimeout(150); if (heights.length > 600) break; }
  for (const h of heights) expect(Math.abs(h - h0)).toBeLessThanOrEqual(0.5); // while it is made the card never changes height
  expect((await card.boundingBox())!.height).toBeLessThanOrEqual(h0 + 0.5); // M5 FU-13b: when it is done the status row leaves (the switch lives in Details), the card never grows
  // M5 FU-13b: the card keeps no switch; it is in the clip's Details, in plain words.
  await expect(page.getByTestId("bin-proxy-switch")).toHaveCount(0);
  const cv = page.getByTestId("timeline-canvas");
  const tl = (await cv.boundingBox())!;
  await page.mouse.click(tl.x + Number(await cv.getAttribute("data-gutter")) + 20, tl.y + 60);
  await expect(page.getByTestId("insp-proxy-switch")).toHaveText("Smooth editing copy", { timeout: 30_000 });
});

test("UX-24: the first clip shows one trim hint, once: gone after Close, not back after a reload or the next clip", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  await ready(page);
  await importClip(page, false);
  const hint = page.getByTestId("trim-hint");
  await expect(hint).toHaveText(/(Click|Tap) a clip, then drag its ends to make it shorter/, { timeout: 10_000 });
  await expect(page.getByTestId("toast")).toBeEmpty({ timeout: 10_000 }); // a toast takes the stage while it shows (the hint steps aside)
  await expect(hint).toBeVisible();
  // Never on the picture, the transport, the toolbar, the ruler or a lane: it sits in the empty timeline space under the last lane.
  const h = (await hint.boundingBox())!;
  const cv = await rect(page, '[data-testid="timeline-canvas"]');
  const tracks = Number((await page.locator("#tl-summary").textContent())!.match(/(\d+) tracks?/)![1]);
  expect(h.y).toBeGreaterThanOrEqual(cv.top + 30 + tracks * 60);
  expect(h.y + h.height).toBeLessThanOrEqual(cv.bottom + 0.5);
  const close = page.getByTestId("trim-hint-close");
  expect(Math.min(...Object.values((await close.boundingBox())!).slice(2))).toBeGreaterThanOrEqual(36);
  await close.click();
  await expect(hint).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  // Empty the timeline and add the clip again from Media: a "first clip" again, but the hint was already shown once.
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.click(box.x + (await originShift(page)) + 68, box.y + 60);
  await page.keyboard.press("Delete");
  await expect(page.locator("#tl-summary")).toContainText("0 clips");
  await page.getByTestId("bin-item").first().hover();
  await page.getByRole("button", { name: /^Add .* to the timeline$/ }).first().click();
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await page.waitForTimeout(800);
  await expect(hint).toHaveCount(0);
});

test("UX-24: a trim or a split puts the hint away", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  await ready(page);
  await importClip(page, false);
  await expect(page.getByTestId("trim-hint")).toBeVisible({ timeout: 10_000 });
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.click(box.x + (await originShift(page)) + 48 + 10, box.y + 60);
  for (let i = 0; i < 6; i++) await page.keyboard.press("Alt+ArrowRight"); // the playhead into the clip (plain arrows move the selection)
  await page.keyboard.press("s");
  await expect(page.locator("#tl-summary")).toContainText("2 clips");
  await expect(page.getByTestId("trim-hint")).toHaveCount(0);
});

test("UX-25: a hidden h1 names the editor; at 768 px the saved pill is a check with a name; Position is tinted when the clip is off the picture", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  await page.setViewportSize({ width: 768, height: 1024 });
  await ready(page);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.getByTestId("editor-h1")).toHaveText(/Editing /);
  await importClip(page, false);
  const pill = page.getByTestId("save-state");
  await expect(pill).toHaveAttribute("data-state", "saved", { timeout: 20_000 });
  await expect(pill.locator(".save-ic")).toBeVisible();
  await expect(pill.locator(".dot")).toBeHidden();
  expect((await pill.getAttribute("aria-label")) ?? "").not.toBe("");
});

test("UX-25: Position X far off the picture tints the field and says so", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  await ready(page);
  await importClip(page, false);
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.click(box.x + (await originShift(page)) + 68, box.y + 60);
  const field = page.getByTestId("insp-position_x");
  await field.fill("120");
  await field.press("Enter");
  await expect(page.locator('.insp-field[data-off]')).toHaveCount(2);
  await expect(page.getByTestId("insp-note-position_y")).toContainText("Off the picture");
});

test("UX-25: the empty timeline's text sits on its own plate (the playhead passes behind it)", async ({ page }) => {
  await ready(page);
  const bg = await page.getByTestId("tl-empty").evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");
});

/** A 30 s mono 8 kHz WAV (as r17-timeline.spec.ts): sound that runs past a 3 s picture leaves a gap on the main track. */
function song(seconds = 30): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  return b;
}

test("UX-13: a selected gap is named in Details, and its Close gap closes it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop: Details is docked");
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "flash_click.mp4"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles({ name: "song.wav", mimeType: "audio/wav", buffer: song() });
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  // M5 BL-4: the import cut the song to the picture; Undo puts the whole song back so the black tail is there to work with.
  await expect(page.getByTestId("tl-fit-done")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("ControlOrMeta+Z");
  await page.keyboard.press("Escape");
  await page.keyboard.press("0"); // Fit: the trim had zoomed to the 3 s picture, the black after it is off the view
  const c = page.getByTestId("timeline-canvas"), b = (await c.boundingBox())!;
  const [g, pps, sx] = await Promise.all(["data-gutter", "data-pps", "data-scrollx"].map(async (k) => Number(await c.getAttribute(k))));
  await page.mouse.click(b.x + g! + 4 * pps! - sx!, b.y + 30 + 30); // the black after the picture, on the main track
  await expect(c).toHaveAttribute("data-gap", /^3\.000-/);
  const details = page.getByTestId("gap-details");
  await expect(details).toContainText(/After the video · \d+(\.\d)? s/); // audit 3 (G7): the black after the last picture is named for what it is
  await page.getByTestId("gap-close").click();
  await expect(c).toHaveAttribute("data-gap", "");
  await expect(details).toHaveCount(0);
});

test("UX-14: a drag on the picture's handles is named in history (clip position), not a bare edit", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse drag");
  await ready(page);
  await importClip(page, false);
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.click(box.x + (await originShift(page)) + 68, box.y + 60);
  const body = (await page.locator(".th-body").boundingBox())!;
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2);
  await page.mouse.down();
  await page.mouse.move(body.x + body.width / 2 + 40, body.y + body.height / 2 + 10, { steps: 5 });
  await page.mouse.up();
  const undo = page.getByRole("button", { name: /^Undo/ }).first();
  await expect.poll(async () => `${await undo.getAttribute("aria-label")} ${await undo.getAttribute("title")}`).toContain("clip position");
});
