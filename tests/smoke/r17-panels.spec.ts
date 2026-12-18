import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * UX round 17, lane L5b (M2.1-UX-33, panel follow-ups after the re-audit): the phone Media and Edit sheets show their content, bin cards read cleanly,
 * a small picture is not buried under its handles, an off-picture clip says so, and Home has one "New project". Needs a build with the engine.
 */
const FIX = resolve("crates/media/tests/fixtures");
const CLIP = resolve(FIX, "h264_aac.mp4");
const MANY = [CLIP, resolve(FIX, "flash_click.mp4"), resolve(FIX, "still_red.png"), resolve(FIX, "tone.mp3")];
const PORTRAIT = resolve(FIX, "rotated90.mp4"); // a vertical picture: the project canvas becomes 9:16
const UHD = resolve("tests/fixtures/uhd4k.mp4"); // gets a smooth-editing copy by itself (proxies.spec.ts)

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
}
const tools = (page: Page) => page.getByRole("navigation", { name: "Tools" });
const rect = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; });
/** Imports on a phone (through the Media sheet) and leaves the sheet closed. */
async function importPhone(page: Page, files: string | string[]) {
  await tools(page).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  await expect(page.getByTestId("bin-item")).toHaveCount(Array.isArray(files) ? files.length : 1, { timeout: 30_000 });
  await expect(page.getByText(/\d+ files? imported/)).toBeAttached({ timeout: 30_000 }); // every file is placed: the sheet has closed by itself
  await page.getByRole("button", { name: "Close panel" }).click({ timeout: 3000 }).catch(() => undefined);
  await expect(page.locator('.library[data-open="true"]')).toHaveCount(0, { timeout: 10_000 }); // an import closes the sheet by itself (the clips are on the timeline)
}
async function openMedia(page: Page) {
  await tools(page).getByRole("button", { name: "Media" }).click();
  await expect(page.locator('.library[data-open="true"][data-detent="peek"] .bin')).toBeVisible();
  await page.waitForTimeout(400); // the sheet's height transition
}
async function openEdit(page: Page) {
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.touchscreen.tap(box.x + (await originShift(page)) + 68, box.y + 60);
  await stripTool(page, "edit");
  await expect(page.locator('.library[data-open="true"][data-detent="half"]')).toBeVisible(); // EP-12: a tool sheet opens at half
  await page.waitForTimeout(400);
}

for (const [w, h] of [[390, 844], [360, 640]] as const) {
  test(`UX-33a: the phone Media sheet shows a whole row of tiles without a scroll at ${w}x${h}; search is an icon on the Import row`, async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "phone only");
    await page.setViewportSize({ width: w, height: h });
    await ready(page);
    await importPhone(page, MANY);
    await openMedia(page);
    const body = await rect(page, '.library[data-open="true"] > .panel-body');
    const strip = await rect(page, 'nav[aria-label="Tools"]');
    const seen = Math.min(body.bottom, strip.top); // the part of the sheet's scroll area above the tool strip
    await expect(page.locator('.library[data-open="true"] > .search')).toBeHidden();
    const first = await rect(page, ".bin-card");
    expect(first.top).toBeGreaterThanOrEqual(body.top - 0.5);
    expect(first.bottom, "the first row of tiles ends above the fold").toBeLessThanOrEqual(seen + 0.5);
    expect(await page.locator(".library .panel-body").first().evaluate((e) => e.scrollTop)).toBe(0);
    // Every control of the row is a 44 px target that nothing covers (the sheet's close button sits at the row's end).
    for (const id of ["import-more", "bin-search-toggle", "bin-filter-toggle", "bin-view-toggle", "sheet-close"]) {
      const b = (await (id === "sheet-close" ? page.getByRole("button", { name: "Close panel" }) : page.getByTestId(id)).boundingBox())!;
      expect(b.height, id).toBeGreaterThanOrEqual(44);
      const top = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x!, y!); return e?.closest(".sheet-close") ? "sheet-close" : e?.closest("[data-testid]")?.getAttribute("data-testid"); }, [b.x + b.width / 2, b.y + b.height / 2]);
      expect(top, id).toBe(id);
    }
    // The icon opens the panel's search field, focused; a query filters, and the field folds away again once it is left empty.
    await page.getByTestId("bin-search-toggle").click();
    const field = page.locator('.library[data-open="true"] > .search input');
    await expect(field).toBeVisible();
    await expect(field).toBeFocused();
    await field.fill("tone");
    await expect(page.getByTestId("bin-item")).toHaveCount(1);
    await field.fill("");
    await field.blur();
    await expect(field).toBeHidden();
    await expect(page.getByTestId("bin-item")).toHaveCount(MANY.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("UX-33a: wider layouts keep the always-open search field and no search icon", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.getByTestId("bin-item")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator(".library .search input")).toBeVisible();
  await expect(page.getByTestId("bin-search-toggle")).toBeHidden();
});

