import { expect, type Page } from "@playwright/test";

export type FxTab = "effects" | "transition" | "colour" | "mask";

/**
 * M4 UX rethink (`docs/m4/ux-rethink.md`): effects, the transition, colour and masks are edited only in the Effects tool. Opens it (rail panel or
 * phone sheet) on `tab` through Details' "Effects, transition, colour and masks" row when Details is on screen, else the way that row does.
 */
export async function openFx(page: Page, tab: FxTab = "effects"): Promise<void> {
  const link = page.getByTestId("insp-fx-link");
  if (await link.count()) await link.first().evaluate((el) => (el as HTMLElement).click());
  else await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:effects", { detail: { tab: "effects" } })));
  await expect(page.getByTestId("fx-tool")).toBeAttached();
  await page.getByTestId(`fx-tab-${tab}`).evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId(`fx-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
  // A clip with no effects opens on the catalogue; these specs start from the stack (as Details' section did) and open the catalogue themselves.
  if (tab === "effects" && (await page.getByTestId("fx-add").getAttribute("aria-expanded")) === "true") await page.getByTestId("fx-add").evaluate((el) => (el as HTMLElement).click());
}
