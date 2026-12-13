import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M3 final desktop audit (`docs/features/text.md`): FD-1 the Text tab and the caption style row fit their panel (bounding boxes) at 1280x800,
 * 1440x900, 1920x1080 and 390x844; FD-2 / FD-3 axe (colour contrast, label-content-name-mismatch) is clean on the Text, Captions and Voice-over
 * panels in the dark and light themes; FD-4 a quick style tile restyles the selected title (one undo step) and adds a title with nothing selected.
 * The tests make their own context (viewport, touch, theme), so they run under the "desktop" project only.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
const SRT = { name: "cues.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:00,000 --> 00:00:00,800\nHello there\n\n") };
type TextClip = { id: string; text?: { text: string; stroke?: unknown; background?: unknown } };

test.beforeEach(({ browserName }, info) => { void browserName; test.skip(info.project.name !== "desktop", "makes its own contexts"); });

const texts = (page: Page) => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { clips: TextClip[] }[] }[] }> } } } }).__overcut;
  return (await session.editing.project()).sequences[0]!.tracks.flatMap((t) => t.clips).filter((c) => c.text);
});

async function open(browser: Browser, width: number, height: number, theme = "dark"): Promise<Page> {
  const touch = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  await page.addInitScript((th) => { try { localStorage.setItem("overcut.theme", th); } catch { /* ignore */ } }, theme);
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  return page;
}

async function tool(page: Page, name: "Text" | "Captions" | "Voice-over", testid: string): Promise<void> {
  const via = name === "Voice-over" ? "Audio" : name; // full UX pass: Voice-over opens from the Audio tool
  if ((page.viewportSize()?.width ?? 0) < 500) {
    if (!(await page.getByTestId("strip-text").isVisible())) await page.locator(".tool-back").click();
    await page.getByTestId(`strip-${via.toLowerCase()}`).click();
  } else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: via, exact: true }).click();
  if (name === "Voice-over") await page.getByTestId("audio-voiceover").click();
  await expect(page.getByTestId(testid)).toBeVisible();
}

/** Elements under `sel` that stick out of their panel (the docked column or the phone sheet) sideways. */
const outside = (page: Page, sel: string) => page.evaluate((sel) => {
  const out: string[] = [];
  for (const el of document.querySelectorAll(`${sel}, ${sel} *`)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const panel = el.closest('[data-testid="panel-inspector"], [data-testid="panel-tool"]');
    if (!panel) continue;
    const p = panel.getBoundingClientRect();
    if (r.right > p.right + 0.5 || r.left < p.left - 0.5) out.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(" ")[0]} ${el.getAttribute("data-testid") ?? ""} ${Math.round(r.left - p.left)}..${Math.round(r.right - p.right)}`);
  }
  return out;
}, sel);

for (const [w, h] of [[1280, 800], [1440, 900], [1920, 1080], [390, 844]] as const) {
  test(`FD-1: the Text tool, the Text tab and the caption styles fit their panel at ${w}x${h}`, async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await open(browser, w, h);
    await tool(page, "Text", "text-tool");
    expect(await outside(page, '[data-testid="text-tool"]'), "the Text tool").toEqual([]);
    await page.getByTestId("text-add").click();
    await expect(page.getByTestId("text-section")).toBeVisible();
    expect(await outside(page, '[data-testid="text-section"]'), "the Text tab of a title").toEqual([]);
    // A subtitle cue: the same tab with the caption style row (four tiles).
    await page.getByTestId("timeline-media-input").setInputFiles(SRT); // the timeline's own import (Ctrl/Cmd+I): the Media bin is not open
    await expect(page.locator(".caption-style")).toHaveCount(4, { timeout: 15_000 });
    expect(await outside(page, '[data-testid="text-section"]'), "the Text tab of a cue").toEqual([]);
    await page.context().close();
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`FD-2 / FD-3: axe is clean on the Text, Captions and Voice-over panels (${theme})`, async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await open(browser, 1440, 900, theme);
    const found: string[] = [];
    const scan = async (what: string) => {
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
      const r = await new AxeBuilder({ page }).include('[data-testid="panel-tool"]').withRules(["color-contrast", "label-content-name-mismatch", "label", "button-name"]).analyze();
      for (const v of r.violations) found.push(`${what} ${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${(n.failureSummary ?? "").split("\n").slice(1, 2).join("")}`).join(", ")}`);
    };
    await tool(page, "Text", "text-add");
    await scan("Text");
    await page.getByTestId("text-add").click(); // a title selected: the tiles restyle (the group's name changes, the tiles' do not)
    await expect(page.getByTestId("text-presets")).toHaveAttribute("data-mode", "restyle");
    await scan("Text (restyle)");
    await tool(page, "Captions", "captions-run");
    await scan("Captions");
    await tool(page, "Voice-over", "panel-tool");
    await expect(page.locator('[data-testid="record-main"], [data-testid="record-allow"]').first()).toBeVisible();
    await scan("Voice-over");
    expect(found).toEqual([]);
    await page.context().close();
  });
}

test("FD-4: a style tile restyles the selected title (one undo step); with nothing selected it adds one", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await open(browser, 1280, 800);
  await tool(page, "Text", "text-add");
  await page.getByTestId("text-add").click();
  await expect.poll(async () => (await texts(page)).length).toBe(1);
  await expect(page.getByTestId("text-presets")).toHaveAttribute("data-mode", "restyle");
  // Selected: Outline restyles it, words kept, no second title.
  await page.getByTestId("text-preset-outline").click();
  await expect.poll(async () => (await texts(page))[0]?.text?.stroke ?? null).not.toBeNull();
  let all = await texts(page);
  expect(all).toHaveLength(1);
  expect(all[0]!.text!.text).toBe("Your text");
  // Box: one more restyle (the outline goes, the box comes); one undo brings the outline back.
  await page.getByTestId("text-preset-box").click();
  await expect.poll(async () => (await texts(page))[0]?.text?.background ?? null).not.toBeNull();
  expect((await texts(page))[0]!.text!.stroke ?? null).toBeNull();
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => (await texts(page))[0]?.text?.background ?? null).toBeNull();
  expect((await texts(page))[0]!.text!.stroke ?? null).not.toBeNull();
  expect(await texts(page)).toHaveLength(1);
  // Nothing selected: Box adds a second title in that style.
  await page.evaluate(() => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set()));
  await expect(page.getByTestId("text-presets")).toHaveAttribute("data-mode", "add");
  await page.getByTestId("text-preset-box").click();
  await expect.poll(async () => (await texts(page)).length).toBe(2);
  all = await texts(page);
  expect(all.filter((c) => c.text?.background)).toHaveLength(1);
  await page.context().close();
});