test("UX-33b: switching Edit sheet tabs opens the new tab at its top", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  await ready(page);
  await importPhone(page, CLIP);
  await openEdit(page);
  const body = page.locator('.library[data-open="true"] .insp-body');
  await body.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  expect(await body.evaluate((e) => e.scrollTop)).toBeGreaterThan(40);
  await page.getByRole("tab", { name: "Audio" }).click();
  await expect(page.getByTestId("audio-section")).toBeVisible();
  expect(await body.evaluate((e) => e.scrollTop)).toBe(0);
  await body.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await page.getByRole("tab", { name: "Video" }).click();
  await expect(page.getByTestId("inspector-fields")).toBeVisible();
  expect(await body.evaluate((e) => e.scrollTop)).toBe(0);
});

test("UX-33c: at 320x568 with the Edit sheet open, a small picture is not buried under its handles (each still a 44 px target)", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  await page.setViewportSize({ width: 320, height: 568 });
  await ready(page);
  await importPhone(page, PORTRAIT);
  await openEdit(page);
  // EP-12: the sheet opens at half, where the picture keeps its size; at full it gives the picture's room to the panel, the case this is about.
  await page.getByTestId("sheet-handle").focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.locator('.library[data-open="true"][data-detent="full"]')).toBeVisible();
  await page.waitForTimeout(400);
  const pic = await rect(page, ".th");
  expect(Math.min(pic.width, pic.height)).toBeLessThan(100); // the case this is about: a picture smaller than two handles
  // Points spread over the picture: most of them reach the picture itself (a drag there moves the clip), its centre always.
  const hits = await page.evaluate((r) => {
    const out: string[] = [];
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) out.push(document.elementFromPoint(r.left + (r.width * i) / 10, r.top + (r.height * j) / 10)?.getAttribute("data-testid") ?? "");
    return out;
  }, pic);
  expect(hits[40]).toBe("transform-body");
  expect(hits.filter((x) => x === "transform-body").length / hits.length, hits.join(",")).toBeGreaterThanOrEqual(0.6);
  // M5 B0-2: full keeps a larger picture now (45 % of the room above the sheet), so the portrait import's "Change" canvas offer can sit on a corner
  // handle for its few seconds: wait it out (notices are not this test's subject).
  await expect(page.getByTestId("canvas-toast-change")).toHaveCount(0, { timeout: 20_000 });
  for (const k of ["nw", "ne", "se", "sw"]) {
    const h = page.getByTestId(`transform-scale-${k}`);
    const b = (await h.boundingBox())!;
    expect(b.width, k).toBeGreaterThanOrEqual(44);
    expect(b.height, k).toBeGreaterThanOrEqual(44);
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.getAttribute("data-testid"), [b.x + b.width / 2, b.y + b.height / 2]);
    expect(top, k).toBe(`transform-scale-${k}`);
  }
});

