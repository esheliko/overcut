import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { canvasOpen } from "./canvas-open";

/** Every visible button is styled by the app: none falls back to the browser's own grey button with a raised (outset) border.
 *  Main actions that only have `.export-go` (Projects "New project", dialog OK / Apply / Save) are filled with the accent colour. Needs a build with the engine. */
const FIX = resolve("crates/media/tests/fixtures");

const browserChrome = (page: Page) => page.evaluate(() => [...document.querySelectorAll("button")].filter((b) => {
  const r = b.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const s = getComputedStyle(b);
  return s.borderTopStyle === "outset" || s.borderTopStyle === "inset";
}).map((b) => (b.getAttribute("data-testid") || b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 40)));

const accentFilled = (page: Page, testId: string) => page.getByTestId(testId).evaluate((b) => {
  const probe = document.createElement("span");
  probe.style.color = "var(--accent)";
  document.body.append(probe);
  const accent = getComputedStyle(probe).color;
  probe.remove();
  return getComputedStyle(b).backgroundColor === accent;
});

test("no button falls back to the browser's grey style; main actions are accent-filled (editor, tag dialog, Canvas, Versions, Projects)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "vp9_opus.webm"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  const phone = (page.viewportSize()?.width ?? 0) < 720;
  const mediaTab = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" });
  if (phone && !(await page.getByTestId("bin-tag-edit").first().isVisible())) await mediaTab.click(); // the sheet closes after an import on a phone
  if (phone) if ((await page.getByTestId("bin-view-toggle").getAttribute("aria-pressed")) === "true") await page.getByTestId("bin-view-toggle").click(); // M5 B0-10: a phone opens Media on the list, whose rows put Tags in the ⋯ menu; the grid keeps the button
  await expect(page.getByTestId("bin-tag-edit").first()).toBeVisible();
  expect(await browserChrome(page)).toEqual([]); // editor, media bin (Tags) included
  await page.getByTestId("bin-tag-edit").first().click();
  await expect(page.getByTestId("tag-add")).toBeVisible();
  expect(await browserChrome(page)).toEqual([]); // the tag dialog and its Add button
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tag-add")).toHaveCount(0);
  if (phone) await page.getByRole("button", { name: "Close" }).first().click();

  await canvasOpen(page).click();
  await expect(page.getByTestId("canvas-apply")).toBeVisible();
  expect(await browserChrome(page)).toEqual([]);
  expect(await accentFilled(page, "canvas-apply")).toBe(true);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Versions…" }).click();
  await expect(page.getByTestId("versions-save")).toBeVisible({ timeout: 15_000 });
  expect(await browserChrome(page)).toEqual([]);
  expect(await accentFilled(page, "versions-save")).toBe(true);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Projects" }).click();
  await expect(page.getByTestId("projects-new")).toBeVisible();
  expect(await browserChrome(page)).toEqual([]);
  expect(await accentFilled(page, "projects-new")).toBe(true);
});

/** Every visible control (button, tab, radio, menu item, disclosure, link) changes look under the pointer and again when pressed (UX r16 T2-06):
 *  the hover and press tokens of interaction-states.css reach every control. Reduced motion makes the looks instant (the duration tokens are 0 s). */
const PROPS = ["scale", "translate", "transform", "backgroundColor", "color", "borderColor", "boxShadow", "filter", "opacity", "textDecorationLine"] as const;
const SEL = 'button:not(:disabled), [role="button"], [role="tab"], [role="radio"]:not([aria-disabled="true"]), [role="menuitem"], summary, select:not(:disabled), a[href]';
const statesMissing = async (page: Page): Promise<string[]> => {
  const n = await page.evaluate((sel) => {
    document.querySelectorAll("[data-hp]").forEach((e) => e.removeAttribute("data-hp"));
    const els = [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => {
      const r = e.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && (hit === e || e.contains(hit)); // on top, so the pointer really reaches it (not behind a modal)
    });
    els.forEach((e, i) => e.setAttribute("data-hp", String(i)));
    return els.length;
  }, SEL);
  const missing: string[] = [];
  for (let i = 0; i < n; i++) {
    const el = page.locator(`[data-hp="${i}"]`);
    // A control that leaves by itself mid-sweep (a timed notice's action, a panel that swaps when the pointer moves) is skipped, not waited on:
    // on a slow runner the 4 s "Canvas set to" notice ran out while the sweep was still on it and the next call waited for the whole test timeout.
    let box, rest, hover, press;
    try {
      box = await el.boundingBox({ timeout: 2000 });
      if (!box) continue;
      const look = () => el.evaluate((e, props) => { const s = getComputedStyle(e) as unknown as Record<string, string>; return props.map((p) => s[p]).join("|"); }, PROPS, { timeout: 2000 });
      await page.mouse.move(0, 0);
      rest = await look();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      hover = await look();
      await page.mouse.down();
      press = await look();
    } catch (e) {
      await page.mouse.move(0, 0);
      await page.mouse.up();
      if ((await el.count()) === 0) continue; // it left the page: nothing to judge
      throw e;
    }
    await page.mouse.move(0, 0); // release away from it: no click
    await page.mouse.up();
    if (rest === hover || hover === press) {
      const id = await el.evaluate((e) => e.getAttribute("data-testid") || `${e.tagName.toLowerCase()}.${e.className}`);
      missing.push(`${id}${rest === hover ? " (no hover)" : ""}${hover === press ? " (no press)" : ""}`);
    }
  }
  return missing;
};

