import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M4 lane I (UX-1, UX-2; `docs/features/effects.md` "Finding effects"): a first-timer's way to effects, transitions and looks. Two whole clips
 * (no footage past the cut, the state after every import), the Effects tool from the rail or the phone strip, its empty state, the transition
 * at the cut (the outgoing clip's last frame is held, so it is stored instead of silently refused), a look, the palette's effect commands and
 * the effect search.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const SEC = 705_600_000;

interface Fx { effect: string }
interface C { id: string; start: number; duration: number; effects?: Fx[]; transition?: { effect: string; duration: number } }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { id: string; kind: string; clips: C[] }[] }[] }; selection: Set<string> }; setSelection(s: Set<string>): void; apply(o: unknown): Promise<unknown> } };
const clips = (page: Page): Promise<C[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips);
const click = (page: Page, id: string) => page.getByTestId(id).first().evaluate((el) => (el as HTMLElement).click()); // the phone sheet may still be settling

/** A fresh project with two whole one-second clips touching at 1 s, nothing selected. */
async function twoClips(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(async () => {
    const s = (window as unknown as Win).__overcutStore;
    const tr = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!;
    const c = tr.clips[0]!;
    await s.apply({ op: "insert_clip", track: tr.id, clip: { ...c, id: "0000000000000000000000000000cc01", start: c.start + c.duration, link: undefined } });
    s.setSelection(new Set());
  });
  expect((await clips(page)).length).toBe(2);
  if (phone) await page.keyboard.press("Escape"); // the Media sheet
}

test("a first-timer finds Effects, puts a transition between two whole clips and a look on one (UX-1, UX-2)", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const started = Date.now();
  await twoClips(page, phone);

  // The entry: a named tool in the rail (desktop) and in the bottom strip (phone), with nothing selected.
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await expect(page.getByTestId("fx-tool-empty")).toBeVisible();
  await click(page, "fx-tool-select"); // the clip at the playhead: the first one
  const [a, b] = await clips(page);
  await expect.poll(() => page.evaluate(() => [...(window as unknown as Win).__overcutStore.getState().selection])).toContain(a!.id);

  // The first clip has nothing before it: the tab says where the transition goes and selects that clip.
  await click(page, "fx-tab-transition");
  await expect(page.getByTestId("fx-transition-first")).toBeAttached();
  await click(page, "fx-transition-next");
  await expect.poll(() => page.evaluate(() => [...(window as unknown as Win).__overcutStore.getState().selection])).toContain(b!.id);

  // The picker is open (no transition yet); Dissolve is stored at its full length although the first clip has no footage left (UX-1).
  await expect(page.getByTestId("transition-picker")).toBeAttached();
  await click(page, "transition-dissolve");
  await expect.poll(async () => (await clips(page))[1]!.transition).toEqual(expect.objectContaining({ effect: "overcut.dissolve", duration: SEC }));
  await expect(page.getByTestId("fx-transition-handle")).toBeAttached(); // "its last frame is held"

  // A look from the Colour tab.
  await click(page, "fx-tab-colour");
  await click(page, "col-look-overcut.look-teal-orange");
  await expect.poll(async () => (await clips(page))[1]!.effects?.map((e) => e.effect)).toEqual(["overcut.look-teal-orange"]);

  // The preview keeps drawing across the cut with the held frame (no decoder or GPU error).
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
  expect(Date.now() - started).toBeLessThan(120_000);
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});

test("the palette finds effects, transitions, looks and green screen by plain words, and the effect picker has a search", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "keyboard palette: desktop; the search is the same component on the phone");
  await twoClips(page, false);
  await page.evaluate(() => { const s = (window as unknown as Win).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });

  // "green screen" finds chroma key; Enter puts it on the selected clip and shows its controls in the Effects tool.
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("green screen");
  await expect(page.getByTestId("palette").getByRole("option").first()).toContainText("chroma key");
  await page.getByTestId("palette-input").press("Enter");
  await expect.poll(async () => (await clips(page))[0]!.effects?.map((e) => e.effect)).toEqual(["overcut.chroma-key"]);
  await expect(page.getByTestId("fx-tool").getByTestId("fx-card-0")).toBeVisible();

  // "dissolve" opens the Transition tab with its search focused.
  const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await blur();
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("dissolve");
  await expect(page.getByTestId("palette").getByRole("option").first()).toContainText("Add a transition");
  await page.getByTestId("palette-input").press("Enter");
  await expect(page.getByTestId("transition-search")).toBeFocused();

  // "filter" opens the effect catalogue with its search focused; typing narrows the list, Enter adds the first match.
  await blur();
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("filter");
  await expect(page.getByTestId("palette").getByRole("option").first()).toContainText("Add an effect");
  await page.getByTestId("palette-input").press("Enter");
  await expect(page.getByTestId("fx-search")).toBeFocused();
  await page.getByTestId("fx-search").fill("vignette");
  await expect(page.getByTestId("fx-pick-overcut.vignette")).toBeVisible();
  await expect(page.getByTestId("fx-pick-overcut.rgb-split")).toHaveCount(0);
  await page.getByTestId("fx-search").fill("zzzz");
  await expect(page.getByTestId("fx-none")).toBeVisible();
  await page.getByTestId("fx-search").fill("vignette");
  await page.getByTestId("fx-search").press("Enter");
  await expect.poll(async () => (await clips(page))[0]!.effects?.map((e) => e.effect)).toEqual(["overcut.chroma-key", "overcut.vignette"]);
});
