import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { openFx } from "./fx-open";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * M4 UX rethink (`docs/m4/ux-rethink.md`): one home for how a clip looks (the Effects tool: Effects, Transition, Colour, Mask; Details keeps one row
 * that leads there; the speed ramp follows Speed's one-tap actions), edits move the playhead into the clip they change, what is applied comes before the catalogue,
 * one value row with a full-width slider, and the scopes sit in the Effects tool instead of over the timeline or the phone sheet.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
type Clip = { id: string; effects?: { id: string; effect: string }[] };
type Win = { __overcutStore: { getState(): { playhead: number; project: { sequences: { tracks: { kind: string; clips: Clip[] }[] }[] } }; setSelection(s: Set<string>): void; setPlayhead(f: number): void } };
const pictures = (page: Page) => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips);
const click = (page: Page, id: string) => page.getByTestId(id).first().evaluate((el) => (el as HTMLElement).click()); // a phone sheet may still be settling
const shot = async (page: Page, name: string) => { if (process.env.SHOT_DIR) { const v = page.viewportSize()!; await page.screenshot({ path: `${process.env.SHOT_DIR}-${name}-${v.width}x${v.height}.png` }); } };

async function start(page: Page, phone: boolean): Promise<void> {
  const vp = /^(\d+)x(\d+)$/.exec(process.env.SHOT_VP ?? ""); // before/after screenshots at the sizes of the brief
  if (vp) await page.setViewportSize({ width: Number(vp[1]), height: Number(vp[2]) });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([CLIP, CLIP]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone) await page.keyboard.press("Escape");
}
const select = (page: Page, i: number) => page.evaluate((i) => { const s = (window as unknown as Win).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[i]!.id])); }, i);
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("one home: Details has one row to the Effects tool, its four tabs hold effects, transition, colour and masks; copy and paste sit by Add effect", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await start(page, phone);
  await select(page, 0);
  if (phone) await stripTool(page, "edit");
  await expect(page.getByTestId("insp-fx-link")).toBeAttached();
  for (const gone of ["insp-effects", "insp-colour", "insp-masks"]) await expect(page.getByTestId(gone)).toHaveCount(0);
  await expect(page.getByTestId("insp-fx-summary")).toHaveText("None yet");

  await openFx(page, "effects");
  for (const tab of ["effects", "transition", "colour", "mask"]) await expect(page.getByTestId(`fx-tab-${tab}`)).toBeAttached();
  await expect(page.getByTestId("fx-tab-more")).toHaveCount(0);
  // On a phone the tab row is the sheet's header: on the same row as the close button, no title row above it.
  if (phone) {
    const tabs = (await page.getByTestId("fx-tab-effects").boundingBox())!;
    const close = (await page.locator(".library .sheet-close").first().boundingBox())!;
    expect(Math.abs((tabs.y + tabs.height / 2) - (close.y + close.height / 2))).toBeLessThan(24);
  }
  // Undo stays in reach while the Effects sheet is open (it opened at half, where the timeline toolbar steps aside).
  await expect(page.getByRole("button", { name: /^Undo/ }).first()).toBeVisible();
  await click(page, "fx-add");
  await click(page, "fx-pick-overcut.vignette");
  await expect.poll(async () => (await pictures(page))[0]!.effects?.length ?? 0).toBe(1);
  // Copy and paste beside Add effect, 44 px, Paste wakes up after Copy, and pastes onto the second clip.
  for (const id of ["fx-add", "fx-copy", "fx-paste"]) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(43.5);
  await expect(page.getByTestId("fx-paste")).toBeDisabled();
  await click(page, "fx-copy");
  await expect(page.getByTestId("fx-paste")).toBeEnabled();
  await select(page, 1);
  await click(page, "fx-paste");
  await expect.poll(async () => (await pictures(page))[1]!.effects?.map((e) => e.effect)).toEqual(["overcut.vignette"]);
  await shot(page, "effects");
  // The mask tab is the Masks editor.
  await click(page, "fx-tab-mask");
  await expect(page.getByTestId("mask-add")).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
});

test("see what you change: a look or a transition on a clip the playhead is not over moves the playhead into it", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await start(page, phone);
  await page.evaluate(() => (window as unknown as Win).__overcutStore.setPlayhead(0));
  await select(page, 1); // the second clip: frames 30..59, the playhead on the first
  await openFx(page, "colour");
  await click(page, "col-look-overcut.look-noir");
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().playhead)).toBe(30);
  // Already over the clip: a change never moves it.
  await page.evaluate(() => (window as unknown as Win).__overcutStore.setPlayhead(45));
  await page.getByTestId("col-quick-overcut.colour-exposure").press("ArrowRight"); // EP-16: Brightness in Adjust adds Exposure
  await expect.poll(async () => (await pictures(page))[1]!.effects?.length).toBe(2);
  expect(await page.evaluate(() => (window as unknown as Win).__overcutStore.getState().playhead)).toBe(45);
  // A transition lands half way through it.
  await page.evaluate(() => (window as unknown as Win).__overcutStore.setPlayhead(0));
  await click(page, "fx-tab-transition");
  await click(page, "transition-dissolve");
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().playhead)).toBe(45); // 1 s + 0.5 s of its 1 s
});

