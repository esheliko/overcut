import { expect, openBare, tabTo, test, typeInto } from "./keyboard-only";
import { canvasOpen } from "./canvas-open";

/**
 * M3 T1-11, keyboard only (desktop 1280x800): the onboarding guide (Esc skips it for good), projects (to the library, a new project, open the
 * earlier one) and the settings a project has on desktop: canvas (shape), theme, keyboard shortcuts dialog.
 */
test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("onboarding: the guide takes focus, Esc skips it and it does not come back", async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem("overcut.guide")) localStorage.setItem("overcut.guide", "on"); });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  const guide = page.getByTestId("guide");
  await expect(guide).toBeVisible({ timeout: 20_000 });
  await expect(guide).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(guide).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("overcut.guide"))).toBe("skipped");
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.waitForTimeout(1_000);
  await expect(guide).toHaveCount(0);
});

test("projects: name it, go to the library, make a new one, open the first again", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved", { timeout: 20_000 });
  await page.waitForTimeout(1_500); // a press in the first second after start is taken back (onboarding.spec.ts, toHome)
  const name = page.getByLabel("Project name");
  await tabTo(page, name, 5);
  await typeInto(page, "Keys One");
  await page.keyboard.press("Enter");
  await expect(name).toHaveValue("Keys One");
  await tabTo(page, page.getByTestId("topbar-projects"), 5, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("projects-home")).toBeVisible();
  await tabTo(page, page.getByTestId("projects-new"), 20);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("projects-home")).toHaveCount(0);
  await expect(name).not.toHaveValue("Keys One");
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved", { timeout: 20_000 });
  await page.waitForTimeout(1_500);
  await tabTo(page, page.getByTestId("topbar-projects"), 5);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("projects-home")).toBeVisible();
  const card = page.getByTestId("project-card").filter({ has: page.getByTestId("project-name").getByText("Keys One", { exact: true }) });
  await tabTo(page, card.getByTestId("project-open"), 40);
  await page.keyboard.press("Enter");
  await expect(name).toHaveValue("Keys One", { timeout: 20_000 });
});

test("settings: canvas shape, theme, keyboard shortcuts dialog", async ({ page }) => {
  await openBare(page);
  // Canvas: the preview's canvas button, the shape tiles are one radio group (arrows), Apply.
  const canvas = canvasOpen(page);
  await tabTo(page, canvas, 40);
  await page.keyboard.press("Enter");
  const shapes = page.getByTestId("canvas-shape");
  await expect(shapes).toBeVisible();
  await tabTo(page, shapes.getByRole("radio", { checked: true }), 10);
  const target = page.getByTestId("canvas-shape-9:16");
  for (let i = 0; i < 8 && (await target.getAttribute("aria-checked")) !== "true"; i++) await page.keyboard.press("ArrowRight");
  await expect(target).toHaveAttribute("aria-checked", "true");
  await tabTo(page, page.getByTestId("canvas-apply"), 40);
  await page.keyboard.press("Enter");
  await expect(canvas).toHaveAccessibleName(/^Canvas: 9:16/);
  await expect(canvas).toBeFocused(); // the dialog gives focus back

  // Theme: the top bar's theme menu, arrows and Enter.
  const theme = page.getByTestId("theme-toggle");
  await tabTo(page, theme, 40, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("theme-menu")).toBeVisible();
  const light = page.getByTestId("theme-light");
  for (let i = 0; i < 6 && !(await light.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await expect(light).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("theme-menu")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("overcut.theme"))).toBe("light");
  await expect(theme).toBeFocused();

  // Keyboard shortcuts: the app menu (focus starts on its first row; arrows), the dialog, Esc back to the menu button.
  const menu = page.getByRole("button", { name: "Menu" });
  await tabTo(page, menu, 5);
  await page.keyboard.press("Enter");
  const row = page.getByRole("menuitem", { name: /Keyboard shortcuts/ });
  for (let i = 0; i < 20 && !(await row.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  const dlg = page.getByRole("dialog", { name: /Keyboard shortcuts/ });
  await expect(dlg).toBeVisible();
  expect(await dlg.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(menu).toBeFocused();
});

test("help: ? opens it, type to search, Enter opens the article, the Keyboard tab by arrows, Esc closes and gives focus back (M3 T3-07)", async ({ page }) => {
  await openBare(page);
  await page.keyboard.press("?");
  const panel = page.getByRole("dialog", { name: "Help" });
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("help-search")).toBeFocused();
  await expect(page.getByTestId("help-tab-keys")).toHaveAttribute("aria-selected", "true"); // EP-9: ? opens Help on the Keyboard tab
  await page.keyboard.press("Tab"); // the selected tab is the one tab stop of the list; Home picks the first (Articles)
  await page.keyboard.press("Home");
  await expect(page.getByTestId("help-tab-articles")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("help-search")).toBeFocused();
  await page.keyboard.type("caption");
  const item = page.getByTestId("help-article-captions");
  await tabTo(page, page.getByTestId("help-tab-articles"), 5);
  await tabTo(page, item, 5);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Subtitles and auto captions" })).toBeFocused();
  await tabTo(page, page.getByTestId("help-back"), 10, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(item).toBeFocused();
  await tabTo(page, page.getByTestId("help-tab-articles"), 10, "Shift+Tab");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("help-tab-keys")).toBeFocused();
  await expect(page.getByTestId("help-tab-keys")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  // From the app menu too: Esc gives focus back to the menu button.
  const menu = page.getByRole("button", { name: "Menu" });
  await tabTo(page, menu, 40);
  await page.keyboard.press("Enter");
  const row = page.getByRole("menuitem", { name: /^Help/ });
  for (let i = 0; i < 20 && !(await row.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(menu).toBeFocused();
});
