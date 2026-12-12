import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/**
 * Editing polish round 4 (docs/m4/editing-polish.md), from the second persona audit (audit2/ruth.md, lior.md):
 * R6 a typed minus sign stays; R4 a plain number in the timing dialog is seconds; R5 a typed length ripples on the magnetic track like a dragged edge;
 * R7 a picture dropped on the main track goes in where it was dropped, not at the end.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const TPS = 705_600_000;
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

interface Clip { id: string; media: string; start: number; duration: number; transform?: { position_y?: { value: number } } }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);
const sec = (t: number) => Math.round((t / TPS) * 100) / 100;

async function boot(page: Page, phone: boolean, files: string[]): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(files.length);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}

async function selectFirst(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
}

test("R6: typing -38 into Position Y gives -38 (the minus sign was dropped while typing)", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone, [A_FILE]);
  await selectFirst(page);
  if (phone) await page.getByTestId("strip-edit").click();
  const y = page.getByTestId("insp-position_y");
  await expect(y).toBeVisible();
  await expect(y).not.toHaveAttribute("inputmode", "decimal"); // iOS's decimal pad has no minus key
  await y.click();
  await y.press("ControlOrMeta+a");
  await y.pressSequentially("-38");
  await expect(y).toHaveValue("-38");
  await y.press("Tab");
  await expect(y).toHaveValue("-38");
  await expect.poll(async () => Math.round(((await lane(page, "video"))[0]!.transform?.position_y?.value ?? 0) * 100)).toBe(-38);
});

test("R4 + R5: a plain 2 in Length means 2 seconds, and the next clip follows (no gap on the magnetic track)", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone, [A_FILE, B_FILE]);
  await selectFirst(page);
  if (phone) await page.getByTestId("strip-edit").click();
  await page.getByTestId("insp-length").click();
  await expect(page.getByTestId("timing-dialog")).toBeVisible();
  await expect(page.getByTestId("timing-dialog")).toContainText("Type seconds");
  await expect(page.getByTestId("timing-duration")).toHaveValue("3 s");
  await page.getByTestId("timing-duration").fill("2");
  await page.getByTestId("timing-set-duration").click();
  await expect(page.getByTestId("timing-duration")).toHaveValue("2 s");
  await expect.poll(async () => (await lane(page, "video")).map((c) => [sec(c.start), sec(c.duration)])[0]).toEqual([0, 2]);
  const v = await lane(page, "video");
  expect(sec(v[1]!.start)).toBe(2); // B moved up with it: no black hole behind the shortened clip
  const a = await lane(page, "audio");
  expect(a.map((c) => sec(c.start))).toEqual([0, 2]); // and the sound stays under its picture
  await page.getByTestId("timing-duration").fill("2.5");
  await page.getByTestId("timing-set-duration").click();
  await expect(page.getByTestId("timing-duration")).toHaveValue("2.5 s");
  await expect.poll(async () => sec((await lane(page, "video"))[1]!.start)).toBe(2.5);
});

test("R7: a card dropped early on V1 goes in there (the clips after it move on), not at the end", async ({ page }, info) => {
  test.skip(phoneOf(info), "the phone adds from the Media sheet; dragging a card is the desktop's way");
  test.setTimeout(90_000);
  await boot(page, false, [A_FILE, B_FILE]);
  const media = (await project(page)).media;
  const b = media.find((m) => m.name === "h264_aac.mp4")!.id;
  const before = await lane(page, "video");
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  await expect.poll(async () => { const x = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); pps = Number(await canvas.getAttribute("data-pps")); return x === pps && pps > 0; }).toBe(true);
  const box = (await canvas.boundingBox())!;
  const p = { x: box.x + 48 + (await originShift(page)) + 0.6 * pps, y: box.y + 60 }; // 0.6 s: before the middle of A (0-3 s)
  const fire = (type: string) => page.evaluate(({ type, x, y, id }) => {
    const d = new DataTransfer();
    d.setData("application/x-overcut-media", id);
    document.querySelector("[data-testid=timeline-canvas]")!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: d }));
  }, { type, x: p.x, y: p.y, id: b });
  await fire("dragover");
  await fire("drop");
  await expect.poll(async () => (await lane(page, "video")).length).toBe(3);
  const v = await lane(page, "video");
  expect(v[0]!.media).toBe(b); // B went in first, at 0:00
  expect(sec(v[0]!.start)).toBe(0);
  expect(v.slice(1).map((c) => c.id)).toEqual(before.map((c) => c.id)); // A and B moved on, in order
  expect(sec(v[1]!.start)).toBe(sec(v[0]!.duration));
  const a = await lane(page, "audio");
  expect(a.length).toBe(3);
  expect(a.map((c) => sec(c.start))).toEqual(v.map((c) => sec(c.start))); // every sound stays under its picture
  await page.keyboard.press("ControlOrMeta+z"); // one undo step
  await expect.poll(async () => (await lane(page, "video")).map((c) => c.id)).toEqual(before.map((c) => c.id));
});
