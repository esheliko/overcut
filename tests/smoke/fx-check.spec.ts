import { expect, test } from "@playwright/test";

/**
 * M4 lane G (docs/features/effects-check.md): the /diagnostics Effects check completes and reports numbers. CI runs on SwiftShader, so only that it
 * finishes, covers every golden scene and reports a backend and a copyable report is asserted; pass/fail against the bars is for a real GPU.
 */
const exe = process.env.PLAYWRIGHT_CHROMIUM_PATH;
test.use({ serviceWorkers: "block", launchOptions: { ...(exe ? { executablePath: exe } : {}), args: [...(exe ? ["--no-sandbox"] : []), "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-webgpu-adapter=swiftshader"] } });

test("effects check: runs the 1080p stack and every golden scene, then offers a plain-text report", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/diagnostics?e2e");
  const panel = page.getByTestId("fx");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByTestId("fx-run").click();
  await expect(panel.getByTestId("fx-result")).toBeVisible({ timeout: 200_000 });
  await expect(panel.getByTestId("fx-error")).toHaveCount(0);
  const last = await page.evaluate(() => (window as unknown as { __overcutFxCheck: { last: { perf: { frames: number; fps: number; backend: string; errors: number }; masked: { frames: number; fps: number; errors: number; masked: boolean }; golds: { backend: string; scenes: unknown[]; error?: string }[]; report: string } } }).__overcutFxCheck.last);
  expect(last.perf.frames).toBeGreaterThan(1); // SwiftShader plays 1080p at a few fps
  expect(last.perf.fps).toBeGreaterThan(0);
  expect(last.perf.errors).toBe(0);
  expect(last.masked.masked).toBe(true); // the same stack plus an ellipse and a polygon mask, reported on its own
  expect(last.masked.frames).toBeGreaterThan(1);
  expect(last.masked.errors).toBe(0);
  const webgl = last.golds.find((g) => g.backend === "webgl2")!;
  expect(webgl.error).toBeUndefined();
  expect(webgl.scenes.length).toBeGreaterThan(90); // every scene of every built-in effect
  await expect(panel.getByTestId("fx-report")).toHaveValue(/PERF (pass|fail): .* fps[\s\S]*PERF-MASKS (pass|fail): .* fps[\s\S]*GOLD webgl2 (pass|fail): \d+ scenes, worst \S+ \d+\/255/);
  // no horizontal page scroll on the phone width either
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
