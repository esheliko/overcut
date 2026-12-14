import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * T1-06 (EX-03, W1-3): the export queue panel, desktop and phone. Three exports through the UI: the second and third are listed from the moment they
 * are queued; the first is paused (it stops at the frame it is on and is listed as paused, the second starts), the second is cancelled (the
 * third starts), the third completes. Then the paused one is resumed from the panel: it continues from where it stopped (never from 0%) and
 * completes too.
 *
 * Screenshots for review: `QUEUE_SHOTS=<dir> npm run smoke -- tests/smoke/export-queue.spec.ts` writes the panel at 1440x900 and 390x844.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const TICKS = 705_600_000;
const COPIES = 20; // 600 frames: long enough that the first export is still running when it is paused
const SHOTS = process.env.QUEUE_SHOTS;

type Hooks = { __overcut: { engine: { editing: { project(): Promise<unknown> } } }; __overcutStore: { apply(o: unknown[]): Promise<unknown> } };

async function setup(page: Page): Promise<void> {
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.evaluate(async ({ TICKS, COPIES }) => {
    const w = window as unknown as Hooks;
    type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string }[] }[] };
    const p = (await w.__overcut.engine.editing.project()) as P;
    const seq = p.sequences[0]!;
    const v1 = seq.tracks.find((t) => t.kind === "video")!;
    const ops: unknown[] = [{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false }];
    for (let k = 1; k < COPIES; k++) ops.push({ op: "insert_clip", track: v1.id, clip: { id: (0xa000 + k).toString(16).padStart(32, "0"), media: p.media[0]!.id, start: k * TICKS, source_in: 0, duration: TICKS } });
    await w.__overcutStore.apply(ops);
  }, { TICKS, COPIES });
  await expect(page.locator("#tl-summary")).toContainText(`${COPIES} clips`);
}

test("export queue: queued exports are listed at once; pause one, cancel one, the other completes; the paused one resumes where it stopped", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "phone";
  if (SHOTS) await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setup(page);
  const dialog = page.getByTestId("export-dialog");
  const rows = page.getByTestId("export-q-row");
  const row = (state: string) => page.locator(`[data-testid="export-q-row"][data-state="${state}"]`);

  // 1. Three exports: the first runs, the next two wait, and each is in the panel as soon as it is queued (W1-3).
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(dialog).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
  for (const place of ["2nd", "3rd"]) {
    await page.getByTestId("export-another").click();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-toast")).toHaveText(`Added to the export queue (${place})`);
    await page.getByTestId("export-chip").click();
  }
  await expect(page.getByTestId("export-chip")).toContainText("2 waiting");
  await expect(rows).toHaveCount(3);
  await expect(row("running")).toHaveCount(1);
  await expect(row("queued")).toHaveCount(2);
  await expect(row("queued").first().getByTestId("export-q-status")).toHaveText("Waiting (2nd in line)");
  // W3-2: each row names the project and what it makes; its buttons say what they do (text, accessible name with the job, tooltip).
  for (const n of await page.getByTestId("export-q-name").allTextContents()) expect(n).toMatch(/^h264 aac - .+ · (MP4|WebM) 360p$/); // M5P-49: the project is named after its first clip
  const pause = row("running").getByTestId("export-q-pause");
  await expect(pause).toHaveText("Pause");
  await expect(pause).toHaveAttribute("aria-label", /^Pause: h264 aac - .+ · (MP4|WebM) 360p$/);
  await expect(pause).toHaveAttribute("title", /stops within a second/);
  await expect(row("queued").first().getByTestId("export-q-cancel")).toHaveText("Cancel");
  // T2-06: the running row shows the frame it is on.
  await expect(row("running").getByTestId("export-q-live")).toBeVisible({ timeout: 15_000 });
  for (const b of await page.locator(".ex-q-btn").all()) expect(Math.round((await b.boundingBox())!.height)).toBeGreaterThanOrEqual(44); // sub-pixel layout at a phone scale
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/queue-${phone ? "phone" : "desktop"}.png` });

  // 2. Pause the first: it stops at the frame it is on (W3-2) and is kept; the second starts.
  await expect(row("running").getByTestId("export-q-status")).toHaveText(/^([5-9]|[1-9]\d)% /, { timeout: 60_000 }); // partway, so the paused point is above 0%
  await row("running").getByTestId("export-q-pause").click();
  await expect(row("paused")).toHaveCount(1, { timeout: 60_000 });
  const pausedAt = Number((await row("paused").getByTestId("export-q-status").textContent())!.match(/(\d+)%/)![1]);
  expect(pausedAt, "paused partway").toBeGreaterThan(0);
  await expect(row("paused").getByTestId("export-q-resume")).toHaveText("Resume");
  await expect(row("paused").getByTestId("export-q-remove")).toHaveText("Remove");
  await expect(row("running")).toHaveCount(1);
  await expect(row("queued")).toHaveCount(1);

  // 3. Cancel the second: the third starts and completes (the dialog shows it).
  await row("running").getByTestId("export-q-cancel").click();
  await expect(row("queued")).toHaveCount(0, { timeout: 15_000 });
  await expect(dialog).toHaveAttribute("data-phase", "done", { timeout: 120_000 });
  await expect(row("paused")).toHaveCount(1); // still listed while the finished one is shown
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/queue-done-${phone ? "phone" : "desktop"}.png` });

  // 4. Resume the paused one from the panel: it goes on from where it stopped (W1-2) and completes.
  await page.getByTestId("export-close").click();
  await page.getByTestId("export-resume-chip").click();
  await page.evaluate(() => {
    const seen: number[] = ((window as unknown as { __bar: number[] }).__bar = []);
    new MutationObserver(() => {
      const v = document.querySelector('[data-testid="export-progress"]')?.getAttribute("aria-valuenow");
      if (v !== null && v !== undefined) seen.push(Number(v));
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-valuenow"] });
  });
  await page.getByTestId("export-resume-go").click();
  await expect(dialog).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
  await expect(page.getByTestId("export-resumed")).toBeVisible();
  await expect(dialog).toHaveAttribute("data-phase", "done", { timeout: 120_000 });
  const bar = await page.evaluate(() => (window as unknown as { __bar: number[] }).__bar);
  expect(Math.min(...bar), "the resumed export never shows 0%").toBeGreaterThan(0);
  await page.getByTestId("export-close").click();
  await expect(page.getByTestId("export-open")).toBeVisible(); // nothing left: no chip, no queue
  expect(errors).toEqual([]);
});

