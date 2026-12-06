import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M4 T2-03 (`docs/features/nested.md`): an adjustment layer from the Effects tool and from the palette. It lands on a video track above the
 * picture, selected, with the effect catalogue open; an effect goes on it; it has no Transition tab; the preview keeps drawing; one undo removes it.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s

interface C { id: string; start: number; duration: number; adjustment?: boolean; effects?: { effect: string }[] }
interface T { id: string; kind: string; name: string; clips: C[] }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: T[] }[] }; selection: Set<string> }; setSelection(s: Set<string>): void } };
const tracks = (page: Page): Promise<T[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks);
const adjustments = async (page: Page): Promise<C[]> => (await tracks(page)).flatMap((t) => t.clips.filter((c) => c.adjustment));
const click = (page: Page, id: string) => page.getByTestId(id).first().evaluate((el) => (el as HTMLElement).click()); // the phone sheet may still be settling

test("an adjustment layer from the Effects tool and the palette changes what is below it, and one undo removes it (T2-03)", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => (window as unknown as Win).__overcutStore.setSelection(new Set()));
  if (phone) await page.keyboard.press("Escape"); // the Media sheet

  // Effects tool, nothing selected: "Add adjustment layer" puts one over the picture on a new video track and opens the catalogue on it.
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await expect(page.getByTestId("fx-tool-empty")).toBeVisible();
  await click(page, "fx-tool-adjust");
  await expect.poll(async () => (await adjustments(page)).length).toBe(1);
  const t1 = await tracks(page);
  const video = t1.filter((t) => t.kind === "video");
  expect(video.map((t) => t.name)).toEqual(["V1", "V2"]);
  const [adj] = await adjustments(page);
  expect(video[1]!.clips.map((c) => c.id)).toEqual([adj!.id]);
  await expect.poll(() => page.evaluate(() => [...(window as unknown as Win).__overcutStore.getState().selection])).toEqual([adj!.id]);
  await expect(page.getByTestId("fx-tab-transition")).toHaveCount(0);
  await expect(page.getByTestId("fx-picker")).toBeAttached();
  await click(page, "fx-pick-overcut.vignette");
  await expect.poll(async () => (await adjustments(page))[0]!.effects?.map((e) => e.effect)).toEqual(["overcut.vignette"]);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  // One undo step takes the effect off, the next the layer and its track.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await adjustments(page)).length).toBe(0);
  expect((await tracks(page)).filter((t) => t.kind === "video").length).toBe(1);

  if (!phone) {
    // The palette finds it by plain words (keyboard parity).
    await page.keyboard.press("Control+k");
    await page.getByTestId("palette-input").fill("adjustment layer");
    await expect(page.getByTestId("palette").getByRole("option").first()).toContainText("Add adjustment layer");
    await page.getByTestId("palette-input").press("Enter");
    await expect.poll(async () => (await adjustments(page)).length).toBe(1);
  }
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});

type W2 = { __overcutStore: { getState(): { project: { sequences: { id: string; name: string; tracks: T[] }[] }; main: { sequences: { id: string; tracks: T[] }[] } | null; nest: string[]; selection: Set<string> }; setSelection(s: Set<string>): void } };
interface NC extends C { nested?: string }

test("Make nested clip from the palette, open it from Details, edit inside, go back, undo (T2-03)", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.skip(phone, "the palette is the keyboard path; the phone runs the same commands from the clip menu");
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const st = () => page.evaluate(() => { const s = (window as unknown as W2).__overcutStore.getState(); return { seqs: s.project.sequences.map((q) => ({ id: q.id, name: q.name, tracks: q.tracks.map((t) => ({ kind: t.kind, clips: t.clips as NC[] })) })), nest: [...s.nest], main: !!s.main, sel: [...s.selection] }; });
  const pic = (await st()).seqs[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
  await page.evaluate((id) => (window as unknown as W2).__overcutStore.setSelection(new Set([id])), pic.id);

  const palette = async (words: string, first: string) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Control+k");
    await page.getByTestId("palette-input").fill(words);
    await expect(page.getByTestId("palette").getByRole("option").first()).toContainText(first);
    await page.getByTestId("palette-input").press("Enter");
  };
  await palette("nested", "Make nested clip");
  await expect.poll(async () => (await st()).seqs.length).toBe(2);
  let s = await st();
  const [main, inner] = s.seqs;
  const nestClip = main!.tracks.find((t) => t.kind === "video")!.clips[0]!;
  expect(nestClip.nested).toBe(inner!.id);
  expect(main!.tracks.find((t) => t.kind === "audio")!.clips).toEqual([]); // the linked sound went inside with its picture
  expect(inner!.tracks.map((t) => [t.kind, t.clips.length])).toEqual([["video", 1], ["audio", 1]]);
  expect(s.sel).toEqual([nestClip.id]);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");

  // Open it from Details: the timeline shows what is inside, the bar says where we are.
  await page.getByTestId("insp-open-nest").click();
  await expect(page.getByTestId("nest-bar")).toBeVisible();
  await expect(page.getByTestId("nest-bar")).toContainText(inner!.name);
  s = await st();
  expect(s.nest).toEqual([inner!.id]);
  expect(s.seqs[0]!.id).toBe(inner!.id);

  // An edit inside lands in the nested sequence and shows through the nested clip.
  await page.evaluate((id) => (window as unknown as W2).__overcutStore.setSelection(new Set([id])), pic.id);
  await palette("vignette", "Add a vignette");
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as W2).__overcutStore.getState().main!.sequences[1]!.tracks[0]!.clips[0] as C)).effects?.map((e) => e.effect)).toEqual(["overcut.vignette"]);

  // Back out: the main sequence again, the nested clip selected.
  await page.getByTestId("nest-back").click();
  await expect(page.getByTestId("nest-bar")).toHaveCount(0);
  s = await st();
  expect(s.seqs[0]!.id).toBe(main!.id);
  expect(s.sel).toEqual([nestClip.id]);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  // Undo the vignette, then the nesting: the picture and its sound are back where they were.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await st()).seqs.length).toBe(1);
  s = await st();
  expect(s.seqs[0]!.tracks.map((t) => t.clips.map((c) => c.id))).toEqual([[pic.id], [expect.any(String)]]);
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});
