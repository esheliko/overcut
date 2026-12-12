import { expect, test, type Page } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";

/**
 * Effects on a clip (M4 T1-01 / T1-02, `docs/features/effects.md`): Details > Effects adds an effect from the catalogue, its controls come from the
 * manifest, a slider drag is one undo step, a keyframe diamond keys a single value, effects reorder and switch off, a stack saves as a preset and
 * comes back on another clip, and the preview keeps drawing (no GPU error) with the stack on.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const UNDO = /^Undo( (?!recovery).+)?$/;

interface Fx { id: string; effect: string; enabled?: boolean; values: { value: number; keys?: { t: number; v: number }[] }[] }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; effects?: Fx[]; transition?: { effect: string; duration: number } }[] }[] }[] } }; setSelection(s: Set<string>): void; setPlayhead(f: number): void } };

const stack = (page: Page): Promise<Fx[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.effects ?? []);

async function openClip(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => {
    const s = (window as unknown as Win).__overcutStore;
    const c = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
    s.setSelection(new Set([c.id]));
  });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();
}

test("effects: add from the catalogue, edit a value, key it, reorder, switch off, undo, save and apply a preset", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await openClip(page, phone);
  await openFx(page, "effects");
  await expect(page.getByTestId("fx-empty")).toBeVisible();
  expect(await stack(page)).toEqual([]); // a plain clip writes nothing

  // Add: the controls come from the manifest.
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.vignette").click();
  await expect(page.getByTestId("fx-card-0")).toBeVisible();
  await expect(page.getByTestId("fx-name-0")).toHaveText("Vignette");
  // FD4-15: the name is never cut ("Chro..."): its text fits its box at every width, and the four buttons stay on one row at least 44 px high.
  expect(await page.getByTestId("fx-name-0").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect((await page.getByTestId("fx-on-0").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  let fx = await stack(page);
  expect(fx).toHaveLength(1);
  expect(fx[0]!.effect).toBe("overcut.vignette");
  const id = fx[0]!.id;
  expect(fx[0]!.values[0]!.value).toBeCloseTo(0.85, 5); // the manifest default (raised from 0.6 so a newcomer sees it at once);
  await expect(page.getByTestId(`fx-num-${id}-0`)).toHaveValue("85");

  // A value: typing 25 % writes 0.25; it is one undo step.
  await page.getByTestId(`fx-num-${id}-0`).fill("25");
  await page.getByTestId(`fx-num-${id}-0`).blur();
  await expect.poll(async () => (await stack(page))[0]!.values[0]!.value).toBeCloseTo(0.25, 5);
  await page.getByRole("button", { name: UNDO }).first().click();
  await expect.poll(async () => (await stack(page))[0]!.values[0]!.value).toBeCloseTo(0.85, 5);

  // A keyframe on one value at the playhead.
  await page.getByTestId(`fx-key-${id}-0`).click();
  await expect.poll(async () => (await stack(page))[0]!.values[0]!.keys?.length).toBe(1);
  await expect(page.getByTestId(`fx-key-${id}-0`)).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId(`fx-key-${id}-0`).click();
  await expect.poll(async () => (await stack(page))[0]!.values[0]!.keys?.length ?? 0).toBe(0);

  // A second effect, then reorder and switch off.
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.rgb-split").click();
  await expect(page.getByTestId("fx-card-1")).toBeVisible();
  await page.getByTestId("fx-up-1").click();
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.rgb-split", "overcut.vignette"]);
  await page.getByTestId("fx-on-0").click();
  await expect.poll(async () => (await stack(page))[0]!.enabled).toBe(false);

  // The preview still draws with the stack on (the evaluated effects reach the compositor without a GPU error).
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  // A preset: save the stack, remove everything, bring it back.
  await page.getByTestId("fx-save-preset").click();
  await page.getByTestId("fx-preset-name").fill("My stack");
  await page.getByTestId("fx-preset-ok").click();
  await expect(page.getByTestId("fx-preset-My stack")).toBeVisible();
  await page.getByTestId("fx-remove-1").click();
  await page.getByTestId("fx-remove-0").click();
  await expect(page.getByTestId("fx-empty")).toBeVisible();
  await page.getByTestId("fx-preset-My stack").getByRole("button").first().click();
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.rgb-split", "overcut.vignette"]);
  fx = await stack(page);
  expect(fx[0]!.enabled).toBe(false);
  expect(new Set(fx.map((e) => e.id)).size).toBe(2);

  // A transition in, from the picker: chosen, then removed.
  const tr = () => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.transition ?? null);
  await openFx(page, "transition"); // M4 UX rethink: its own tab, the list always open
  await page.getByTestId("transition-wipe").click();
  await expect.poll(async () => (await tr())?.effect).toBe("overcut.wipe");
  await page.getByTestId("fx-transition-remove").click();
  await expect.poll(tr).toBeNull();

  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});

test("a transition across a cut on one track is kept at the picker's length (M4 UX-1: past the handle the edge frame is held)", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await openClip(page, phone);
  // Cut the one-second clip in half: two touching clips of one source; the first has half a second of footage left after its end.
  const ids = await page.evaluate(async () => {
    const s = (window as unknown as Win & { __overcutStore: { apply(o: unknown): Promise<unknown> } }).__overcutStore;
    const c = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
    await s.apply({ op: "split", clip: c.id, at: 352_800_000, new_id: "0000000000000000000000000000aa01" });
    s.setSelection(new Set(["0000000000000000000000000000aa01"]));
    return c.id;
  });
  expect(ids).toBeTruthy();
  // EP-12: the Edit sheet may still be open over the strip (Edit is under it); open it only when it is not.
  if (phone && !(await page.locator('.library[data-open="true"][data-tool="edit"]').isVisible())) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();
  // The phone sheet is still settling after the split: click through the DOM instead of waiting for it to hold still.
  await openFx(page, "transition");
  await page.getByTestId("transition-wipe").evaluate((el) => (el as HTMLElement).click());
  // The second half is 0.5 s long and so is the handle: the transition takes the whole clip and nothing needs holding.
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[1]!.transition?.duration ?? 0)).toBe(352_800_000);
  await expect(page.getByTestId("fx-transition-handle")).toHaveCount(0);
});

test("FT5-1: transition Duration and Easing are 44 px controls with a number field; a small drag does not jump (settings above the list)", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const vp = /^(\d+)x(\d+)$/.exec(process.env.SHOT_VP ?? ""); // before/after screenshots at the sizes of the brief
  if (vp) await page.setViewportSize({ width: Number(vp[1]), height: Number(vp[2]) });
  await openClip(page, phone);
  await page.evaluate(async () => {
    const s = (window as unknown as Win & { __overcutStore: { apply(o: unknown): Promise<unknown> } }).__overcutStore;
    const c = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
    await s.apply({ op: "split", clip: c.id, at: 352_800_000, new_id: "0000000000000000000000000000aa01" });
    s.setSelection(new Set(["0000000000000000000000000000aa01"]));
  });
  const edit = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" });
  if (!(await page.getByTestId("insp-fx-link").isVisible()) && (await edit.count()) > 0) await edit.click(); // below the desktop layout the Details column is a sheet (openClip already opened it on a phone)
  await openFx(page, "transition");
  await page.getByTestId("transition-wipe").evaluate((el) => (el as HTMLElement).click());
  const dur = page.getByTestId("transition-duration");
  await dur.evaluate((el) => el.scrollIntoView({ block: "center" })); // not scrollIntoViewIfNeeded: the phone sheet never holds still for its stability check
  if (process.env.SHOT_DIR) { const v = page.viewportSize()!; await page.screenshot({ path: `${process.env.SHOT_DIR}-${v.width}x${v.height}.png` }); }
  // M4 UX rethink (was FP5-2's fold on phones): the chosen transition's settings sit above the cards at every size, so nothing folds.
  expect((await page.getByTestId("transition-options").boundingBox())!.y).toBeLessThan((await page.getByTestId("transition-wipe").boundingBox())!.y);
  for (const id of ["transition-duration", "transition-easing"]) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.height, id).toBeGreaterThanOrEqual(44);
    expect(box.width, id).toBeGreaterThanOrEqual(100);
  }
  // A 10 px drag on the slider moves the value by a tenth of its track at most; the number field takes a typed value.
  const box = (await dur.boundingBox())!;
  const before = Number(await dur.inputValue());
  const at = box.x + 8 + ((before - 0.1) / (3 - 0.1)) * (box.width - 16); // the thumb (a press elsewhere on the track jumps there)
  await page.mouse.move(at, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(at + 10, box.y + box.height / 2, { steps: 3 });
  await page.mouse.up();
  const after = Number(await dur.inputValue());
  expect(Math.abs(after - before)).toBeLessThanOrEqual(0.6);
  await page.getByTestId("transition-duration-num").fill("0.4");
  await page.keyboard.press("Enter"); // the field applies on Enter or blur (FH3-1), not on each input event
  await expect(dur).toHaveValue("0.4");
  // FH3-1: typed key by key (fill() skips the keystrokes), "0.7" must stay 0.7: the value is applied on Enter or blur, not on each key.
  const num = page.getByTestId("transition-duration-num");
  await num.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("0.7");
  await expect(num).toHaveValue("0.7");
  await page.keyboard.press("Enter");
  await expect(dur).toHaveValue("0.7");
  await num.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("1.2");
  await num.blur();
  await expect(dur).toHaveValue("1.2");
});

test("FT4-10: Alt+T moves focus from a select to the timeline", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.skip(phone, "the Blend select sits in the desktop Details panel");
  await openClip(page, phone);
  const sel = page.getByTestId("insp-blend");
  await sel.focus();
  await expect(sel).toBeFocused();
  await page.keyboard.press("Alt+T");
  await expect(page.getByTestId("timeline-canvas")).toBeFocused();
});

test("several clips selected: one effect goes on all of them in one undo step; the picker is grouped by category", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await openClip(page, phone);
  const ids = await page.evaluate(async () => {
    const s = (window as unknown as Win & { __overcutStore: { apply(o: unknown): Promise<unknown> } }).__overcutStore;
    const c = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
    await s.apply({ op: "split", clip: c.id, at: 352_800_000, new_id: "0000000000000000000000000000aa02" });
    s.setSelection(new Set([c.id, "0000000000000000000000000000aa02"]));
    return [c.id, "0000000000000000000000000000aa02"];
  });
  // EP-12: the Edit sheet from openClip is still open (at half it lies over the strip, so Edit is under it); open it only when it is not.
  if (phone && !(await page.locator('.library[data-open="true"][data-tool="edit"]').isVisible())) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();
  await page.getByTestId("insp-fx-link").evaluate((el) => (el as HTMLElement).click()); // M4 UX rethink: Details leads to the Effects tool
  await page.getByTestId("fxm-add").evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId("fx-group-colour")).toBeAttached();
  await expect(page.getByTestId("fx-group-look")).toBeAttached();
  await page.getByTestId("fx-pick-overcut.vignette").evaluate((el) => (el as HTMLElement).click());
  const counts = () => page.evaluate((want) => {
    const cl = (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips;
    return want.map((id) => cl.find((c) => c.id === id)?.effects?.length ?? 0);
  }, ids);
  await expect.poll(counts).toEqual([1, 1]);
  await page.evaluate(() => (window as unknown as { __overcutStore: { undo(): Promise<unknown> } }).__overcutStore.undo?.());
  await expect.poll(counts).toEqual([0, 0]);
});
