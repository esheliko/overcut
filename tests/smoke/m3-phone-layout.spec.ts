import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit opens from the strip's More with a clip selected

/**
 * M3 wave 5, phone layout (W1A-4, W1A-5, W2A-5, B-07, B-08; docs/features/editor-layouts.md "M3 W5"). On a phone or a tablet a tool sheet never
 * shrinks the picture to a stamp or hides the playhead, and every tool is reachable without hunting:
 * - Text, Audio, Captions and Edit at their default detent: the picture keeps >= 40 % of its sheet-closed area (or is >= 160 px tall) and the ruler with
 *   the playhead stays in view above the sheet; at half and full too, with the ruler and the top of a lane (M3 FP-3).
 * - With a clip selected, Text is two taps away ("Tools", then Text).
 * - The phone tool strip shows a scroll cue when it is wider than the screen.
 * - "Full-quality stills" is an app-menu switch (it overlapped "Jump to end" at 768x1024 as a chip, B-08).
 * No horizontal page scroll, strip targets >= 44 px. Needs a build with the engine.
 */
const FIX = resolve("crates/media/tests/fixtures");
const CLIP = resolve(FIX, "h264_aac.mp4"); // picture and sound
const TONE = resolve(FIX, "tone.mp3"); // a music clip on its own lane
const RULER = 30, LANE = 60;
const PHONES = [{ width: 320, height: 568 }, { width: 360, height: 640 }, { width: 390, height: 844 }, { width: 390, height: 664 }] as const;
const TABLET = { width: 768, height: 1024 } as const;
type Box = { x: number; y: number; width: number; height: number };

async function boot(page: Page) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
}
const phoneOf = (page: Page) => page.viewportSize()!.width < 720;
async function importAll(page: Page) {
  const phone = phoneOf(page);
  if (phone) await page.getByTestId("strip-media").click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(TONE);
  await expect(page.locator("#tl-summary")).toContainText("3 tracks", { timeout: 20_000 });
  if (phone && await page.getByTestId("strip-media").getAttribute("aria-pressed") === "true") await page.getByTestId("strip-media").click();
  await expect(page.getByTestId("toast")).toBeEmpty({ timeout: 20_000 }); // the canvas and "sound runs past" notes sit on the ruler while they show
  await settled(page);
}
/** Waits until the picture and the timeline stop moving (sheet height transition, an import resizing the picture). */
async function settled(page: Page) {
  let last = "";
  await expect.poll(async () => {
    await page.waitForTimeout(120);
    const now = await page.evaluate(() => [".canvas", '[data-testid="timeline-canvas"]', '[data-testid="panel-tool"]'].map((s) => JSON.stringify(document.querySelector(s)?.getBoundingClientRect())).join());
    const same = now === last; last = now; return same;
  }, { timeout: 10_000 }).toBe(true);
}
const box = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
/** Selects the first video clip through the store (the panels read the same store). */
const selectVideo = (page: Page) => page.evaluate(() => {
  type S = { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void };
  const st = (window as unknown as { __overcutStore: S }).__overcutStore;
  const v = st.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id;
  st.setSelection(new Set([v]));
});
const deselect = (page: Page) => page.evaluate(() => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set()));

/** The geometry a sheet must respect: picture size, ruler and the first lane above the sheet, nothing covering the ruler. */
async function measure(page: Page) {
  await settled(page);
  return page.evaluate(([ruler]) => {
    const r = (s: string) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null; };
    const sheet = document.querySelector('.library[data-open="true"][data-detent]') ? r('.library[data-open="true"]') : null;
    const tl = r('[data-testid="timeline-canvas"]')!;
    const y = tl.y + ruler! / 2;
    const hit = document.elementFromPoint(tl.x + tl.width / 2, y);
    return { canvas: r(".canvas")!, tl, sheet, rulerFree: !!hit?.closest('[data-testid="timeline-canvas"]'), sw: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight };
  }, [RULER]);
}
type Geo = Awaited<ReturnType<typeof measure>>;
function keepsWork(g: Geo, closed: Box, what: string, lane = true) {
  const area = g.canvas.width * g.canvas.height, before = closed.width * closed.height;
  test.info().annotations.push({ type: what, description: `${Math.round(g.canvas.width)}x${Math.round(g.canvas.height)} of ${Math.round(closed.width)}x${Math.round(closed.height)} (${Math.round((100 * area) / before)} %), timeline ${Math.round(g.tl.y)}-${Math.round(g.tl.y + g.tl.height)}, sheet top ${g.sheet ? Math.round(g.sheet.y) : "-"}` });
  expect(area >= 0.4 * before - 1 || g.canvas.height >= 159.5, `${what}: the picture keeps 40 % of its area or 160 px of height`).toBe(true);
  const bottom = g.sheet ? g.sheet.y : g.vh;
  expect(g.tl.y + RULER, `${what}: the ruler and the playhead are above the sheet`).toBeLessThanOrEqual(bottom + 0.5);
  if (lane) expect(g.tl.y + RULER + LANE, `${what}: the first lane shows whole`).toBeLessThanOrEqual(bottom + 0.5);
  else expect(g.tl.y + RULER + 24, `${what}: the top of the first lane shows`).toBeLessThanOrEqual(bottom + 0.5);
  expect(g.rulerFree, `${what}: nothing covers the ruler`).toBe(true);
  expect(g.sw, `${what}: no horizontal page scroll`).toBeLessThanOrEqual(g.vw);
}