test("every visible control has a hover and a pressed look (editor, Canvas, export, projects)", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "hover is a pointer state; the phone run covers touch targets elsewhere");
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "h264_aac.mp4"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  expect(await statesMissing(page), "editor").toEqual([]);
  // M2.1-UX-23: Details with a clip selected (its tabs and section headers) and a bin card under the pointer (its "+", menu and tag buttons).
  const tl = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.click(tl.x + Number(await page.getByTestId("timeline-canvas").getAttribute("data-gutter")) + 20, tl.y + 60);
  await expect(page.getByRole("tab", { name: "Audio" })).toBeVisible();
  expect(await statesMissing(page), "Details with a clip").toEqual([]);
  await page.getByTestId("bin-item").first().hover();
  expect(await statesMissing(page), "bin card").toEqual([]);
  await canvasOpen(page).click();
  await expect(page.getByTestId("canvas-apply")).toBeVisible();
  expect(await statesMissing(page), "Canvas dialog").toEqual([]);
  await page.keyboard.press("Escape");
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  expect(await statesMissing(page), "export dialog").toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("export-dialog")).toBeHidden();
  await page.getByTestId("topbar-projects").click();
  await expect(page.getByTestId("project-open").first()).toBeVisible({ timeout: 15_000 });
  expect(await statesMissing(page), "projects").toEqual([]);
});

/** M2.1-UX-33 (r17 re-audit A-13): the controls the re-audit still found without a hover or a pressed look, each scrolled into view first (the sweep
 *  above only reaches what is on screen): the bin card's tag, menu and "+" buttons, the lighter-copy switch, "Clear smooth editing copies", and the
 *  Keyframe graph and Speed section headers in Details. */
test("the bin card buttons, the lighter-copy switch and its Clear, and the Keyframe graph and Speed headers have a hover and a pressed look", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "hover is a pointer state");
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles([resolve(FIX, "h264_aac.mp4"), resolve("tests/fixtures/uhd4k.mp4")]); // the 4K clip gets a lighter copy by itself
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  const cv = page.getByTestId("timeline-canvas");
  const tl = (await cv.boundingBox())!;
  await page.mouse.click(tl.x + Number(await cv.getAttribute("data-gutter")) + 20, tl.y + 60);
  await expect(page.getByTestId("insp-graph")).toBeAttached();
  const card = page.getByTestId("bin-item").filter({ hasText: "uhd4k" });
  await card.click(); // the selected card shows its switch
  await expect(page.getByTestId("bin-clear-proxies")).toBeVisible({ timeout: 60_000 });
  // M5 FU-13b: the lighter-copy switch is in the 4K clip's Details: click along the timeline until that clip is the selected one.
  for (let x = 20; x < tl.width - 40 && !(await page.getByTestId("insp-proxy-switch").count()); x += 40) await page.mouse.click(tl.x + Number(await cv.getAttribute("data-gutter")) + x, tl.y + 60);
  await expect(page.getByTestId("insp-proxy-switch")).toBeVisible();
  const looks = async (target: ReturnType<Page["locator"]>, hoverFirst?: ReturnType<Page["locator"]>) => {
    await target.scrollIntoViewIfNeeded();
    if (hoverFirst) await hoverFirst.hover();
    const look = () => target.evaluate((e, props) => { const s = getComputedStyle(e) as unknown as Record<string, string>; return props.map((p) => s[p]).join("|"); }, [...PROPS]);
    const box = (await target.boundingBox())!;
    await page.mouse.move(0, 0);
    if (hoverFirst) await hoverFirst.hover({ position: { x: 4, y: 4 } }); // the card's own hover (its buttons show), not the button's
    const rest = await look();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const hover = await look();
    await page.mouse.down();
    const press = await look();
    await page.mouse.move(0, 0);
    await page.mouse.up();
    return { hover: rest !== hover, press: hover !== press };
  };
  const targets: [string, ReturnType<Page["locator"]>, ReturnType<Page["locator"]>?][] = [
    ["bin tag", card.getByTestId("bin-tag-edit"), card],
    ["bin menu", card.getByTestId("bin-menu-btn"), card],
    ["bin add", card.getByRole("button", { name: /^Add uhd4k/ }), card],
    ["lighter-copy switch (Details)", page.getByTestId("insp-proxy-switch")],
    ["Clear smooth editing copies", page.getByTestId("bin-clear-proxies")],
    ["Keyframe graph header", page.getByTestId("insp-graph")],
    ["Speed header", page.getByTestId("insp-sec-speed").locator(".insp-sec-t")],
  ];
  const missing: string[] = [];
  for (const [name, target, host] of targets) {
    const r = await looks(target, host);
    if (!r.hover || !r.press) missing.push(`${name}${r.hover ? "" : " (no hover)"}${r.press ? "" : " (no press)"}`);
  }
  expect(missing).toEqual([]);
});