test("UX-33d: bin card labels and the lighter-copy switch end in an ellipsis with a tooltip, never a hard cut", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 360, height: 640 });
  await ready(page);
  await importPhone(page, UHD);
  await openMedia(page);
  await page.getByTestId("bin-item").first().tap();
  await expect(page.getByTestId("bin-proxy-row")).toBeVisible({ timeout: 30_000 });
  // Checked while the copy is made (progress in the row) and once it is done (the switch's label), whichever states the run sees.
  const cuts = () => page.evaluate(() => {
    const bad: string[] = [];
    for (const card of document.querySelectorAll<HTMLElement>(".bin-card")) {
      const edge = card.getBoundingClientRect();
      for (const e of card.querySelectorAll<HTMLElement>(".bin-text *")) {
        const r = e.getBoundingClientRect();
        if (r.width === 0 || !e.textContent?.trim() || e.closest(".sr-only") || getComputedStyle(e).clipPath !== "none") continue;
        const named = `${e.className || e.tagName}:${e.textContent.trim().slice(0, 24)}`;
        if (r.right > edge.right + 0.5 || r.left < edge.left - 0.5) bad.push(`${named} runs past the card`);
        const s = getComputedStyle(e);
        const clipped = e.scrollWidth > e.clientWidth + 1 && s.overflowX !== "visible";
        if (clipped && s.textOverflow !== "ellipsis") bad.push(`${named} is cut without an ellipsis`);
        if (clipped && !e.closest("[title]")) bad.push(`${named} has no tooltip`);
      }
      for (const row of card.querySelectorAll<HTMLElement>(".bin-proxy-row")) {
        const rr = row.getBoundingClientRect();
        for (const c of row.children) if (c.getBoundingClientRect().right > rr.right + 0.5) bad.push(`${c.className} runs past its row`);
      }
    }
    return bad;
  });
  for (let k = 0; k < 4; k++) {
    expect(await cuts()).toEqual([]);
    await page.waitForTimeout(700);
  }
  const sw = page.getByTestId("bin-proxy-switch");
  expect(await sw.getAttribute("title")).toMatch(/^Smooth editing copy/);
  const progress = page.getByTestId("bin-proxy-progress");
  if (await progress.count()) expect(await progress.getAttribute("title")).toMatch(/^Preparing smooth playback/);
});

test("UX-33f: a clip fully off the picture tints Position X and Y with a short note", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.click(box.x + (await originShift(page)) + 68, box.y + 60);
  const field = page.getByTestId("insp-position_x");
  await field.fill("120");
  await field.press("Enter");
  const off = page.locator(".insp-field[data-off]");
  await expect(off).toHaveCount(2);
  const tint = await off.first().locator(".insp-fl input").evaluate((e) => getComputedStyle(e).boxShadow);
  expect(tint).not.toBe("none");
  await expect(page.getByTestId("insp-note-position_y")).toHaveText("Off the picture");
  // Back on the picture: no tint, no note.
  await field.fill("10");
  await field.press("Enter");
  await expect(off).toHaveCount(0);
  await expect(page.getByTestId("insp-note-position_y")).toHaveText("");
});

test("UX-33g: Home shows one New project button", async ({ page }, info) => {
  await ready(page);
  await page.getByTestId("topbar-projects").click();
  await expect(page.getByTestId("project-card").first()).toBeVisible({ timeout: 15_000 });
  const visible = await page.getByRole("button", { name: /New project/ }).evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; }).length);
  expect(visible).toBe(1);
  const b = (await page.getByTestId("projects-new").boundingBox())!;
  expect(b.height).toBeGreaterThanOrEqual(info.project.name === "phone" ? 44 : 36);
  // On a phone it is within thumb reach at the bottom, over nothing it hides for good (the list scrolls clear of it).
  if (info.project.name === "phone") expect(b.y + b.height).toBeGreaterThan(page.viewportSize()!.height - 80);
});