for (const size of PHONES) {
  test.describe(`phone ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });

    test("Text, Audio, Captions and Edit sheets keep the picture and the playhead in view, at every detent", async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "phone only");
      await boot(page);
      await importAll(page);
      const closed = await box(page, ".canvas");
      expect((await measure(page)).sheet).toBeNull();
      for (const tool of ["text", "audio", "captions", "edit"] as const) {
        if (tool === "edit") await selectVideo(page);
        await stripTool(page, tool); // M5 B0-13: Edit opens from More with a clip selected
        // Editing polish EP-12: a tool sheet opens at half (it opened at the peek, about 120 px of controls); half keeps the picture at its size.
        await expect(page.locator('.library[data-open="true"][data-detent="half"]')).toBeVisible();
        await expect(page.getByTestId("sheet-scrim"), "a reflowing sheet has no dimmed backdrop over the work").toHaveCount(0);
        const opened = await measure(page);
        keepsWork(opened, closed, `${tool} half`); // the ruler and a whole lane stay above it
        // M5 B0-2 (stale: half kept the picture at its size, EP-12): a sheet is as tall as its content needs, so a long tool may take some of the
        // picture, down to 40 % of the height above the sheet (or 160 px); a short one leaves it whole.
        expect(Math.abs(opened.canvas.height - closed.height) <= 1 || opened.canvas.height >= 0.4 * (opened.sheet?.y ?? opened.vh) - 1 || opened.canvas.height >= 159.5, `${tool} half: the picture keeps its size, or 40 % of the room above the sheet`).toBe(true);
        await page.getByTestId("sheet-handle").focus();
        await page.keyboard.press("ArrowDown");
        await expect(page.locator('.library[data-open="true"][data-detent="peek"]')).toBeVisible();
        keepsWork(await measure(page), closed, `${tool} peek`);
        for (const d of ["half", "full"] as const) {
          await page.getByTestId("sheet-handle").focus();
          await page.keyboard.press("ArrowUp");
          await expect(page.locator(`.library[data-open="true"][data-detent="${d}"]`)).toBeVisible();
          const g = await measure(page);
          // M3 FP-3: the picture keeps the same bar at half and full as at the peek (it was a 33x59 stamp at full).
          keepsWork(g, closed, `${tool} ${d}`, false);
          if (process.env.LAYOUT_SHOTS && tool === "audio" && d === "full") await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/sheet-full-${size.width}x${size.height}.png` });
        }
        await page.getByRole("button", { name: "Close panel" }).click();
        await expect(page.locator('.library[data-open="true"][data-detent]')).toHaveCount(0);
        if (tool === "edit") await deselect(page);
      }
      // Closed again: the picture is back to its size.
      await settled(page);
      const back = await box(page, ".canvas");
      expect(Math.abs(back.height - closed.height)).toBeLessThanOrEqual(1);
    });

    test("with three text lanes the Text sheet at its peek still keeps the picture (M3 FP-3: it was 41x72)", async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "phone only");
      await boot(page);
      await importAll(page);
      const closed = await box(page, ".canvas");
      // Three titles on three lanes, through the store (the Text sheet's Add text puts each at the playhead, each on a new lane).
      await page.evaluate(async () => {
        type St = { getState(): { project: { sequences: { id: string; tracks: unknown[] }[] } }; apply(o: unknown[]): Promise<unknown> };
        const st = (window as unknown as { __overcutStore: St }).__overcutStore;
        const seq = st.getState().project.sequences[0]!;
        const T = 705_600_000;
        const lane = (n: number) => ({ op: "add_track", sequence: seq.id, index: seq.tracks.length + n, track: { id: `f00d${String(n).padStart(28, "0")}`, kind: "text", name: `T${n + 1}`, muted: false, locked: false,
          clips: [{ id: `beef${String(n).padStart(28, "0")}`, media: "0".repeat(32), start: 0, source_in: 0, duration: T, speed: { num: 1, den: 1 }, text: { text: `Title ${n + 1}`, font: "sans", size: 0.08, colour: [255, 255, 255], align: "center", line_spacing: 1.2, wrap: 0.8 } }] } });
        for (const n of [0, 1, 2]) await st.apply([lane(n)]);
      });
      await expect(page.locator("#tl-summary")).toContainText("6 tracks", { timeout: 10_000 });
      await settled(page);
      await page.getByTestId("strip-text").click();
      await expect(page.locator('.library[data-open="true"][data-detent="half"]')).toBeVisible(); // EP-12: opens at half
      keepsWork(await measure(page), closed, "text half, 3 text lanes");
      await page.getByTestId("sheet-handle").focus();
      await page.keyboard.press("ArrowDown");
      await expect(page.locator('.library[data-open="true"][data-detent="peek"]')).toBeVisible();
      keepsWork(await measure(page), closed, "text peek, 3 text lanes", false);
    });

    test("with a clip selected Text is two taps away (Tools, then Text); the strip says when it scrolls; targets are 44 px", async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "phone only");
      await boot(page);
      await importAll(page);
      const strip = page.getByTestId("tool-strip");
      // The global strip at this width: a scroll cue at the end when it does not fit (B-07 / BP-7).
      const cue = () => strip.evaluate((el) => ({ more: el.getAttribute("data-more") ?? "", over: el.scrollWidth > el.clientWidth + 1, after: getComputedStyle(el, "::after").opacity }));
      let c = await cue();
      if (c.over) {
        expect(c.more).toContain("end");
        await expect.poll(async () => (await cue()).after).toBe("1");
        await strip.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
        await expect.poll(async () => (await cue()).more).toBe("start");
        await expect.poll(async () => (await cue()).after, "no chevron at the end of the strip").toBe("0");
        await strip.evaluate((el) => el.scrollTo({ left: 0 }));
        await expect.poll(async () => (await cue()).more).toBe("end");
      } else expect(c.more).toBe("");
      // Tap a clip: the clip tools; the first button says where the global tools went.
      const tl = (await page.getByTestId("timeline-canvas").boundingBox())!;
      await page.touchscreen.tap(tl.x + (await originShift(page)) + 68, tl.y + RULER + LANE / 2);
      await expect(strip).toHaveAttribute("data-mode", "clip");
      const back = page.getByTestId("strip-back");
      await expect(back).toHaveText("Tools");
      await expect(back).toHaveAccessibleName("Back to tools");
      const bb = (await back.boundingBox())!;
      expect(bb.width).toBeLessThanOrEqual(56);
      c = await cue();
      // M5 B0-13 (stale: the clip strip was 13 tools and scrolled): five tools, More and Tools fit a phone from 360 px (no scroll, no cue); a
      // 320 px screen scrolls the last one in, with the cue.
      if (size.width >= 360) expect(c.over, "the clip strip fits a phone").toBe(false);
      if (c.over) expect(c.more).toContain("end"); else expect(c.more).toBe("");
      for (const b of await strip.locator("button").all()) {
        const r = (await b.boundingBox())!;
        expect(Math.min(r.width, r.height), await b.getAttribute("data-testid") ?? "").toBeGreaterThanOrEqual(44);
      }
      // Tap 1: Tools. Tap 2: Text, on the first screen of the strip.
      await back.tap();
      await expect(strip).toHaveAttribute("data-mode", "global");
      const text = page.getByTestId("strip-text");
      const tb = (await text.boundingBox())!;
      expect(tb.x + tb.width, "Text is on screen without a swipe").toBeLessThanOrEqual(size.width);
      await text.tap();
      await expect(text).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("panel-tool")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    });
  });
}

