import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M2-048 rest: the keyframe graph in the Details panel (docked on desktop, the Edit sheet on a phone). Open it on an animated clip, drag a key (mouse on
 * desktop, finger on a phone: one drag = one undo step), pick a preset easing and pull its bezier handle (custom), undo; on desktop also nudge a key from the
 * keyboard. Then copy the keys of clip A and paste them onto clip B at the playhead: one step, and B carries the same animation (the preview / export frame
 * comparison of a pasted animation is in export-parity.spec.ts, case "paste").
 */
const FLASH = resolve("crates/media/tests/fixtures/flash_click.mp4");
const UNDO = /^Undo( (?!recovery).+)?$/;
type Key = { t: number; v: number; easing?: { kind: string; x1?: number; y1?: number; x2?: number; y2?: number } };
type Proj = { sequences: { frame_rate: { num: number; den: number }; tracks: { id: string; kind: string; clips: { id: string; start: number; duration: number; media: string; transform?: Record<string, { keys?: Key[] }> }[] }[] }[] };

const project = (page: Page): Promise<Proj> => page.evaluate(() => (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut.session.editing.project()) as Promise<Proj>;
const opacityKeys = async (page: Page, clip: string): Promise<Key[]> => {
  const p = await project(page);
  for (const tr of p.sequences[0]!.tracks) for (const c of tr.clips) if (c.id === clip) return c.transform?.opacity?.keys ?? [];
  return [];
};

test("keyframe graph: drag a key, set and shape an easing, undo, then copy keys from clip A and paste them onto clip B", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  if (phone) await page.getByRole("button", { name: "Close panel" }).click({ timeout: 3000 }).catch(() => undefined);

  // Setup through the store the panels use: clip A gets two opacity keys, clip B (the same media) follows it on V1; A is selected, playhead at 0.
  const ids = await page.evaluate(async () => {
    const w = window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } }; __overcutStore: { apply(o: unknown[]): Promise<unknown>; setSelection(s: Set<string>): void; setPlayhead(f: number): void } };
    const p = (await w.__overcut.session.editing.project()) as Proj;
    const v1 = p.sequences[0]!.tracks.find((t) => t.kind === "video")!;
    const a = v1.clips[0]!;
    const f = (705_600_000 * p.sequences[0]!.frame_rate.den) / p.sequences[0]!.frame_rate.num;
    const mid = Math.round(Math.floor(a.duration / f / 2) * f);
    const b = "0000000000000000000000000000b00b";
    await w.__overcutStore.apply([
      { op: "set_keyframe", clip: a.id, prop: "opacity", key: { t: 0, v: 0.2, easing: { kind: "linear" } } },
      { op: "set_keyframe", clip: a.id, prop: "opacity", key: { t: mid, v: 0.8, easing: { kind: "linear" } } },
      { op: "insert_clip", track: v1.id, clip: { id: b, media: a.media, start: a.start + a.duration, source_in: 0, duration: a.duration } },
    ]);
    w.__overcutStore.setSelection(new Set([a.id]));
    w.__overcutStore.setPlayhead(0);
    return { a: a.id, b, mid, frame: f, bStartFrame: Math.round((a.start + a.duration) / f) };
  });
  const undo = async () => {
    if (phone) await page.getByRole("button", { name: "Close panel" }).click();
    await page.getByRole("button", { name: UNDO }).click();
    if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();
  };
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).click();

  // Open the graph: it shows opacity (the animated property) with both keys.
  await page.getByTestId("insp-graph").click();
  const graph = page.getByTestId("kf-graph");
  await graph.scrollIntoViewIfNeeded();
  await expect(graph).toHaveAttribute("data-field", "opacity");
  await expect(page.getByTestId("kf-key-0")).toBeVisible();
  await expect(page.getByTestId("kf-key-1")).toBeVisible();
  for (const id of ["kf-zoom-in", "kf-copy", "kf-paste", "kf-field"]) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(phone ? 44 : 28);

  const centre = async (id: string) => { await graph.scrollIntoViewIfNeeded(); const b = (await page.getByTestId(id).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
  const cdp = phone ? await page.context().newCDPSession(page) : null;
  /** One drag, by mouse on desktop and by one finger on a phone (raw touch events: Playwright's touchscreen only taps). */
  const dragBy = async (id: string, dx: number, dy: number) => {
    const [x, y] = await centre(id);
    if (cdp) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
      await page.mouse.up();
    }
  };
  const tap = async (id: string) => { const [x, y] = await centre(id); if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); };

  // 1. Drag key 1 left and down: it moves in time (whole frames, still after key 0) and value; the many moves are one undo step.
  await dragBy("kf-key-1", -40, 30);
  await expect.poll(async () => (await opacityKeys(page, ids.a))[1]!.t).toBeLessThan(ids.mid);
  const moved = (await opacityKeys(page, ids.a))[1]!;
  expect(moved.v).toBeLessThan(0.8);
  expect(moved.t % ids.frame).toBeLessThan(1);
  expect(moved.t).toBeGreaterThan(0);
  await expect(page.getByTestId("kf-key-1")).toHaveAttribute("data-selected", "true");
  await undo();
  await expect.poll(async () => (await opacityKeys(page, ids.a)).map((k) => [k.t, k.v])).toEqual([[0, 0.2], [ids.mid, 0.8]]);

  // 2. Select key 0, pick "Ease in", then pull its outgoing handle up: the easing becomes custom; undo puts "Ease in" back.
  await graph.scrollIntoViewIfNeeded();
  await tap("kf-key-0");
  await expect(page.getByTestId("kf-key-0")).toHaveAttribute("data-selected", "true");
  await page.getByTestId("kf-ease").click();
  await page.getByTestId("kf-ease-ease-in").click();
  await expect(page.getByTestId("kf-ease")).toHaveAttribute("data-value", "ease-in");
  await expect(page.getByTestId("kf-handle-out")).toBeVisible();
  await dragBy("kf-handle-out", 0, -25);
  await expect(page.getByTestId("kf-ease")).toHaveAttribute("data-value", "custom");
  const custom = (await opacityKeys(page, ids.a))[0]!.easing!;
  expect(custom.kind).toBe("bezier");
  expect(custom.x1).toBeGreaterThanOrEqual(0);
  expect(custom.x1).toBeLessThanOrEqual(1);
  expect(custom.y1).toBeGreaterThan(0);
  await undo();
  await expect(page.getByTestId("kf-ease")).toHaveAttribute("data-value", "ease-in");

  // 3. Desktop keyboard: ] picks the next key, arrows nudge it by a frame and by a value step; each press is an edit (not a timeline nudge).
  if (!phone) {
    await graph.focus();
    await page.keyboard.press("]");
    await expect(page.getByTestId("kf-key-1")).toHaveAttribute("data-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await opacityKeys(page, ids.a))[1]!.t).toBe(ids.mid + ids.frame);
    await page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await opacityKeys(page, ids.a))[1]!.v).toBe(0.85);
    await page.keyboard.press("Escape"); // clear the selection: Copy then takes every key
  } else {
    await graph.scrollIntoViewIfNeeded();
    const g = (await graph.boundingBox())!;
    await page.touchscreen.tap(g.x + 4, g.y + g.height - 4); // an empty spot clears the selection
  }
  await expect(page.locator(".kf-key[data-selected]")).toHaveCount(0);

  // 4. Copy all keys of A's opacity, select B with the playhead on its first frame, paste: B has the same keys, one undo step.
  await page.getByTestId("kf-copy").click();
  await expect(page.getByTestId("kf-note")).toHaveText("2 keyframes copied");
  const src = await opacityKeys(page, ids.a);
  await page.evaluate(({ b, f }) => {
    const s = (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void; setPlayhead(f: number): void } }).__overcutStore;
    s.setSelection(new Set([b]));
    s.setPlayhead(f);
  }, { b: ids.b, f: ids.bStartFrame });
  await expect(page.getByTestId("kf-empty")).toBeVisible(); // B has no keys yet; the graph stays on opacity
  await expect(page.getByTestId("kf-graph")).toHaveAttribute("data-field", "opacity");
  await page.getByTestId("kf-paste").click();
  await expect.poll(async () => (await opacityKeys(page, ids.b)).length).toBe(2);
  expect(await opacityKeys(page, ids.b)).toEqual(src.map((k) => ({ ...k, t: k.t - src[0]!.t, easing: k.easing ?? { kind: "linear" } })));
  await undo();
  await expect.poll(async () => (await opacityKeys(page, ids.b)).length).toBe(0);
  expect(await opacityKeys(page, ids.a)).toEqual(src); // A untouched throughout
  expect(errors).toEqual([]);
});