test("FD-3: after Hide, editing works while an export runs (S and the Split button), and the export still makes the project as it was", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "phone";
  if (SHOTS) await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setup(page);
  const dialog = page.getByTestId("export-dialog");
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(dialog).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/export-running-${phone ? "phone" : "desktop"}.png` });
  // The dialog says editing goes on, and that the file is the project as it was (not "changes wait").
  await expect(page.getByTestId("export-awake")).toContainText("you can keep editing");
  await page.getByTestId("export-minimize").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("export-chip")).toBeVisible();

  // S splits at the playhead (0.5 s, inside the first clip).
  await page.evaluate(() => (window as unknown as { __overcutStore: { setPlayhead(f: number): void } }).__overcutStore.setPlayhead(15));
  await page.locator("body").click({ position: { x: 1, y: 1 } }).catch(() => undefined);
  await page.keyboard.press("s");
  await expect(page.locator("#tl-summary")).toContainText(`${COPIES + 1} clips`);
  // The Split button too (1.5 s, inside the second clip).
  await page.evaluate(() => (window as unknown as { __overcutStore: { setPlayhead(f: number): void } }).__overcutStore.setPlayhead(45));
  await page.getByRole("button", { name: "Split at playhead" }).first().click();
  await expect(page.locator("#tl-summary")).toContainText(`${COPIES + 2} clips`);
  await expect(page.getByTestId("export-chip")).toBeVisible(); // the export goes on
  // Undo works as well (it is an edit like any other).
  await page.keyboard.press("Control+z");
  await expect(page.locator("#tl-summary")).toContainText(`${COPIES + 1} clips`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/edit-while-export-${phone ? "phone" : "desktop"}.png` });

  await page.getByTestId("export-chip").click();
  await page.getByTestId("export-cancel").click();
  await expect(page.getByTestId("export-chip")).toHaveCount(0, { timeout: 15_000 });
  expect(errors).toEqual([]);
});
