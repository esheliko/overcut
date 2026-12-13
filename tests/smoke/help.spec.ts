import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * M3 T3-07 (UX-13): in-app Help. Opens from the app menu and with `?`; a side panel on desktop, a full-height sheet on a phone; searching
 * "caption" finds the captions article; the cheat sheet follows a remapped key; axe finds nothing serious in either tab.
 */
async function boot(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
async function axe(page: Page): Promise<string[]> {
  await settled(page);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).include('[data-testid="help-panel"]').analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

test("help: menu and ?, search finds captions, the cheat sheet shows a remapped key, sized for the screen, axe clean", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await boot(page);
  const panel = page.getByTestId("help-panel");

  // 1. From the app menu.
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByTestId("menu-help").click();
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("help-search")).toBeFocused();
  await settled(page);
  const box = (await panel.boundingBox())!;
  const vp = page.viewportSize()!;
  if (phone) { // a full-height sheet
    expect(Math.round(box.width)).toBe(vp.width);
    expect(Math.round(box.height)).toBe(vp.height);
  } else { // a side panel on the right, full height
    expect(box.width).toBeLessThanOrEqual(460);
    expect(Math.round(box.x + box.width)).toBe(vp.width);
    expect(Math.round(box.height)).toBe(vp.height);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const id of ["help-close", "help-tab-articles", "help-tab-keys", "help-article-import"]) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(phone ? 44 : 36); // --target: 36 px with a mouse on a wide screen
  expect(await axe(page)).toEqual([]);

  // 2. Search: "caption" finds the captions article first; open it, back to the list.
  await page.getByTestId("help-search").fill("caption");
  await expect(page.locator(".help-item").first()).toHaveAttribute("data-testid", "help-article-captions");
  await page.getByTestId("help-article-captions").click();
  await expect(page.getByTestId("help-article")).toHaveAttribute("data-article", "captions");
  await expect(page.getByRole("heading", { name: "Subtitles and auto captions" })).toBeFocused();
  await page.getByTestId("help-back").click();
  await expect(page.getByTestId("help-article-captions")).toBeFocused();
  await page.getByTestId("help-search").fill("zebra xylophone");
  await expect(page.getByTestId("help-empty")).toBeVisible();
  await page.getByTestId("help-search").fill("");

  // 3. The cheat sheet: Split is S; remap it to H (Q now trims, so it is taken) through "Change keys…"; Help (by `?`) shows H.
  await page.getByTestId("help-tab-keys").click();
  await expect(page.getByTestId("help-key-edit.split").locator("kbd")).toHaveText(["S", "Ctrl+B", "C"]); // EP-9: S, Ctrl+B and C all split
  expect(await axe(page)).toEqual([]);
  await page.getByTestId("help-change-keys").click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("shortcuts-dialog")).toBeVisible();
  await page.getByTestId("sc-change-edit.split").click();
  await page.keyboard.press("h");
  await expect(page.getByTestId("sc-edit.split")).toContainText("H");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("shortcuts-dialog")).toHaveCount(0);
  await page.locator("body").focus().catch(() => undefined);
  await page.keyboard.press("?");
  await expect(panel).toBeVisible();
  await page.getByTestId("help-tab-keys").click();
  await expect(page.getByTestId("help-key-edit.split").locator("kbd")).toHaveText(["H"]);
  // Articles follow the keymap too.
  await page.getByTestId("help-tab-articles").click();
  await page.getByTestId("help-article-trim").click();
  await expect(page.getByTestId("help-article")).toContainText("press H");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("help: typing ? in a text field types it, it does not open Help", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "a keyboard detail; the phone run covers opening Help");
  await boot(page);
  await page.keyboard.press("ControlOrMeta+K"); // the command palette's search field
  const field = page.getByRole("combobox").or(page.locator(".palette input")).first();
  await expect(field).toBeFocused();
  await page.keyboard.type("?");
  await expect(field).toHaveValue("?");
  await expect(page.getByTestId("help-panel")).toHaveCount(0);
});
