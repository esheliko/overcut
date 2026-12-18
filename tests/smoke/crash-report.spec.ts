import { expect, test, type Page } from "@playwright/test";

/**
 * T3-04 (M2-053, local part): on a crash the person can copy or save a crash report in one tap; file names are removed unless they tick the box;
 * "Keep crash reports on this device" (off by default, App menu > Privacy) keeps it for later. Nothing is sent without a tap on Send report: no
 * request at all is made from the crash to the end of the saving and copying (the network.spec.ts pattern, context-level, so Workers and the
 * service worker count too).
 */
const network = (u: string) => /^(https?|wss?):/.test(u);

async function privacy(page: Page) {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByTestId("menu-privacy").click();
  await expect(page.getByTestId("privacy-crash")).toBeVisible();
}

test("a crash report copies and saves on the device, names removed, and nothing is sent", async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
  // The download path of Save (the save picker cannot be driven by a test).
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true }));

  // Keeping is off by default and listed as local-only on the Privacy page; turn it on.
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await privacy(page);
  await expect(page.getByTestId("privacy-crash-local")).toContainText("Nothing is sent on its own");
  const keep = page.getByTestId("privacy-keep-crash");
  await expect(keep).not.toBeChecked();
  await keep.check();
  await page.keyboard.press("Escape");

  await page.goto("/?e2e&force-error=300");
  await expect(page.getByTestId("error-screen")).toBeVisible({ timeout: 30_000 });
  const sent: string[] = [];
  context.on("request", (r) => { if (network(r.url())) sent.push(`${r.method()} ${r.url()}`); });

  await expect(page.getByTestId("crash-names")).not.toBeChecked();
  await page.getByTestId("crash-copy").click();
  await expect(page.getByTestId("crash-copied")).toContainText(/Copied|Select the text/);
  const copied = /Copied/.test((await page.getByTestId("crash-copied").textContent()) ?? "")
    ? await page.evaluate(() => navigator.clipboard.readText())
    : await page.locator("textarea.crash-report").inputValue();
  const r = JSON.parse(copied) as { overcut_crash_report: number; error: { message: string; stack: string }; file_names: string; actions: unknown[]; log: unknown[]; device: { app: string } };
  expect(r.overcut_crash_report).toBe(1);
  expect(r.error.message).toContain("Forced test error");
  expect(r.error.stack).toContain("Forced test error");
  expect(r.file_names).toBe("removed");
  expect(Array.isArray(r.actions) && Array.isArray(r.log)).toBe(true);
  expect(copied.length).toBeLessThanOrEqual(32 * 1024);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("crash-save").click()]);
  expect(download.suggestedFilename()).toMatch(/^overcut-crash-.*\.json$/);
  const saved = JSON.parse(await (await import("node:fs/promises")).readFile((await download.path())!, "utf8")) as { error: { message: string } };
  expect(saved.error.message).toContain("Forced test error");
  await expect(page.getByTestId("crash-copied")).toContainText("Saved");

  // "Include file names" is a real choice: the report says so.
  await page.getByTestId("crash-names").check();
  await page.getByTestId("crash-copy").click();
  if (/Copied/.test((await page.getByTestId("crash-copied").textContent()) ?? "")) {
    expect((JSON.parse(await page.evaluate(() => navigator.clipboard.readText())) as { file_names: string }).file_names).toBe("included");
  }
  expect(sent, "a crash report must never make a request").toEqual([]);

  // Kept on this device: the Privacy page lists it with Copy, and turning keeping off deletes it.
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await privacy(page);
  await expect(page.getByTestId("kept-crash-list")).toContainText("Forced test error");
  await page.getByTestId("kept-crash-0-copy").click();
  await expect(page.getByTestId("kept-crash-0-copied")).toContainText(/Copied|Select the text/);
  await page.getByTestId("privacy-keep-crash").uncheck();
  await expect(page.getByTestId("kept-crash-list")).toHaveCount(0);

  // ADR 0019: "Send report" posts the session report with the person's note, only on a tap (the endpoint is faked here).
  const posted: string[] = [];
  await page.route("**/api/report", async (r) => { posted.push(r.request().postData() ?? ""); await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, stored: "log" }) }); });
  await page.getByTestId("privacy-report-note").fill("tried to import a video");
  await page.getByTestId("privacy-report-send").click();
  await expect(page.getByTestId("privacy-report-sent")).toContainText("Sent.");
  const body = JSON.parse(posted[0]!) as { v: number; report: string; note: string };
  expect(body.note).toBe("tried to import a video");
  expect((JSON.parse(body.report) as { overcut_crash_report: number }).overcut_crash_report).toBe(1);
});
