import { expect, test } from "@playwright/test";

/**
 * The heavy-media check (E3) runs inside the app on /diagnostics (docs/features/vfr-drift.md "Device run"): one button makes the test clip on the
 * device, builds the project through the edit ops, plays, seeks and edits in the real preview, and shows the numbers against the e3 bars with a
 * copyable report for `npm run perf:device`. It plays from the lighter copy (proxy), made first; "Also play the original file" adds a second run.
 * Here it runs shortened (`?e3=quick`: a 1 min project of a 640x360 clip); the numbers are trend-only.
 */
test("the in-app E3 check runs and shows a copyable result against the bars", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/diagnostics?e3=quick");
  const run = page.getByTestId("e3-run");
  await expect(run).toBeEnabled({ timeout: 30_000 });
  await expect(run).toHaveText("Run heavy-media check");
  await page.getByTestId("e3-original").check();
  await run.click();
  await expect(page.getByTestId("e3").getByRole("status").first()).toBeVisible();
  const result = page.getByTestId("e3-result");
  await expect(result.or(page.getByTestId("e3-error"))).toBeVisible({ timeout: 200_000 });
  await expect(page.getByTestId("e3-error")).toHaveCount(0);
  // One row per e3 bar, each with a number; the report is one parsable line with the e3 numbers perf:device reads.
  await expect(result.getByTestId("e3-run-proxy").getByRole("row")).toHaveCount(6);
  await expect(result.getByTestId("e3-run-original").getByRole("row")).toHaveCount(6);
  const report = JSON.parse(await page.getByTestId("e3-report").inputValue()) as { overcut_device_report: number; tests: Record<string, Record<string, number | string>> };
  expect(report.overcut_device_report).toBe(1);
  // The timed play is from the lighter copy (E3 asks for proxies), its build time is recorded, and the original run comes second.
  expect(Object.keys(report.tests)).toEqual(["e3", "e3_original"]);
  const e3 = report.tests.e3!;
  expect(e3.source).toBe("proxy");
  expect(typeof e3.t_proxy_ms).toBe("number");
  expect(report.tests.e3_original!.source).toBe("original (no lighter copy)");
  for (const k of ["dropped_pct", "late_p95_ms", "scrub_first_p50_ms", "op_latency_p95_ms"]) expect(typeof e3[k], k).toBe("number");
  expect(e3.presented as number).toBeGreaterThan(10);
  expect(e3.op_latency_p95_ms as number).toBeGreaterThan(0);
  expect(e3.audio_underruns).toBe(0);
  // Pass/fail follows the chosen tier.
  await page.getByTestId("e3-tier").selectOption("low");
  await expect(result.locator('[data-verdict="pass"], [data-verdict="fail"]').first()).toBeVisible();
  // The E3 exit line is information on a phone tier and pass/fail on the laptop tier (for the proxy run only).
  await expect(result.getByTestId("e3-run-proxy")).toHaveAttribute("data-exit", "info");
  await page.getByTestId("e3-tier").selectOption("laptop");
  await expect(result.getByTestId("e3-run-proxy")).toHaveAttribute("data-exit", /^(pass|fail)$/);
  await expect(result.getByTestId("e3-run-original")).toHaveAttribute("data-exit", "info");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
