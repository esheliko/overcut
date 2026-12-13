import { expect, test, type Browser, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * UX round 17, lane L6 (last P2s of the final audit; docs/m2.1/ux-r17-ledger.md):
 * M2.1-UX-38 on phone and tablet a notice never covers a control: it takes the notice row at the timeline's foot; a short media copy never shows a note.
 * M2.1-UX-39 the first-run trim hint never sits on a lane.
 * M2.1-UX-40 the export dialog's sticky header stays above the content it scrolls over.
 */
type Box = { x: number; y: number; width: number; height: number };
const meets = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const RULER = 30, LANE = 60;
const PORTRAIT = resolve("tests/fixtures/phone-portrait60.mp4"); // a phone video (portrait), 8 s with its sound
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s of picture and its sound
const isPhone = () => test.info().project.name === "phone";

function song(seconds = 30): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  return b;
}
/** The 30 s song as a file (a file list cannot mix paths and buffers). */
const SONG = (): string => { const f = test.info().outputPath("song.wav"); writeFileSync(f, song()); return f; };

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("media-input")).toBeAttached();
}
async function shaped(browser: Browser, width: number, height: number, mobile: boolean): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: mobile, baseURL: test.info().project.use.baseURL });
  return ctx.newPage();
}

/** Every notice on screen (toast, saved-work note, first-run hint) and everything it must never touch. */
const scene = (page: Page) => page.evaluate(([RULER, LANE]) => {
  const r = (e: Element | null) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null; };
  const seen = (e: Element) => { const c = getComputedStyle(e); return !(e as HTMLElement).hidden && c.display !== "none" && c.visibility !== "hidden" && Number(c.opacity) > 0; };
  const els = [...document.querySelectorAll(".toast, .persist-note, .toast-hint")].filter((e) => (e.textContent ?? "").trim() !== "" && seen(e));
  const notices = els.map((e) => ({ id: (e as HTMLElement).dataset.testid ?? e.className, box: r(e)! })).filter((n) => n.box);
  const cv = r(document.querySelector('[data-testid="timeline-canvas"]'))!;
  const tracks = Number(/(\d+) tracks?/.exec(document.querySelector("#tl-summary")?.textContent ?? "")?.[1] ?? 0);
  const lanes = { x: cv.x, y: cv.y + RULER, width: cv.width, height: Math.max(0, Math.min(cv.height - RULER, tracks * LANE)) };
  const controls = [...document.querySelectorAll("button, input, select, a[href], [role=tab], [role=slider]:not(canvas)")]
    .filter((c) => !els.some((n) => n.contains(c)) && seen(c)).map((c) => ({ label: c.getAttribute("aria-label") ?? (c.textContent ?? "").trim().slice(0, 20), box: r(c) }))
    .filter((c): c is { label: string; box: NonNullable<typeof c.box> } => !!c.box && c.box.y < innerHeight && c.box.x < innerWidth);
  return { notices, picture: r(document.querySelector(".stage .canvas")), transport: r(document.querySelector(".player-bar")), lanes, controls, keep: !!document.querySelector('[data-testid="keep-unfinished"]') };
}, [RULER, LANE] as const);

/** A first import of a portrait video and 30 s of music, sampled every 120 ms until both notices (canvas, "Trim to the video") and the hint came and went. */
async function firstImport(page: Page, label: string) {
  await ready(page);
  // Sim8 D5: music imported WITH the first pictures is not offered a trim (nobody edited yet); music added to the edit right after is.
  await page.getByTestId("media-input").setInputFiles([PORTRAIT]);
  await expect(page.getByTestId("canvas-toast")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("media-input").setInputFiles([SONG()]);
  const seen: string[] = [];
  const until = Date.now() + 20_000;
  while (Date.now() < until) {
    const s = await scene(page);
    expect(s.keep, `${label}: a short media copy shows no note (the save pill says it)`).toBe(false);
    for (const [i, n] of s.notices.entries()) {
      if (!seen.includes(n.id)) seen.push(n.id);
      // M5 BL-2 (stale since): a phone's notice sits on the picture's foot (never on the timeline); the picture stays clear elsewhere.
      if (s.picture && !isPhone()) expect(meets(n.box, s.picture), `${label}: ${n.id} over the picture`).toBe(false);
      if (s.transport) expect(meets(n.box, s.transport), `${label}: ${n.id} over the transport`).toBe(false);
      expect(meets(n.box, s.lanes), `${label}: ${n.id} over a lane`).toBe(false);
      for (const c of s.controls) expect(meets(n.box, c.box), `${label}: ${n.id} over the control "${c.label}" at ${Math.round(c.box.x)},${Math.round(c.box.y)}`).toBe(false);
      for (const m of s.notices.slice(i + 1)) expect(meets(n.box, m.box), `${label}: ${n.id} over ${m.id}`).toBe(false);
    }
    if (["canvas-toast", "tl-fit-done", "trim-hint"].every((id) => seen.includes(id)) && s.notices.length === 0) break;
    await page.waitForTimeout(120);
  }
  expect(seen, `${label}: both notices and the hint, one after the other`).toEqual(expect.arrayContaining(["canvas-toast", "tl-fit-done", "trim-hint"]));
}

// ---- M2.1-UX-38 ----
test("UX-38: first import at phone and tablet: no notice over a button, the picture, the transport, a lane or another notice", async ({ page, browser }) => {
  test.setTimeout(180_000);
  if (isPhone()) { await firstImport(page, "390x844"); return; }
  for (const [w, h] of [[1024, 768], [768, 1024]] as const) {
    const p = await shaped(browser, w, h, false);
    await firstImport(p, `${w}x${h} touch`);
    await p.context().close();
  }
});

test("UX-38: on touch a notice sits in the notice row at the timeline's foot (a tablet reserves the overview strip's row; a phone uses its free foot)", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const p = isPhone() ? page : await shaped(browser, 1024, 768, false);
  await ready(p);
  await p.getByTestId("media-input").setInputFiles([PORTRAIT, SONG()]);
  const toast = p.locator(".toast[data-slot='row'][data-placed]"); // placed: before that it waits unseen at its CSS spot
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await p.waitForTimeout(400); // its slide-in
  const tl = (await p.locator(".workspace .timeline").boundingBox())!, n = (await toast.boundingBox())!;
  if (!isPhone()) {
    const row = (await p.locator(".workspace[data-notice-row] .tl-overview").boundingBox())!;
    expect(Math.abs(row.y + row.height - (tl.y + tl.height)), "the reserved row is the timeline's foot").toBeLessThanOrEqual(1.5);
    expect(n.y, "inside the row").toBeGreaterThanOrEqual(row.y - 0.5);
    expect(n.y + n.height, "inside the row").toBeLessThanOrEqual(row.y + row.height + 0.5);
    await p.context().close();
  } else {
    // M5 BL-2 (stale since): a phone's notice is on the picture's foot, in its one compact row, and clear of the whole timeline.
    const pic = (await p.locator(".workspace .stage-view").boundingBox())!;
    expect(n.height, "one compact row").toBeLessThanOrEqual(44.5);
    expect(n.y + n.height, "on the picture's foot").toBeLessThanOrEqual(pic.y + pic.height + 0.5);
    expect(n.y + n.height, "clear of the timeline").toBeLessThanOrEqual(tl.y);
  }
});

