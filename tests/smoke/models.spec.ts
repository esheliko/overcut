import { expect, test, type Page, type Route } from "@playwright/test";
import { createHash } from "node:crypto";

/**
 * M3 T1-02: App menu > AI models lists the registry with size and licence, downloads a model only on the click (keyboard here), shows Ready,
 * lists every request in the network log as "Your download", and Delete frees it. The registry is replaced by a tiny fixture model through
 * the `__overcutModelRegistry` test hook; its files are served by this test on the app's own origin (with Range support, like a real host).
 */
const bytes = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * seed + 7) & 0xff));
const FILES = { "onnx/encoder.bin": bytes(300_000, 31), "config.json": Buffer.from('{"fixture":true}') };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function serve(route: Route) {
  const name = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/__smoke\/models\//, "")) as keyof typeof FILES;
  const body = FILES[name];
  if (!body) return route.fulfill({ status: 404 });
  const m = /bytes=(\d+)-/.exec(route.request().headers()["range"] ?? "");
  const start = m ? Number(m[1]) : 0;
  return route.fulfill(m
    ? { status: 206, body: body.subarray(start), headers: { "content-range": `bytes ${start}-${body.length - 1}/${body.length}`, "content-type": "application/octet-stream" } }
    : { status: 200, body, headers: { "content-type": "application/octet-stream" } });
}

/** Desktop: App menu > AI models. The phone menu has no room for it: Privacy > AI models. */
async function openModels(page: Page) {
  await page.getByRole("button", { name: "Menu" }).click();
  if (!(await page.getByTestId("menu-models").isVisible())) await page.getByTestId("menu-privacy").click();
  const item = (await page.getByTestId("menu-models").isVisible()) ? page.getByTestId("menu-models") : page.getByTestId("privacy-models");
  await item.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("models-dialog")).toBeVisible();
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("AI models: download a model on the click, see Ready, find the requests in the network log, then delete it", async ({ page, context, baseURL }, info) => {
  test.setTimeout(90_000);
  if (info.project.name === "phone") await page.setViewportSize({ width: 360, height: 640 });
  const base = new URL(baseURL!).origin;
  const registry = [{
    id: "smoke-tiny", task: "stt", tier: "tiny", version: "1", format: "onnx", name: "Smoke tiny", licence: "MIT", languages: "multilingual",
    runtime_bytes: 0, peak_ram_bytes: 0, word_timestamps: true, default_on: ["web"],
    files: Object.entries(FILES).map(([name, b]) => ({ name, url: `${base}/__smoke/models/${name}`, sha256: sha(b), bytes: b.length })),
  }];
  const asked: string[] = [];
  await context.route("**/__smoke/models/**", (r) => { asked.push(r.request().url()); return serve(r); });
  await page.addInitScript((r) => { (window as unknown as { __overcutModelRegistry: unknown }).__overcutModelRegistry = r; }, registry);

  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await openModels(page);
  const row = page.getByTestId("model-smoke-tiny");
  // Size, licence and languages are on screen before anything is downloaded; nothing was fetched by opening the section.
  await expect(row.getByTestId("model-state")).toHaveText("Not installed");
  await expect(row).toContainText("300 KB");
  await expect(row).toContainText("MIT");
  await expect(row).toContainText("Smoke tiny");
  await expect(row).toContainText("99 languages");
  expect(asked).toEqual([]);
  expect(await noSideScroll(page)).toBe(true);

  // Keyboard only: Tab from the dialog's title reaches Close, then Download.
  const download = row.getByTestId("model-download");
  for (let i = 0; i < 6 && !(await download.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(download).toBeFocused();
  // polled: the dialog may still be settling its open animation (a scale a hair under 1 read 43.99997 on CI)
  await expect.poll(async () => (await download.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Enter");
  await expect(row.getByTestId("model-state")).toHaveText(/^Ready/, { timeout: 30_000 });
  expect(asked.sort()).toEqual(registry[0]!.files.map((f) => f.url).sort());

  // Stored in OPFS with a state file saying every file passed its checksum.
  const state = await page.evaluate(async () => {
    const d = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("models")).getDirectoryHandle("smoke-tiny")).getDirectoryHandle("1");
    return JSON.parse(await (await (await d.getFileHandle("state.json")).getFile()).text()) as { ready: boolean; verified: string[] };
  });
  expect(state.ready).toBe(true);
  expect(state.verified.sort()).toEqual(["config.json", "onnx/encoder.bin"]);

  const del = row.getByTestId("model-delete");
  await expect.poll(async () => (await del.boundingBox())!.height).toBeGreaterThanOrEqual(44); // polled like the download button: the dialog may still be settling
  expect(await noSideScroll(page)).toBe(true);
  await page.keyboard.press("Escape");

  // The network log lists both requests as the person's download.
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByTestId("menu-privacy").click();
  await page.getByTestId("network-details").locator("summary").click();
  for (const f of registry[0]!.files) await expect(page.locator('tr[data-initiator="user-download"]', { hasText: f.url })).toHaveCount(1);
  await page.keyboard.press("Escape");

  // Ready survives reopening (read from the device), and Delete frees it.
  await openModels(page);
  await expect(row.getByTestId("model-state")).toHaveText(/^Ready/);
  await row.getByTestId("model-delete").focus();
  await page.keyboard.press("Enter");
  await expect(row.getByTestId("model-state")).toHaveText("Not installed");
  const left = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("models");
    try { await root.getDirectoryHandle("smoke-tiny"); return true; } catch { return false; }
  });
  expect(left).toBe(false);
  expect(asked.length).toBe(2);
});
