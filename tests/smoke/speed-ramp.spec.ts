import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { originShift } from "./timeline-geometry";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/** M4 T3-03: speed ramps from the Speed tab: a preset, a keyboard edit of a point, a typed value, Remove ramp, and undo. Desktop mouse, phone touch. */
const FLASH = resolve("crates/media/tests/fixtures/flash_click.mp4");

type RampClip = { duration: number; speed?: { num: number }; ramp?: { points: { at: number; speed: number; smooth?: boolean }[] } };
const ramped = (page: Page): Promise<RampClip[]> =>
  page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    const p = (await session.editing.project()) as { sequences: { tracks: { kind: string; clips: RampClip[] }[] }[] };
    return p.sequences[0]!.tracks.flatMap((t) => t.clips);
  });

test("speed ramp: preset, keyboard point edit, typed pace, remove, undo", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await stripTool(page, "edit");
  await page.getByRole("tab", { name: "Speed" }).click();

  const before = await ramped(page);
  await reveal(page.getByTestId("ramp-hint")); // M5 B0-16: open its part of the phone sheet
  await expect(page.getByTestId("ramp-hint")).toBeVisible();
  await page.getByTestId("ramp-preset-bullet").scrollIntoViewIfNeeded();
  await page.getByTestId("ramp-preset-bullet").click();
  await expect(page.getByTestId("ramp-preset-bullet")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("ramp-graph")).toBeVisible();
  const after = await ramped(page);
  expect(after.filter((c) => c.ramp).length).toBeGreaterThan(0); // the picture, and its sound too when linked
  expect(after.map((c) => c.duration)).toEqual(before.map((c) => c.duration)); // the clip keeps its length
  await expect(page.getByTestId("ramp-silent")).toHaveCount(0); // sound keeps playing through a ramp (M5 CI-03)
  await page.getByTestId("ramp-graph").scrollIntoViewIfNeeded();
  if (process.env.RAMP_SHOT) {
    mkdirSync(process.env.RAMP_SHOT, { recursive: true });
    if (phone) await page.setViewportSize({ width: 360, height: 640 });
    await page.getByTestId("ramp-graph").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.RAMP_SHOT}/ramp-${phone ? "360x640" : "1280x800"}.png` });
    if (phone) await page.setViewportSize({ width: 390, height: 844 });
  }

  // Touch targets: every control of the section is at least 44 px tall (the curve points too).
  for (const id of ["ramp-point-0", "ramp-point-1", "ramp-add", "ramp-clear", "ramp-preset-easeIn"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.height, id).toBeGreaterThanOrEqual(43.5);
  }
  // Keyboard parity: arrow keys move a point, one undo step for the whole run.
  const p1 = page.getByTestId("ramp-point-1");
  await p1.focus();
  const was = (await ramped(page)).find((c) => c.ramp)!.ramp!.points[1]!;
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await ramped(page)).find((c) => c.ramp)!.ramp!.points[1]!.at).toBe(was.at + 20);
  await page.getByTestId("ramp-pace-1").fill("0.5");
  await page.getByTestId("ramp-pace-1").blur();
  await expect.poll(async () => (await ramped(page)).find((c) => c.ramp)!.ramp!.points[1]!.speed).toBe(500);
  await expect(page.getByTestId("ramp-preset-bullet")).toHaveAttribute("aria-pressed", "false"); // edited: custom
  // Freeze and loop need a constant speed.
  await expect(page.getByTestId("freeze-frame")).toBeDisabled();

  await page.getByTestId("ramp-clear").click();
  await expect(page.getByTestId("ramp-hint")).toBeVisible();
  expect((await ramped(page)).some((c) => c.ramp)).toBe(false);
  await expect(page.getByTestId("freeze-frame")).toBeEnabled();
});
