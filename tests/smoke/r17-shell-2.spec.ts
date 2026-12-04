import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * UX round 17, lane L5a (shell follow-ups after the re-audit): notices never collide or cover controls, the transport row is compact and stable,
 * the phone picture gets its size back (docs/m2.1/ux-r17-ledger.md, M2.1-UX-30 to UX-32). Each test measures the exact quality its item names.
 */
type Box = { x: number; y: number; width: number; height: number };
const meets = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const RULER = 30, LANE = 60;

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("media-input")).toBeAttached();
}
async function shaped(browser: Browser, width: number, height: number, mobile = false): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: mobile, baseURL: test.info().project.use.baseURL });
  return ctx.newPage();
}
/** A 30 s tone as a WAV file (longer than the picture: "Trim to the video" is offered). */
function song(seconds = 30): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  return b;
}
async function portrait(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 360; c.height = 640; const g = c.getContext("2d")!; g.fillStyle = "#3a7"; g.fillRect(0, 0, 360, 640); return c.toDataURL("image/png"); });
  return Buffer.from(url.split(",")[1]!, "base64");
}

/** Every notice on screen right now with what it must never touch. */
const scene = (page: Page) => page.evaluate(([RULER, LANE]) => {
  const r = (e: Element | null) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null; };
  const notices = [...document.querySelectorAll(".toast")].filter((e) => (e.textContent ?? "").trim() !== "" && getComputedStyle(e).visibility !== "hidden" && Number(getComputedStyle(e).opacity) > 0)
    .map((e) => ({ id: (e as HTMLElement).dataset.testid ?? "", box: r(e)! }));
  const cv = r(document.querySelector('[data-testid="timeline-canvas"]'))!;
  const tracks = Number(/(\d+) tracks?/.exec(document.querySelector("#tl-summary")?.textContent ?? "")?.[1] ?? 0);
  const lanes = { x: cv.x, y: cv.y + RULER, width: cv.width, height: Math.min(cv.height - RULER, tracks * LANE) };
  const tools = [...document.querySelectorAll(".tl-bar :is(button, input, [role=slider], .tl-sel)")].map(r).filter((b): b is NonNullable<typeof b> => !!b);
  return { notices, picture: r(document.querySelector(".stage .canvas")), transport: r(document.querySelector(".player-bar")), lanes, tools };
}, [RULER, LANE] as const);

async function firstImport(page: Page, label: string) {
  await ready(page);
  await page.getByTestId("media-input").setInputFiles([{ name: "tall.png", mimeType: "image/png", buffer: await portrait(page) }, { name: "song.wav", mimeType: "audio/wav", buffer: song() }]);
  const seen: string[] = [];
  const until = Date.now() + 16_000;
  while (Date.now() < until) {
    const s = await scene(page);
    expect(s.notices.length, `${label}: one notice at a time (${s.notices.map((n) => n.id).join(", ")})`).toBeLessThanOrEqual(1);
    for (const n of s.notices) {
      if (seen.at(-1) !== n.id) seen.push(n.id);
      expect(meets(n.box, s.picture!), `${label}: ${n.id} over the picture`).toBe(false);
      expect(meets(n.box, s.transport!), `${label}: ${n.id} over the transport`).toBe(false);
      expect(meets(n.box, s.lanes), `${label}: ${n.id} over a lane`).toBe(false);
      for (const t of s.tools) expect(meets(n.box, t), `${label}: ${n.id} over a toolbar control at ${Math.round(t.x)},${Math.round(t.y)}`).toBe(false);
    }
    if (seen.includes("canvas-toast") && seen.includes("tl-fit-toast") && s.notices.length === 0) break;
    await page.waitForTimeout(150);
  }
  expect(seen, `${label}: both notices, one after the other`).toEqual(expect.arrayContaining(["canvas-toast", "tl-fit-toast"]));
}

// ---- M2.1-UX-30 ----
test("UX-30: first import of a portrait picture and 30 s of music: two notices one after the other, never together, never on a control, the picture, the transport or a lane", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  await firstImport(page, info.project.name);
  if (info.project.name !== "desktop") return;
  for (const [w, h] of [[1024, 768], [1440, 900]] as const) {
    const p = await shaped(browser, w, h);
    await firstImport(p, `${w}x${h}`);
    await p.context().close();
  }
});

test("UX-30: an info notice waits for the actionable one: 'Change' is not replaced by 'Added to Media'", async ({ page }) => {
  test.setTimeout(90_000);
  await ready(page);
  await page.getByTestId("media-input").setInputFiles({ name: "tall.png", mimeType: "image/png", buffer: await portrait(page) });
  await expect(page.getByTestId("canvas-toast")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles({ name: "wide.png", mimeType: "image/png", buffer: await portrait(page) });
  await expect(page.getByTestId("bin-item")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByTestId("canvas-toast-change")).toBeVisible(); // still there: the second import's note waits
  await page.getByTestId("canvas-toast-change").click();
  await expect(page.getByTestId("canvas-dialog")).toBeVisible();
  await page.getByTestId("canvas-cancel").click();
  await expect(page.getByTestId("toast")).toContainText("Added to Media"); // then its turn comes
});