test("applied first: a look's strength and the colour tools on the clip come before the 20 looks; one value row with a full-width slider", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await start(page, phone);
  await select(page, 0);
  await openFx(page, "colour");
  await click(page, "col-look-overcut.look-noir");
  await page.getByTestId("col-quick-overcut.colour-exposure").press("ArrowRight"); // EP-16: the Adjust sliders sit at the top
  await expect(page.getByTestId("col-on")).toBeAttached();
  const y = async (sel: string) => (await page.locator(sel).first().boundingBox())!.y;
  // M5 B0-16 (stale on a phone): a phone sheet shows Colour in parts; the look's strength leads the Looks part, Adjust is a part of its own.
  await reveal(page.getByTestId("col-strength-slider"));
  expect(await y("[data-testid=col-strength-slider]")).toBeLessThan(await y("[data-testid=col-looks]"));
  if (!phone) expect(await y("[data-testid=col-quick-row-overcut\\.colour-exposure]")).toBeLessThan(await y("[data-testid=col-looks]"));
  // The strength row: its value and remove button do not lie on the slider (FD5-6).
  const slider = (await page.getByTestId("col-strength-slider").boundingBox())!;
  const remove = (await page.getByTestId("col-look-remove").boundingBox())!;
  expect(remove.y + remove.height).toBeLessThanOrEqual(slider.y + 1);
  // The slider takes the panel's width (FP5-1: a phone slider had about 89 px of travel).
  const body = (await page.locator(".fxt-body").first().boundingBox())!;
  const fx = (await pictures(page))[0]!.effects!.find((e) => e.effect === "overcut.colour-exposure")!;
  await click(page, "col-quick-more-overcut.colour-exposure"); // EP-16: Exposure's own sliders open under its Adjust row
  await reveal(page.getByTestId(`fx-slider-${fx.id}-0`)); // M5 B0-16: the card opens in the Tools part of a phone sheet
  const exp = (await page.getByTestId(`fx-slider-${fx.id}-0`).boundingBox())!;
  expect(exp.width).toBeGreaterThanOrEqual(body.width * 0.7);
  expect(exp.height).toBeGreaterThanOrEqual(43.5);
  await shot(page, "colour");
  // A chosen transition: its Duration sits above the cards (no fold, no "Close the list").
  await select(page, 1);
  await click(page, "fx-tab-transition");
  await click(page, "transition-wipe");
  expect(await y("[data-testid=transition-duration]")).toBeLessThan(await y("[data-testid=transition-wipe]"));
  await expect(page.getByText("Close the list")).toHaveCount(0);
  expect(await noSideScroll(page)).toBe(true);
});

test("the speed ramp follows the one-tap actions in Speed, and the palette's 'ramp' and 'mask' go to Speed and to the Mask tab", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await start(page, phone);
  await select(page, 0);
  for (const [query, label, where] of [["mask", /Add a mask/, "mask-add"], ["ramp", /Speed ramp/, "ramp-section"]] as const) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Control+k");
    await page.getByTestId("palette-input").fill(query);
    await expect(page.getByTestId("palette").getByRole("option").first()).toContainText(label);
    await page.getByTestId("palette-input").press("Enter");
    await expect(page.getByTestId(where)).toBeAttached();
  }
  const y = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
  if (phone) await expect(page.getByTestId("ramp-preset-easeIn")).toBeVisible(); // M5 B0-17: a phone sheet's "ramp" lands on the Ramp part
  else {
    expect(await y("ramp-preset-easeIn")).toBeGreaterThan(await y("freeze-frame")); // FP-3: the one-tap actions stay above the fold
    expect(await y("ramp-preset-easeIn")).toBeLessThan(await y("speed-field"));
  }
  await expect(page.getByTestId("ramp-section")).toHaveCount(1);
});

test("scopes live in the Effects tool: never over the timeline, and the tabs stay in view", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await start(page, phone);
  await select(page, 0);
  await openFx(page, "colour");
  await click(page, "col-scopes");
  await expect(page.getByTestId("scopes")).toBeVisible();
  await expect(page.getByTestId("fx-tool").getByTestId("scopes")).toHaveCount(1);
  await expect(page.getByTestId("scopes-summary")).toContainText(/Highlights clipped/, { timeout: 15_000 });
  const s = (await page.getByTestId("scopes").boundingBox())!;
  const tl = (await page.locator(".timeline").first().boundingBox())!;
  if (!phone) expect(s.y + s.height).toBeLessThanOrEqual(tl.y + 1); // the rail panel ends above the timeline
  // Scrolling the Colour tab keeps the tabs on screen, and the scopes too where the panel is tall enough (not the phone sheet).
  await page.locator(".library .panel-body").first().evaluate((el) => { el.scrollTop = 10_000; });
  await page.waitForTimeout(300);
  const tab = (await page.getByTestId("fx-tab-colour").boundingBox())!;
  const lib = (await page.locator(".library").first().boundingBox())!;
  expect(tab.y).toBeGreaterThanOrEqual(lib.y - 1);
  if (!phone) expect((await page.getByTestId("scopes").boundingBox())!.y).toBeGreaterThan(tab.y);
  await shot(page, "scopes");
  await click(page, "scopes-close");
  await expect(page.getByTestId("scopes")).toHaveCount(0);
});
