import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * M2.1 R-01 / R-02: media the person added never comes back as "missing" after a reload. `setInputFiles` is the no-handle path (Safari, Firefox,
 * phones): the import keeps a copy on the device (ADR 0021). R-02: a small MP3 next to a video comes back after a plain reload. R-01: a reload in the
 * middle of a big copy does not lose the clip: the copy goes on from where it stopped and finishes.
 */
const fixture = (n: string) => resolve("crates/media/tests/fixtures", n);

async function open(page: Page) {
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}

async function showBin(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 720) return;
  const panel = page.getByTestId("panel-tool");
  await expect(panel).toHaveAttribute("data-open", /true|false/);
  if ((await panel.getAttribute("data-open")) === "false") await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}

/** Complete copies on the device (data file + sidecar of the same size), by name. */
const keptNames = (page: Page) => page.evaluate(async () => {
  const out: string[] = [];
  try {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
    // @ts-expect-error async iteration of a directory handle
    for await (const h of d.values()) {
      if (!h.name.endsWith(".json")) continue;
      const meta = JSON.parse(await (await h.getFile()).text()) as { name: string; size: number };
      const data = await (await d.getFileHandle(h.name.slice(0, -5))).getFile();
      if (data.size === meta.size) out.push(meta.name);
    }
  } catch { /* none */ }
  return out.sort();
});

test("an MP3 and a video imported together are both there and playable after a reload", async ({ page }) => {
  await page.goto("/");
  await open(page);
  await page.getByTestId("media-input").setInputFiles([fixture("h264_aac.mp4"), fixture("tone.mp3")]);
  await expect(page.getByTestId("bin-item")).toHaveCount(2);
  await expect(page.locator('[data-testid="bin-item"][data-status="ready"]')).toHaveCount(2, { timeout: 20_000 });
  await expect.poll(() => keptNames(page), { timeout: 20_000 }).toEqual(["h264_aac.mp4", "tone.mp3"]);

  await page.reload();
  await open(page);
  await showBin(page);
  await expect(page.getByTestId("bin-item")).toHaveCount(2);
  await expect(page.locator('[data-testid="bin-item"][data-status="ready"]')).toHaveCount(2, { timeout: 20_000 });
  await expect(page.getByTestId("offline-note")).toHaveCount(0);
  // Playable: nothing on the picture says "missing", and both kept copies are readable.
  await expect(page.getByTestId("media-missing")).toHaveCount(0);
  const read = await page.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
    let n = 0;
    // @ts-expect-error async iteration of a directory handle
    for await (const h of d.values()) if (!h.name.endsWith(".json") && (await h.getFile()).size > 1000) n++;
    return n;
  });
  expect(read).toBe(2);
});

test("a reload in the middle of a big copy keeps the clip: the copy goes on and finishes", async ({ page }, info) => {
  // A file big enough that the copy is still running when the page reloads; generated here, never committed. Its head is a real MP4 so it imports.
  const dir = join(tmpdir(), `overcut-reload-${info.workerIndex}-${info.repeatEachIndex}`);
  mkdirSync(dir, { recursive: true });
  const big = join(dir, "big_clip.mp4");
  const head = readFileSync(fixture("h264_aac.mp4"));
  const pad = Buffer.alloc(160 * 1024 * 1024, 7);
  writeFileSync(big, Buffer.concat([head, pad]));

  await page.goto("/");
  await open(page);
  // Slow the copy down so the reload lands mid-copy on any machine: the test hook makes the worker wait between chunks.
  await page.evaluate(() => localStorage.setItem("overcut:keep-slow", "40"));
  await page.getByTestId("media-input").setInputFiles(big);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 20_000 });
  await showBin(page);
  const note = page.getByTestId("keep-unfinished");
  await expect(note).toBeVisible({ timeout: 20_000 });
  await expect(note).toContainText("big_clip.mp4");
  // Leaving now would stop the copy: the page asks first.
  const asks = await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; });
  expect(asks).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    try {
      const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
      // @ts-expect-error async iteration of a directory handle
      for await (const h of d.values()) if (h.name.endsWith(".part")) return JSON.parse(await (await h.getFile()).text()).committed as number;
    } catch { /* not yet */ }
    return 0;
  }), { timeout: 20_000 }).toBeGreaterThan(8 * 1024 * 1024);

  page.on("dialog", (d) => void d.accept());
  await page.evaluate(() => localStorage.setItem("overcut:keep-slow", "0"));
  await page.reload();
  await open(page);
  await showBin(page);
  const card = page.getByTestId("bin-item").first();
  await expect(card).toHaveAttribute("data-status", "ready", { timeout: 20_000 }); // not "missing"
  await expect(page.getByTestId("offline-note")).toHaveCount(0);
  await expect(page.getByTestId("media-missing")).toHaveCount(0);
  await expect.poll(() => keptNames(page), { timeout: 60_000 }).toEqual(["big_clip.mp4"]);
  // It went on from where it stopped (not from the first byte), and the finished copy is the file, byte for byte where it matters: head, middle, end.
  const starts = await page.evaluate(() => [...((window as unknown as { __overcutKeepStarts: Map<string, number> }).__overcutKeepStarts.values())]);
  expect(starts.length).toBe(1);
  expect(starts[0]).toBeGreaterThan(8 * 1024 * 1024);
  const copy = await page.evaluate(async (n) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
    let f: File | null = null;
    // @ts-expect-error async iteration of a directory handle
    for await (const h of d.values()) if (!h.name.includes(".")) f = await h.getFile();
    if (!f) return null;
    const at = async (o: number, len: number) => Array.from(new Uint8Array(await f!.slice(o, o + len).arrayBuffer()));
    return { size: f.size, head: await at(0, n), mid: await at(Math.floor(f.size / 2), 4096), tail: await at(f.size - 4096, 4096) };
  }, head.length);
  expect(copy?.size).toBe(head.length + pad.length);
  expect(Buffer.from(copy!.head).equals(head)).toBe(true);
  expect(copy!.mid.every((b) => b === 7) && copy!.tail.every((b) => b === 7)).toBe(true);
  await expect(page.getByTestId("keep-unfinished")).toHaveCount(0);
  // Once finished, nothing is left half-written and the page no longer asks before leaving.
  const left = await page.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
    const names: string[] = [];
    // @ts-expect-error async iteration of a directory handle
    for await (const h of d.values()) names.push(h.name);
    const e = new Event("beforeunload", { cancelable: true });
    dispatchEvent(e);
    return { parts: names.filter((n) => n.endsWith(".part")).length, asks: e.defaultPrevented };
  });
  expect(left).toEqual({ parts: 0, asks: false });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
