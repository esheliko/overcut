import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * T2-04 (PV-05): the audio meters under the preview move while the project plays (they read the master bus after the limiter, `docs/features/loudness.md`),
 * show a short-term and an integrated loudness, and cost well under a millisecond per frame. Desktop and phone.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s, testsrc + sine

test("audio meters: a non-zero level and a loudness readout while playing", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  const meters = page.getByTestId("audio-meters");
  await expect(meters).toBeVisible();
  await expect(meters).toHaveAttribute("aria-label", "Audio levels");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // The meter strip takes no horizontal room (no page overflow) and does not cover the transport.
  const box = (await meters.boundingBox())!;
  const playBtn = page.getByRole("toolbar", { name: "Playback" }).getByRole("button", { name: "Play" });
  const play = (await playBtn.boundingBox())!;
  expect(box.y + box.height <= play.y + 1 || box.y >= play.y + play.height - 1, "the meters sit beside the transport row, not over Play").toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  if (phone) await playBtn.tap();
  else await playBtn.click();
  // The fixture's tone is about -18 dBFS: the meter must show a level well above the floor while it plays.
  await expect.poll(async () => Number((await meters.getAttribute("data-peak")) || "-999"), { timeout: 10_000 }).toBeGreaterThan(-40);
  await expect(page.getByTestId("audio-short-term")).not.toHaveText("–", { timeout: 5_000 });
  const peak = Number(await meters.getAttribute("data-peak"));
  expect(peak).toBeLessThanOrEqual(-1); // the master limiter's ceiling
  await expect.poll(async () => (await meters.getAttribute("data-integrated")) ?? "", { timeout: 5_000 }).not.toBe("");
  const cost = Number(await meters.getAttribute("data-cost-us"));
  console.log(`audio meters (${info.project.name}): peak ${peak} dBFS, integrated ${await meters.getAttribute("data-integrated")} LUFS, ${cost} us per frame`);
  expect(cost).toBeLessThan(1000); // far under a 16.7 ms frame
});
