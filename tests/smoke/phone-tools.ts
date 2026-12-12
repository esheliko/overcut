import type { Locator, Page } from "@playwright/test";

/**
 * M5 B0-13: a phone's clip strip shows its five most used tools (Split, Speed, Volume, Effects, Delete), More and "‹ Tools"; Edit, Crop,
 * Duplicate, Replace, Extend, Detach, Group and Keyframe open from More. Taps strip tool `id`, opening More first when the tool is there.
 */
export async function stripTool(page: Page, id: string, how: "click" | "tap" = "click"): Promise<void> {
  const tool = page.getByTestId(`strip-${id}`);
  let target = tool;
  if (!(await tool.isVisible())) {
    const more = page.getByTestId("strip-more");
    if (await more.isVisible()) {
      if (how === "tap") await more.tap(); else await more.click();
    } else if (id === "edit") {
      // A tablet or desktop has no clip strip: Edit is the Tools bar's button there.
      target = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" });
    }
  }
  if (how === "tap") await target.tap(); else await target.click();
}

/**
 * M5 B0-3 / B0-16 / B0-17: a phone tool sheet shows one part of a long tool at a time (Colour: Adjust, Looks, Tools, My looks; Speed: Speed, Ramp;
 * Audio: Volume, Clean up and effects; Text: Words, Style, Layout, Motion). Opens the part that holds `target` (nothing to do on a docked panel,
 * where every part shows, or when its part is already open).
 */
export async function reveal(target: Locator): Promise<void> {
  await target.first().waitFor({ state: "attached" });
  const tab = await target.first().evaluate((el) => {
    const part = el.closest("[data-sheet-part]");
    if (!part || part.hasAttribute("data-on")) return null;
    const name = part.getAttribute("data-sheet-part");
    for (let p = part.parentElement; p; p = p.parentElement) {
      const row = p.querySelector(".sheet-parts");
      if (row && getComputedStyle(row).display !== "none") return row.querySelector(`[data-testid$="-${name}"]`)?.getAttribute("data-testid") ?? null;
    }
    return null;
  });
  if (tab) await target.page().getByTestId(tab).click();
}
