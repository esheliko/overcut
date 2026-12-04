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

// ---- M2.1-UX-31 ----
const FIX = "crates/media/tests/fixtures";
const VIDEO = `${FIX}/h264_aac.mp4`;
async function withClip(page: Page, files: string | string[] = VIDEO) {
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(files);
  await expect(page.locator("#tl-summary")).toContainText(/\d+ clips?/, { timeout: 30_000 });
  await page.waitForTimeout(800);
}
type ProxyItem = { id: string; state: string; progress: number; reason: string; mode: string; source: string };
const setProxy = (page: Page, items: ProxyItem[] | null) =>
  page.evaluate((it) => (window as unknown as { __overcutPreview: { proxyStatus(s: unknown): void } }).__overcutPreview.proxyStatus(it ? { items: it, bytes: 0, capBytes: 1 } : null), items);
const item = (state: string, source: string, progress = 0.26): ProxyItem => ({ id: "r17", state, progress, reason: "resolution", mode: "auto", source });
/** How many lines the element's visible text takes (distinct line tops of its text boxes). */
const lines = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => {
  const tops = new Set<number>();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if ((t.parentElement?.getBoundingClientRect().width ?? 0) <= 1 || !(t.textContent ?? "").trim()) continue; // visually hidden words (the accessible name)
    const r = document.createRange(); r.selectNodeContents(t);
    for (const b of r.getClientRects()) if (b.width > 1 && b.height > 1) tops.add(Math.round(b.top));
  }
  return { lines: tops.size, clipped: el.scrollWidth > el.clientWidth + 1 };
});

test("UX-31: the lighter-copy progress and 'Full quality' stay on one line at 1024, 1280 and 1440, and the row does not move", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "desktop and tablet widths");
  test.setTimeout(120_000);
  for (const [w, h] of [[1024, 768], [1280, 800], [1440, 900]] as const) {
    const page = await shaped(browser, w, h);
    await withClip(page);
    const chip = async () => (await page.getByTestId("canvas-open").boundingBox())!.x;
    const tl = async () => (await page.locator(".workspace .timeline").boundingBox())!.y;
    const x0 = await chip(), t0 = await tl();
    await setProxy(page, [item("building", "original")]);
    await expect(page.getByTestId("proxy-hint")).toBeVisible();
    expect((await lines(page, "[data-testid=proxy-hint]")).lines, `${w}: progress on one line`).toBeLessThanOrEqual(1);
    await setProxy(page, [item("ready", "proxy", 1)]);
    const full = page.getByTestId("quality-full");
    await expect(full).toBeVisible();
    const l = await lines(page, "[data-testid=quality-full]");
    expect(l.lines, `${w}: "Full quality" on one line (or its ring alone)`).toBeLessThanOrEqual(1);
    expect(l.clipped, `${w}: "Full quality" not cut off`).toBe(false);
    expect(await full.getAttribute("title")).toBeTruthy();
    expect(((await full.textContent()) ?? "").trim(), `${w}: the words stay its accessible name`).toBe("Full quality");
    const fb = (await full.boundingBox())!;
    expect(fb.height).toBeGreaterThanOrEqual(43.5);
    expect(fb.height).toBeLessThanOrEqual(48);
    expect(Math.abs((await chip()) - x0), `${w}: the shape chip stays put`).toBeLessThanOrEqual(0.5);
    expect(Math.abs((await tl()) - t0), `${w}: the timeline stays put`).toBeLessThanOrEqual(0.5);
    await page.context().close();
  }
});

test("UX-31: phone picture back to its size (>= 199 px tall at rest at 390 x 844 and 390 x 664) and Play, Pause, an import move nothing", async ({ browser }, info) => {
  test.skip(info.project.name !== "phone", "phone");
  test.setTimeout(120_000);
  for (const [w, h] of [[390, 844], [390, 664]] as const) {
    const page = await shaped(browser, w, h, true);
    await withClip(page);
    const pic = (await page.locator(".stage .canvas").boundingBox())!;
    expect(pic.height, `${w}x${h}: picture height at rest`).toBeGreaterThanOrEqual(199);
    expect(await page.locator(".workspace").getAttribute("data-lanes-cut"), `${w}x${h}: every lane still shows`).toBeNull();
    const top = async () => (await page.locator(".workspace .timeline").boundingBox())!.y;
    const t0 = await top();
    await page.locator(".transport .play").click();
    await expect(page.locator(".transport .play")).toHaveAttribute("aria-label", /Pause/);
    expect(Math.abs((await top()) - t0), "playing").toBeLessThanOrEqual(0.5);
    await page.locator(".transport .play").click();
    await expect(page.locator(".transport .play")).toHaveAttribute("aria-label", /Play/);
    expect(Math.abs((await top()) - t0), "paused").toBeLessThanOrEqual(0.5);
    await page.getByTestId("media-input").setInputFiles(`${FIX}/vp9_opus.webm`);
    await expect(page.getByTestId("bin-item")).toHaveCount(2, { timeout: 30_000 });
    await page.waitForTimeout(500);
    expect(Math.abs((await top()) - t0), "second import").toBeLessThanOrEqual(0.5);
    await page.context().close();
  }
});

