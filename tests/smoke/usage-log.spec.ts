import { expect, test, type Page } from "@playwright/test";

/**
 * XT-06c (docs/features/usage-log.md): the usage log is always on and kept on the device; screens, taps and keys show up in plain words,
 * survive a reload as a second visit, save as a JSON file, and never hold typed text. Delete empties it and it goes on. An automated browser
 * sends nothing.
 */
const network = (u: string) => /^(https?|wss?):/.test(u);

async function privacy(page: Page) {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByTestId("menu-privacy").click();
  await expect(page.getByTestId("privacy-usage")).toBeVisible();
}

test("the usage log records named actions only, on the device", async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true }));
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });

  // Always on: no switch, the summary is there from the start.
  await privacy(page);
  await expect(page.getByTestId("usage-summary")).toBeVisible();
  await expect(page.getByTestId("privacy-usage").locator("input[type=checkbox]")).toHaveCount(0);
  // Sent by default with Stop sending at hand (ADR 0025); an automated browser never sends (checked by the request list below).
  await expect(page.getByTestId("usage-stop")).toBeVisible();
  await page.keyboard.press("Escape");

  // Typed text never reaches the log: type a word into the command palette's search.
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("zebrafish");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });

  const sent: string[] = [];
  // Only the app's own files may load (a lazy chunk when a panel opens): nothing to /api and no other host.
  context.on("request", (r) => { if (network(r.url()) && (new URL(r.url()).host !== new URL(page.url()).host || new URL(r.url()).pathname.startsWith("/api"))) sent.push(r.url()); });
  await privacy(page);
  await expect(page.getByTestId("usage-summary")).toContainText("2 visits");
  await page.getByTestId("usage-show").click();
  const now = page.getByTestId("usage-visit-0");
  await now.locator("summary").click();
  await expect(now).toContainText("Opened privacy dialog");
  await expect(now).toContainText("Tapped menu privacy");
  const older = page.getByTestId("usage-visit-1");
  await older.locator("summary").click();
  await expect(older).toContainText("Pressed Ctrl+k");
  await expect(older).toContainText("Opened palette");
  await expect(older).toContainText("Left the app");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("usage-save").click()]);
  expect(download.suggestedFilename()).toMatch(/^overcut-usage-\d{4}-\d{2}-\d{2}\.json$/);
  const text = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
  const file = JSON.parse(text) as { overcut_usage_log: number; device: string; visits: { app: string; lines: unknown[][] }[] };
  expect(file.overcut_usage_log).toBe(1);
  expect(file.device.length).toBeGreaterThan(5);
  expect(file.visits).toHaveLength(2);
  expect(file.visits[1]!.app).not.toBe("unknown");
  expect(text).not.toContain("zebrafish");

  // Delete empties it, and it goes on: the next visit is logged again.
  await page.getByTestId("usage-clear").click();
  await expect(page.getByTestId("usage-summary")).not.toContainText("2 visits");
  expect(await page.evaluate(() => localStorage.getItem("overcut.usage.visits"))).toBeNull();
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await privacy(page);
  await expect(page.getByTestId("usage-summary")).toContainText(/\d+ visits?/);
  expect(sent, "the usage log must never make a request").toEqual([]);
});

// Owner 2027-01-01 ("Yes, add to Overcut log"): waits, the picture's ready time and scrolling, as numbers and fixed words only.
test("the usage log notes waits and long scrolling, in numbers only", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  const clips = ["solid-red.mp4", "solid-blue.mp4", "vfr-step.mp4", "scenes-talk.mp4"].map((f) => `tests/fixtures/${f}`);
  await page.getByTestId("preview-input").setInputFiles(clips);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { clips: unknown[] }[] }[] } } } }).__overcutStore.getState().project.sequences[0]!.tracks.reduce((n, t) => n + t.clips.length, 0)), { timeout: 30_000 }).toBeGreaterThan(3);
  // Zoom in so the project is several screens wide, then scroll it by the overview bar's arrow keys and back (the person moving it).
  const tl = page.getByTestId("timeline-canvas");
  await tl.hover();
  for (let i = 0; i < 8; i++) { await page.keyboard.down("Control"); await page.mouse.wheel(0, -300); await page.keyboard.up("Control"); await page.waitForTimeout(40); }
  await page.waitForTimeout(1800); // the zoom series ends; now scroll sideways, far and back
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(400, 0); await page.waitForTimeout(30); }
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(-400, 0); await page.waitForTimeout(30); }
  await page.waitForTimeout(2500); // the series ends after 1.5 s of quiet
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide"))); // writes the log now
  const lines = await page.evaluate(() => (JSON.parse(localStorage.getItem("overcut.usage.visits") ?? "[]") as { lines: [number, string, string, number?][] }[]).flatMap((v) => v.lines));
  const of = (k: string) => lines.filter((l) => l[1] === k);
  expect(of("wait").some((l) => l[2] === "import" && typeof l[3] === "number")).toBe(true);
  expect(of("ready").some((l) => /^preview-/.test(l[2]))).toBe(true);
  expect(of("zoom").length).toBeGreaterThan(0);
  const scroll = of("scroll").find((l) => l[2] === "timeline");
  expect(scroll?.[3]).toBeGreaterThan(150);
  expect(of("turns").find((l) => l[2] === "timeline")?.[3]).toBeGreaterThanOrEqual(1);
  // Nothing but fixed words and numbers: no file name reached the log.
  expect(JSON.stringify(lines)).not.toMatch(/solid|vfr|scenes|\.mp4/);
});
