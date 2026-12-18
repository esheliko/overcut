import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M3 B-03 (journeys-desktop BD-1): Mute and Solo of an audio track are reachable with Tab from the timeline (real buttons over the painted switches,
 * named "Mute A1" / "Solo A1", `aria-pressed`, a visible focus ring), Space flips them, and Shift+O solos the selected sound's track. The effect is
 * read back from the project (the track's `muted` / `solo`) and from the evaluated audio (a muted track yields no sound segment). Keyboard only.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // a picture with sound: V1 + A1

type Track = { name: string; kind: string; muted?: boolean; solo?: boolean };
const tracks = (page: Page) => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
  const p = (await session.editing.project()) as { sequences: { tracks: Track[] }[] };
  return p.sequences[0]!.tracks.map((t) => ({ name: t.name, kind: t.kind, muted: !!t.muted, solo: !!t.solo }));
});
const a1 = async (page: Page) => (await tracks(page)).find((t) => t.name === "A1")!;

test.use({ viewport: { width: 1440, height: 900 } });

test("keyboard only: Shift+Tab from the timeline enters the track headers, arrows reach Mute A1 and Solo A1, Space flips them, Shift+O solos; axe is clean", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop keyboard journey");
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });

  await page.locator("body").focus();
  await page.keyboard.press("Alt+T"); // focus the timeline (view.focusTimeline)
  await expect(page.getByTestId("timeline-canvas")).toBeFocused();
  const mute = page.getByRole("button", { name: "Mute A1" });
  const solo = page.getByRole("button", { name: "Solo A1" });
  // M5P-56: the header column sits left of the lanes, so it comes before the timeline in Tab order and is ONE Tab stop (it used to be Tab,
  // after the timeline, one stop per switch): Shift+Tab from the canvas enters it on its first button (Lock V1), Down goes to the same switch of
  // A1, Home to the first of that row.
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Lock V1" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Lock A1" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(mute).toBeFocused();
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  // The focus ring is visible and sits on the painted switch inside the A1 header.
  const ring = await mute.evaluate((b) => { const s = getComputedStyle(b); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), opacity: Number(s.opacity) }; });
  expect(ring.style).not.toBe("none");
  expect(ring.width).toBeGreaterThanOrEqual(2);
  expect(ring.opacity).toBe(1);
  const mb = (await mute.boundingBox())!, cv = (await page.getByTestId("timeline-canvas").boundingBox())!;
  const gutter = Number(await page.getByTestId("timeline-canvas").getAttribute("data-gutter"));
  expect(mb.x).toBeGreaterThanOrEqual(cv.x);
  expect(mb.x + mb.width).toBeLessThanOrEqual(cv.x + gutter);
  expect(mb.width).toBeGreaterThanOrEqual(24);

  await page.keyboard.press("Space");
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  expect((await a1(page)).muted).toBe(true);
  // Heard: a muted track yields no sound segment in the evaluated frame (the mixers play what `evaluate` lists).
  const segs = () => page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string }[] }>; evaluate(s: string, t: number, n: number): Promise<{ audio: unknown[] }> } } } }).__overcut;
    const seq = (await session.editing.project()).sequences[0]!.id;
    return (await session.editing.evaluate(seq, 0, 4800)).audio.length;
  });
  const muted = await segs();
  expect(muted).toBe(0);

  await page.keyboard.press("ArrowRight");
  await expect(solo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(solo).toHaveAttribute("aria-pressed", "true");
  expect((await a1(page)).solo).toBe(true);
  await page.keyboard.press("Space");
  await expect(solo).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space"); // unmute again
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  expect(await segs()).toBeGreaterThan(0);

  // Shift+O: solo the selected sound's track, from the timeline (the clip is selected with Enter; picture and sound are linked, the sound's track is the one).
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+O");
  await expect(solo).toHaveAttribute("aria-pressed", "true");
  expect((await a1(page)).solo).toBe(true);
  await page.keyboard.press("Shift+O");
  await expect(solo).toHaveAttribute("aria-pressed", "false");

  // M5P-56: Lock and Hide of a video track and the add-track buttons are Tab stops too, and work from the keyboard.
  const lockV1 = page.getByRole("button", { name: "Lock V1" });
  await lockV1.focus();
  await page.keyboard.press("Space");
  await expect(lockV1).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Space");
  await expect(lockV1).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Hide V1" })).toHaveAttribute("aria-pressed", "false");
  const before = (await tracks(page)).length;
  await page.keyboard.press("ArrowDown"); // Lock A1
  await page.keyboard.press("ArrowDown"); // the add row
  await page.keyboard.press("End");
  await expect(page.getByRole("button", { name: "Add audio track" })).toBeFocused();
  // Tab leaves the column at once (one stop): the timeline is next.
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("timeline-canvas")).toBeFocused();
  await page.keyboard.press("Shift+Tab"); // back on the button focused last
  await expect(page.getByRole("button", { name: "Add audio track" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await tracks(page)).length).toBe(before + 1);

  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).include("[data-testid=tl-switches]").analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(bad).toEqual([]);
});