// ---- M2.1-UX-32 ----
test("UX-32: landscape 844 x 390 with Edit open: every player button is 44 px and none overlaps another", async ({ browser }, info) => {
  test.skip(info.project.name !== "phone", "phone");
  test.setTimeout(90_000);
  const page = await shaped(browser, 844, 390, true);
  await withClip(page);
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page.waitForTimeout(600);
  const boxes = await page.locator(".player-bar button").evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { n: e.getAttribute("aria-label") ?? "", x: b.x, y: b.y, width: b.width, height: b.height }; }).filter((b) => b.width > 0));
  expect(boxes.length).toBeGreaterThanOrEqual(8);
  for (const b of boxes) { expect(b.width, b.n).toBeGreaterThanOrEqual(43.5); expect(b.height, b.n).toBeGreaterThanOrEqual(43.5); }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(meets(boxes[i]!, boxes[j]!), `${boxes[i]!.n} over ${boxes[j]!.n}`).toBe(false);
  await page.context().close();
});

test("UX-32: 'Playhead is off this clip' sits in the Details flow at the top and covers no section header (1440)", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "desktop");
  test.setTimeout(90_000);
  const page = await shaped(browser, 1440, 900);
  await withClip(page, [VIDEO, `${FIX}/vp9_opus.webm`]);
  const canvas = page.getByTestId("timeline-canvas");
  await canvas.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter"); // the first clip
  await page.keyboard.press("Escape").catch(() => undefined);
  await canvas.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("End"); // the playhead leaves it
  const hint = page.getByTestId("insp-offclip");
  await expect(hint).toBeVisible({ timeout: 10_000 });
  expect(await hint.evaluate((e) => getComputedStyle(e).position)).toBe("static");
  const hb = (await hint.boundingBox())!;
  for (const h of await page.locator(".insp-sec-h").all()) {
    const b = await h.boundingBox();
    if (b) expect(meets(hb, b), "hint over a section header").toBe(false);
  }
  await page.context().close();
});

test("UX-32: axe finds no 'region' problem on the editor (hidden heading, first-clip hint, a notice) and no banner in the export dialog", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop");
  test.setTimeout(90_000);
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  await page.addInitScript(() => { try { localStorage.removeItem("overcut.hint.trim"); } catch { /* none */ } });
  await withClip(page);
  await expect(page.getByTestId("editor-h1")).toBeAttached();
  const editor = await new AxeBuilder({ page }).withRules(["region", "landmark-banner-is-top-level", "landmark-no-duplicate-banner", "landmark-unique"]).analyze();
  expect(editor.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  const dialog = await new AxeBuilder({ page }).include("[data-testid=export-dialog]").withRules(["landmark-banner-is-top-level", "landmark-no-duplicate-banner", "landmark-unique"]).analyze();
  expect(dialog.violations.map((v) => v.id)).toEqual([]);
  expect(await page.locator("[data-testid=export-dialog] header, [data-testid=export-dialog] [role=banner]").count()).toBe(0);
});

test("UX-32: the lanes never shrink when the first clip lands, nor after a reload", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const shapes: (readonly [Page, string])[] = [[page, info.project.name]];
  if (info.project.name === "phone") shapes.push([await shaped(browser, 390, 664, true), "390x664"]);
  for (const [p, label] of shapes) {
    await ready(p);
    await p.waitForTimeout(600);
    const lanes = async () => (await p.getByTestId("timeline-canvas").boundingBox())!.height;
    const empty = await lanes();
    await p.getByTestId("media-input").setInputFiles(VIDEO);
    await expect(p.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
    for (let i = 0; i < 6; i++) { expect(await lanes(), `${label}: lanes after the first clip`).toBeGreaterThanOrEqual(empty - 0.5); await p.waitForTimeout(200); }
    const landed = await lanes();
    await p.waitForTimeout(1200); // autosave
    await p.reload();
    await expect(p.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
    await expect(p.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
    await p.waitForTimeout(1000);
    expect(await lanes(), `${label}: lanes after a reload`).toBeGreaterThanOrEqual(landed - 0.5);
  }
});