// ---- M2.1-UX-39 ----
for (const c of [{ w: 390, h: 844, three: false }, { w: 390, h: 844, three: true }, { w: 360, h: 640, three: false }, { w: 360, h: 640, three: true }]) {
  test(`UX-39: ${c.w}x${c.h}, ${c.three ? "3 lanes" : "a clip with its sound"}: the first-run trim hint is never on a lane, shown once`, async ({ page }) => {
    test.skip(!isPhone(), "phone sizes");
    test.setTimeout(90_000);
    await page.setViewportSize({ width: c.w, height: c.h });
    await ready(page);
    await page.getByTestId("media-input").setInputFiles(c.three ? [CLIP, SONG()] : [CLIP]);
    if (c.three) await expect(page.locator("#tl-summary")).toContainText("3 tracks", { timeout: 30_000 });
    const hint = page.getByTestId("trim-hint");
    await expect(hint).toBeAttached({ timeout: 30_000 });
    // It shows once it has a place off the lanes; with none (360x640 and a video: its two lanes fill the timeline) it waits, unseen and not marked seen.
    const visible = await hint.isVisible() || await hint.waitFor({ state: "visible", timeout: 8_000 }).then(() => true, () => false);
    if (c.h >= 844) expect(visible, "at 390x844 there is room at the timeline's foot").toBe(true);
    if (!visible) {
      expect(await page.evaluate(() => localStorage.getItem("overcut.hint.trim")), "not marked seen while it waits").toBeNull();
      return;
    }
    const s = await scene(page);
    const h = s.notices.find((n) => n.id === "trim-hint")!.box;
    expect(meets(h, s.lanes), "not on a lane").toBe(false);
    for (const k of s.controls) expect(meets(h, k.box), `not on "${k.label}"`).toBe(false);
    // M5 lane N (M5A-11, stale since BL-2 put it on the picture): on a phone it is one plain line in the timeline's foot, never on the picture, with no
    // close button; it goes by itself after about 3 s and is marked seen.
    if (s.picture) expect(meets(h, s.picture), "not on the picture").toBe(false);
    await expect(hint).toHaveText("Tap a clip, then drag its white ends to make it shorter");
    await expect(page.getByTestId("trim-hint-close")).toBeHidden();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("overcut.hint.trim"))).toBe("1");
    await expect(hint).toHaveCount(0, { timeout: 6_000 });
  });
}

// ---- M2.1-UX-40 ----
test("UX-40: with Advanced open and the dialog scrolled, the export header's close button is on top", async ({ page }) => {
  test.skip(isPhone(), "the desktop dialog (1280x800), where the audit saw it");
  await page.addInitScript(() => { try { localStorage.setItem("overcut.hint.trim", "1"); } catch { /* fresh */ } });
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.getByTestId("export-open").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  await page.getByTestId("export-adv").locator("summary").click();
  await expect(page.getByTestId("export-fps")).toBeVisible();
  await dialog.evaluate((d) => { d.scrollTop = d.scrollHeight; });
  await expect.poll(() => dialog.evaluate((d) => d.scrollTop)).toBeGreaterThan(40);
  const close = dialog.locator(".export-head .icon-btn");
  const b = (await close.boundingBox())!;
  const top = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x!, y!); return !!e?.closest(".export-head .icon-btn"); }, [b.x + b.width / 2, b.y + b.height / 2]);
  expect(top, "elementFromPoint at the close button is the close button").toBe(true);
  const title = await dialog.locator(".export-head h2").boundingBox();
  const atTitle = await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest(".export-head"), [title!.x + 8, title!.y + title!.height / 2]);
  expect(atTitle, "the title is not under a card").toBe(true);
});
