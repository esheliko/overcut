import { expect, test, type Page } from "@playwright/test";

/**
 * UX round 17, M2.1-UX-43 (owner's phone, after a reload): the saved-work notes ("Recovered unsaved changes", "Files are not kept after a reload")
 * stacked at the timeline's top and covered the lanes. They follow the notice rules now: one at a time, in the notice's place, never on a lane,
 * the transport, the picture or a control. The next note shows when the first goes.
 */
type Box = { x: number; y: number; width: number; height: number };
const meets = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const RULER = 30, LANE = 60;
type Hook = { session: { editing: { apply(o: unknown, k?: number): Promise<unknown>; project(): Promise<unknown> }; whenDurable(): Promise<void> }; kill(): void };

const scene = (page: Page) => page.evaluate(([RULER, LANE]) => {
  const r = (e: Element | null) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null; };
  const seen = (e: Element) => { const c = getComputedStyle(e); return c.display !== "none" && c.visibility !== "hidden" && Number(c.opacity) > 0; };
  const els = [...document.querySelectorAll(".persist-note")].filter(seen);
  const notes = els.map((e) => ({ id: (e as HTMLElement).dataset.testid ?? "note", box: r(e)! })).filter((n) => n.box);
  const cv = r(document.querySelector('[data-testid="timeline-canvas"]'))!;
  const tracks = Number(/(\d+) tracks?/.exec(document.querySelector("#tl-summary")?.textContent ?? "")?.[1] ?? 0);
  const lanes = { x: cv.x, y: cv.y + RULER, width: cv.width, height: Math.max(0, Math.min(cv.height - RULER, tracks * LANE)) };
  const controls = [...document.querySelectorAll("button, input, select, a[href], [role=tab]")]
    .filter((c) => !els.some((n) => n.contains(c)) && seen(c)).map((c) => ({ label: c.getAttribute("aria-label") ?? (c.textContent ?? "").trim().slice(0, 20), box: r(c) }))
    .filter((c): c is { label: string; box: Box } => !!c.box && c.box.y < innerHeight && c.box.x < innerWidth);
  return { notes, picture: r(document.querySelector(".stage .canvas")), transport: r(document.querySelector(".player-bar")), lanes, controls };
}, [RULER, LANE] as const);

async function clear(page: Page, want: string) {
  await expect(page.getByTestId(want)).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(900); // the placement settles with the reopened project's first frames
  const s = await scene(page);
  expect(s.notes.map((n) => n.id), "one saved-work note at a time").toEqual([want]);
  const n = s.notes[0]!;
  expect(meets(n.box, s.lanes), `${want} over a lane`).toBe(false);
  if (s.transport) expect(meets(n.box, s.transport), `${want} over the transport`).toBe(false);
  if (s.picture) expect(meets(n.box, s.picture), `${want} over the picture`).toBe(false);
  for (const c of s.controls) expect(meets(n.box, c.box), `${want} over the control "${c.label}"`).toBe(false);
  expect(n.box.x).toBeGreaterThanOrEqual(0);
  expect(n.box.x + n.box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test("after a reload the recovery and the choose-again notes take turns in the notice's place, off the lanes (UX r17 UX-43)", async ({ page }) => {
  await page.goto("/?e2e"); // seeds one media item whose file is not kept: after a reload it asks for it again
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: Hook }).__overcut, undefined, { timeout: 30_000 });
  await page.evaluate(async () => {
    const { session, kill } = (window as unknown as { __overcut: Hook }).__overcut;
    const project = (await session.editing.project()) as { sequences: { tracks: { id: string }[] }[] };
    const tracks = project.sequences[0]!.tracks;
    const clip = (n: number) => n.toString(16).padStart(32, "0");
    await session.editing.apply({ op: "insert_clip", track: tracks[0]!.id, clip: { id: clip(0x100), media: "00000000000000000000000000000e2e", start: 0, source_in: 0, duration: 705_600_000 } });
    await session.whenDurable();
    for (let i = 1; i <= 10; i++) await session.editing.apply({ op: "move", clip: clip(0x100), track: tracks[0]!.id, start: i * 1_000_000 }, 7);
    kill(); // the app dies with edits in flight: the next open recovers them and says so
  });
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: Hook }).__overcut, undefined, { timeout: 30_000 });
  await clear(page, "recovery-note");
  await page.getByTestId("recovery-note").getByRole("button", { name: "Dismiss" }).click();
  await clear(page, "offline-note");
});
