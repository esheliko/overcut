import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M2-052 "Collect media" on Chromium. The folder picker is stubbed with a real directory handle from the origin-private file system, so the copies,
 * the stored handles and the reload are all the real File System Access path. `__slowCollect` slows every write so a cancel lands mid-way.
 */
const file = (n: string) => resolve("crates/media/tests/fixtures", n);
const FILES = ["h264_aac.mp4", "vp9_opus.webm", "still_red.png"];
const SHOTS = process.env.SHOT_DIR;
// Real phones cannot write into a folder (no File System Access), so the menu offers Collect only with a fine pointer. The phone project still
// checks the 390 px layout, as a narrow desktop window.
test.use({ hasTouch: false, isMobile: false });

async function stubPicker(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { showDirectoryPicker(): Promise<FileSystemDirectoryHandle>; __slowCollect?: boolean };
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("Collected", { create: true });
    const proto = (globalThis as unknown as { FileSystemWritableFileStream?: { prototype: { write(d: unknown): Promise<void> } } }).FileSystemWritableFileStream?.prototype;
    if (proto) {
      const write = proto.write;
      proto.write = async function (this: unknown, d: unknown) {
        if (w.__slowCollect) await new Promise((r) => setTimeout(r, 1500));
        return write.call(this, d);
      };
    }
  });
}

async function ready(page: Page) {
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}

async function importThree(page: Page) {
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  // `?e2e` sets up its fixture project first; importing before it lands can lose the import, so wait for its card.
  await expect(page.getByTestId("bin-item").filter({ hasText: "e2e" }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("media-input").setInputFiles(FILES.map(file));
  await expect(page.locator("#tl-summary")).toContainText(/[3-9] clips/, { timeout: 20_000 });
  await showBin(page); // on a phone width the Media sheet closes itself after an import onto the timeline
  await cardsReady(page);
}

async function showBin(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 720) return;
  const panel = page.getByTestId("panel-tool");
  await expect(panel).toHaveAttribute("data-open", /true|false/);
  if ((await panel.getAttribute("data-open")) === "false") await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}

/** The three imported cards (`?e2e` also puts its own fixture media in the bin, on no clip). */
async function cardsReady(page: Page) {
  for (const name of FILES) await expect(page.getByTestId("bin-item").filter({ hasText: name.split("_")[0]! }).first()).toHaveAttribute("data-status", "ready", { timeout: 20_000 });
}

async function openCollect(page: Page) {
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByTestId("menu-collect").click();
  await expect(page.getByTestId("collect-dialog")).toBeVisible();
  await expect(page.getByTestId("collect-size")).toContainText("3 files");
}

const uris = (page: Page) => page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { project: { media: { name: string; uri: string }[] } | null } } }).__overcutStore.getState().project!.media.filter((m) => m.name !== "e2e.mp4").map((m) => m.uri));
const collected = (page: Page) => page.evaluate(async () => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("Collected", { create: true });
  const out: string[] = [];
  // @ts-expect-error async iteration of a directory handle
  for await (const h of d.values()) out.push(`${h.name}:${(await h.getFile()).size}`);
  return out.sort();
});

