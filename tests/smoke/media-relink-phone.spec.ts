import { expect, test, type Page } from "@playwright/test";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Android audit (2026-12-31, from the owner's usage log): a reopened project whose video copy was gone. The picture said "Media missing" with
 * "Choose file", the selected clip's move frame covered that button (taps moved the unseen clip), the first pick was a different video (read as
 * "import"), a cancel said "That file does not match", "Choose files" refused a renamed copy, and a file picked again was missing after the next
 * reload. Android Chrome has no handle picker, so this runs with `showOpenFilePicker` removed (the plain file input, as on a phone).
 */
const file = (n: string) => resolve("crates/media/tests/fixtures", n);
type W = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } };

async function ready(page: Page) { await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 }); }
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
async function showBin(page: Page) {
  if (!phone(page)) return;
  await page.evaluate(() => (window as unknown as W).__overcutStore?.setSelection(new Set())); // a selected clip swaps the Tools row for the clip's tools
  if ((await page.getByTestId("panel-tool").getAttribute("data-open")) !== "true") await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}
const clips = (page: Page) => page.evaluate(() => (window as unknown as W).__overcutStore.getState().project.sequences[0]!.tracks.reduce((n, t) => n + t.clips.length, 0));

test("a missing video says it is the project's own, its button is not covered, and a file picked again stays after a reload", async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; });
  await page.goto("/?e2e=bare");
  await ready(page);
  await showBin(page);
  await page.getByTestId("media-input").setInputFiles(file("h264_aac.mp4"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await showBin(page);
  await expect(page.getByTestId("bin-storage")).toContainText("kept on this device", { timeout: 20_000 });
  // The copy is gone (a phone tab killed mid-copy, or storage cleared).
  await page.evaluate(async () => { await (await navigator.storage.getDirectory()).removeEntry("overcut-media", { recursive: true }); });
  await page.reload();
  await ready(page);

  const frame = page.getByTestId("media-missing");
  await expect(frame).toBeVisible({ timeout: 20_000 });
  await expect(frame).toContainText("Pick this project's video again");
  await expect(frame).toContainText("h264_aac.mp4");
  await expect(frame).toContainText("copy on this device is gone");
  const pick = page.getByTestId("media-missing-choose");
  await expect(pick).toHaveText("Pick the same video");
  expect((await pick.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The clip is selected (as after an edit): no move frame over the missing picture, and the button takes the tap.
  await page.evaluate(() => { const st = (window as unknown as W).__overcutStore; st.setSelection(new Set([st.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });
  await expect(page.getByTestId("transform-body")).toHaveCount(0);
  const tapPick = async () => { const chooser = page.waitForEvent("filechooser", { timeout: 10_000 }); if (phone(page)) await pick.tap(); else await pick.click(); return chooser; };

  // Cancelling says nothing went wrong.
  await (await tapPick()).setFiles([]);
  await page.waitForTimeout(500);
  await expect(page.getByText("does not match")).toHaveCount(0);

  // A different video: the dialog names both and offers to add it as a new clip.
  await (await tapPick()).setFiles(file("vp9_opus.webm"));
  const wrong = page.getByTestId("wrong-pick");
  await expect(wrong).toBeVisible({ timeout: 10_000 });
  await expect(wrong).toContainText("That's a different video");
  await expect(wrong).toContainText("You picked vp9_opus.webm. This project is looking for h264_aac.mp4.");
  await page.getByTestId("wrong-pick-add").click();
  await expect.poll(() => clips(page), { timeout: 20_000 }).toBe(4); // the missing clip and its sound, plus the new video and its sound
  await expect(page.getByTestId("offline-note")).toBeVisible(); // still missing (the playhead went to the end of the new clip, past the frame)

  // The same video under another name (a phone's picker can rename it) through the note's "Choose files" comes back, matched by its fingerprint.
  const dir = mkdtempSync(join(tmpdir(), "relink-"));
  copyFileSync(file("h264_aac.mp4"), join(dir, "PXL_20261231_070000.mp4"));
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("locate-files").click();
  await (await chooser).setFiles(join(dir, "PXL_20261231_070000.mp4"));
  await expect(frame).toHaveCount(0, { timeout: 20_000 });

  // And it is kept again: after a reload nothing is missing.
  await showBin(page);
  await expect(page.getByTestId("bin-storage")).toContainText("kept on this device", { timeout: 20_000 });
  await expect.poll(() => page.evaluate(async () => { try { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media"); let n = 0; for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) if (h.name.endsWith(".json")) n++; return n; } catch { return 0; } }), { timeout: 20_000 }).toBe(2);
  await page.reload();
  await ready(page);
  await showBin(page);
  await expect(page.locator('[data-testid="bin-item"][data-status="ready"]')).toHaveCount(2, { timeout: 20_000 });
  await expect(frame).toHaveCount(0);
  await expect(page.getByTestId("offline-note")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Overlay > From your device in an empty project adds the file once", async ({ page }) => {
  test.skip(phone(page), "the same picker on the phone; the desktop button opens it directly");
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await ready(page);
  await page.getByTestId("tl-overlay-btn").click();
  await expect(page.getByTestId("overlay-device")).toBeVisible();
  await page.getByTestId("overlay-input").setInputFiles(file("h264_aac.mp4"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 20_000 });
  await page.waitForTimeout(1500);
  const shape = await page.evaluate(() => (window as unknown as W).__overcutStore.getState().project.sequences[0]!.tracks.filter((t) => t.kind === "video").map((t) => t.clips.length));
  expect(shape.reduce((a, b) => a + b, 0)).toBe(1);
});