test.describe(`tablet ${TABLET.width}x${TABLET.height}`, () => {
  test.use({ viewport: TABLET, hasTouch: true });

  test("the docked Text, Audio, Captions and Edit panels keep the picture and the playhead in view", async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "one run is enough (the viewport is set here)");
    await boot(page);
    await importAll(page);
    const closed = await box(page, ".canvas");
    const rail = page.getByRole("navigation", { name: "Tools" });
    for (const [tool, name] of [["text", "Text"], ["audio", "Audio"], ["captions", "Captions"], ["edit", "Edit"]] as const) {
      if (tool === "edit") await selectVideo(page);
      await rail.getByRole("button", { name, exact: true }).click();
      await expect(rail.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
      keepsWork(await measure(page), closed, tool);
    }
  });

  // Full UX pass (2026-12-11): the "Full quality" chip that overlapped Jump to end here (B-08) is gone; the setting is a switch in the app menu.
  test("Full-quality stills is a switch in the app menu, not a player-bar chip (was B-08)", async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "one run is enough (the viewport is set here)");
    await boot(page);
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    const sw = page.getByTestId("menu-quality-full");
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await sw.click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("overcut.previewFullQuality"))).toBe("on");
    await expect(page.getByTestId("quality-full")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(TABLET.width);
  });
});