test("collect 3 files into a folder; after a reload every clip plays from the copies", async ({ page }, info) => {
  await stubPicker(page);
  await page.goto("/?e2e");
  await ready(page);
  await importThree(page);
  await openCollect(page);
  await expect(page.getByTestId("collect-link").locator("input")).toBeChecked(); // link in place is the default
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/collect-dialog-${info.project.name}.png` });
  await page.getByTestId("collect-copy").click();
  await expect(page.getByTestId("collect-space")).toBeVisible();
  for (const id of ["collect-link", "collect-copy", "collect-go", "collect-cancel"]) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByTestId("collect-go").click();
  await expect(page.getByTestId("collect-done")).toContainText("Copied 3 files into Collected");
  const files = await collected(page);
  expect(files.map((f) => f.split(":")[0])).toEqual([...FILES].sort());
  const after = await uris(page);
  expect(after.every((u) => u.startsWith("fs:collect:"))).toBe(true);
  await page.getByTestId("collect-close").click();

  // Only the collected copies can serve the files now: the on-device copies made at import are removed first.
  await page.evaluate(async () => { await (await navigator.storage.getDirectory()).removeEntry("overcut-media", { recursive: true }).catch(() => undefined); });
  await page.reload();
  await ready(page);
  await showBin(page);
  await cardsReady(page);
  for (const name of FILES) await expect(page.getByRole("button", { name: `Choose ${name} again` })).toHaveCount(0); // no relink for the collected files
  await expect(page.getByTestId("bin-needs-permission")).toHaveCount(0);
  await expect(page.getByText("Choose this file again")).toHaveCount(0); // the preview reads the clip under the playhead from its copy
  expect(await uris(page)).toEqual(after);
});

test("cancelling mid-way leaves the project unchanged and removes the partial copies", async ({ page }, info) => {
  await stubPicker(page);
  await page.goto("/?e2e");
  await ready(page);
  await importThree(page);
  const before = await uris(page);
  await openCollect(page);
  await page.getByTestId("collect-copy").click();
  await page.evaluate(() => { (window as unknown as { __slowCollect: boolean }).__slowCollect = true; });
  await page.getByTestId("collect-go").click();
  await expect(page.getByTestId("collect-progress")).toBeVisible();
  await expect(page.getByTestId("collect-progress-text")).toContainText("into Collected");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/collect-progress-${info.project.name}.png` });
  expect((await page.getByTestId("collect-stop").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId("collect-stop").click();
  await expect(page.getByTestId("collect-cancelled")).toBeVisible({ timeout: 15_000 });
  expect(await uris(page)).toEqual(before);
  expect(await collected(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("B-01: the background picture (T3-02) is collected too, even when no clip uses it", async ({ page }) => {
  await stubPicker(page);
  await page.goto("/?e2e");
  await ready(page);
  await importThree(page);
  // backdrop.png joins the project's media, then becomes the image background and leaves the timeline: only the background uses it.
  await showBin(page);
  await page.getByTestId("media-input").setInputFiles(resolve("tests/fixtures/backdrop.png"));
  await expect(page.getByTestId("bin-item").filter({ hasText: "backdrop" }).first()).toHaveAttribute("data-status", "ready", { timeout: 20_000 });
  await page.evaluate(async () => {
    type P = { media: { id: string; name: string }[]; sequences: { id: string; tracks: { clips: { id: string; media: string }[] }[] }[] };
    const store = (window as unknown as { __overcutStore: { getState(): { project: P | null }; apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const p = store.getState().project!;
    const bg = p.media.find((m) => m.name === "backdrop.png")!.id;
    const seq = p.sequences[0]!;
    const ops: unknown[] = seq.tracks.flatMap((t) => t.clips).filter((c) => c.media === bg).map((c) => ({ op: "delete", clip: c.id }));
    ops.push({ op: "set_background", sequence: seq.id, background: { mode: "image", image: bg, image_fit: "fill" } });
    await store.apply(ops);
  });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByTestId("menu-collect").click();
  await expect(page.getByTestId("collect-size")).toContainText("4 files");
  await page.getByTestId("collect-copy").click();
  await page.getByTestId("collect-go").click();
  await expect(page.getByTestId("collect-done")).toContainText("Copied 4 files into Collected");
  expect((await collected(page)).map((f) => f.split(":")[0])).toEqual([...FILES, "backdrop.png"].sort());
  const bgUri = await page.evaluate(() => {
    const p = (window as unknown as { __overcutStore: { getState(): { project: { media: { name: string; uri: string }[] } | null } } }).__overcutStore.getState().project!;
    return p.media.find((m) => m.name === "backdrop.png")!.uri;
  });
  expect(bgUri.startsWith("fs:collect:")).toBe(true); // the project now points at the copy
});
