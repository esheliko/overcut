import { expect, test } from "@playwright/test";

/** M5 lane H (BL-6): a phone on its side keeps the rail on the left as a column that scrolls up and down; every tool can be reached, the page does not
 *  scroll sideways and the picture keeps at least 35% of the width. Touch phone project only. */
for (const [w, h] of [[640, 360], [844, 390]] as const) {
  test(`landscape phone ${w}x${h}: every rail tool is reachable, no sideways scroll, picture >= 35% wide`, async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "touch phone only");
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/");
    await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
    await expect(page.getByTestId("editor")).toHaveAttribute("data-profile", "phone-landscape");
    const nav = page.locator("nav.tools");
    await expect(nav).toBeVisible();
    const tools = nav.locator(".tool");
    const n = await tools.count();
    expect(n).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < n; i++) {
      await tools.nth(i).scrollIntoViewIfNeeded();
      const ok = await tools.nth(i).evaluate((el) => {
        const b = el.getBoundingClientRect(), r = el.closest("nav")!.getBoundingClientRect();
        return b.left >= r.left - 1 && b.right <= r.right + 1 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1 && b.height >= 44;
      });
      expect(ok, `tool ${i} inside the rail and 44 px tall`).toBe(true);
    }
    const m = await page.evaluate(() => {
      const st = document.querySelector(".workspace .stage")!.getBoundingClientRect();
      return { stageShare: st.width / window.innerWidth, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth, railScrollLeft: document.querySelector("nav.tools")!.scrollLeft };
    });
    expect(m.scrollW).toBeLessThanOrEqual(m.innerW);
    expect(m.railScrollLeft).toBe(0);
    expect(m.stageShare).toBeGreaterThanOrEqual(0.35);
  });
}
