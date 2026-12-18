import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { writeBandLoop } from "./music-fixture";

/**
 * Full UX pass (2026-12-11, docs/m4/ux-pass.md): one player row like CapCut, Loop in the phone's More menu, a notice never on a control, Audio leads
 * with Add music and Voice-over, the phone sheet's close button clear of the first row. Desktop (1280x800) and phone (390x844).
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, 30 fps, picture + sound

async function boot(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
}
const song = (): string => { const p = join(mkdtempSync(join(tmpdir(), "uxpass-")), "song.wav"); writeBandLoop(p, 120, 12); return p; };
type Box = { x: number; y: number; width: number; height: number };
const meets = (a: Box, b: Box): boolean => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

test("one player row: time, step / Play / step and full screen share a row; on a phone time | Play | Undo, Redo, full screen, Loop in More", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await boot(page);
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const bar = page.getByRole("toolbar", { name: "Playback" });
  const play = (await bar.getByRole("button", { name: "Play" }).boundingBox())!;
  const mid = play.y + play.height / 2;
  // Editing polish EP-12: a phone row is time | Play | Undo, Redo, full screen (CapCut); the step buttons and the shape chip left it (tap the time to go
  // to a frame; Canvas is on the tool strip), and the timeline toolbar's Undo / Redo step aside.
  const row = phone ? ["timecode", "pb-undo-btn", "pb-redo-btn", "fullscreen-toggle"] : ["timecode", "step-back", "step-forward", "fullscreen-toggle", "canvas-open"];
  if (phone) for (const id of ["step-back", "step-forward", "canvas-open"]) await expect(page.getByTestId(id)).toBeHidden();
  if (phone) await expect(page.locator(".tl-bar button.tl-undo").first()).toBeHidden(); // the toolbar's pair steps aside for the row's
  for (const el of row.map((id) => page.getByTestId(id))) {
    const b = (await el.boundingBox())!;
    expect(Math.abs(b.y + b.height / 2 - mid), "on Play's row").toBeLessThanOrEqual(6);
  }
  const pb = (await page.locator(".stage .player-bar").boundingBox())!;
  expect(pb.height, "one row, not two").toBeLessThanOrEqual(phone ? 56 : 60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (!phone) return;
  await expect(page.getByTestId("loop-toggle")).toBeHidden();
  await expect(bar.getByRole("button", { name: "Jump to end" })).toBeHidden();
  await page.getByTestId("tl-more").click();
  const loop = page.getByTestId("tl-loop-row");
  await expect(loop).toHaveAttribute("aria-checked", "false");
  await loop.click(); // a switch row: the menu stays open
  await expect(loop).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
});

test("the 'sound runs past the video' notice never lies on a toolbar control (it is dropped when there is no room)", async ({ page }) => {
  test.setTimeout(90_000);
  await boot(page);
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(song());
  await expect(page.locator("#tl-summary")).toContainText(/3 clips|2 clips/, { timeout: 20_000 });
  const end = Date.now() + 6_000;
  let seen = false;
  while (Date.now() < end) {
    // The one notice host: a shown fit offer is placed (not waiting) and has its text; its box must meet no toolbar control.
    const hit = await page.evaluate(() => {
      const t = document.querySelector<HTMLElement>('.toast[data-testid="tl-fit-done"]');
      if (!t || !t.textContent || t.dataset.wait !== undefined || getComputedStyle(t).visibility === "hidden") return null;
      const a = t.getBoundingClientRect();
      const over = [...document.querySelectorAll<HTMLElement>(".tl-bar button, .tl-bar .tl-sel")].filter((c) => {
        const b = c.getBoundingClientRect();
        return b.width > 0 && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      }).map((c) => c.getAttribute("aria-label") ?? c.textContent ?? "?");
      return over;
    });
    if (hit) { seen = true; expect(hit, "the notice is not on a toolbar control").toEqual([]); }
    await page.waitForTimeout(250);
  }
  test.info().annotations.push({ type: "notice", description: seen ? "shown in a free slot" : "dropped: no free slot" });
});

test("Audio leads with Add music and Voice-over; Voice-over is no longer its own rail or strip entry", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await boot(page);
  if (phone) await expect(page.getByTestId("strip-record")).toHaveCount(0);
  else await expect(page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Voice-over", exact: true })).toHaveCount(0);
  const audio = phone ? page.getByTestId("strip-audio") : page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio", exact: true });
  await audio.click();
  const music = page.getByTestId("audio-add-music"), voice = page.getByTestId("audio-voiceover");
  await expect(music).toBeVisible();
  await expect(voice).toBeVisible();
  for (const b of [music, voice]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  if (phone) { // the sheet's close button is clear of both tiles
    const close = (await page.locator(".sheet-close:visible").boundingBox())!;
    for (const b of [music, voice]) expect(meets(close, (await b.boundingBox())!)).toBe(false);
  }
  await page.getByTestId("audio-input").setInputFiles(song());
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 20_000 }); // music goes onto the timeline
  if (phone) { // M5 lane N (M5A-14): on a phone Add music closes the sheet so the new music track shows; Audio opens it again
    await expect(music).toBeHidden();
    await audio.click();
  }
  await voice.click();
  await expect(page.getByTestId("voiceover")).toBeVisible();
  await expect(audio).toHaveAttribute("aria-pressed", "true"); // Audio stays the open tool
});

test("phone sheets: the close button never lies on the first row of Media, Text or Captions", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone sheet");
  await boot(page);
  for (const [strip, first] of [["strip-media", ".library .search"], ["strip-text", "[data-testid=text-add]"], ["strip-captions", "[data-testid=captions-run]"]] as const) {
    await page.getByTestId(strip).click();
    await expect(page.locator(`${first}:visible`).first()).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running")); // the sheet has slid in
    const close = (await page.locator(".sheet-close:visible").boundingBox())!;
    const row = (await page.locator(`${first}:visible`).first().boundingBox())!;
    expect(meets(close, row), `${strip}: close is clear of the first row`).toBe(false);
    await page.locator(".sheet-close:visible").click();
  }
});
