import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { matroskaChapters, mp4Chapters } from "../unit/chapter-bytes";

/**
 * M3 T2-06: chapters. (1) Engine level (`/#export-harness`): an MP4 and a WebM export of a sequence with 3 chapter markers and a plain one carry exactly
 * the 3 chapters, read back from the bytes (and by ffprobe where it is installed), first at 00:00. (2) The app (desktop 1280x800 and phone 360x640): the
 * Chapter list (filter, rename, jump), then the export's done card: "Save chapters" (.vtt / .txt) above the sticky footer, and the video carries them.
 * Keyboard path on desktop (Alt+M, Tab, Enter).
 */
const FIX = resolve("crates/media/tests/fixtures");
const HAS_FFPROBE = (() => { try { execFileSync("ffprobe", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const ffprobeChapters = (file: string) =>
  (JSON.parse(execFileSync("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_chapters", file]).toString()) as { chapters: { start_time: string; tags?: { title?: string } }[] }).chapters
    .map((c) => ({ startUs: Math.round(Number(c.start_time) * 1e6), title: c.tags?.title ?? "" }));

type Outcome = { ok: boolean; code?: string; message?: string; mime?: string; chapters?: { startUs: number; endUs: number; title: string }[]; slices?: string[] };

for (const [container, videoCodec] of [["mp4", "h264"], ["webm", "vp9"]] as const) {
  test(`chapters: a ${container} export carries 3 chapters (bytes${HAS_FFPROBE ? " and ffprobe" : ""})`, async ({ page }, info) => {
    test.skip(info.project.name === "phone", "engine level: one viewport is enough");
    test.setTimeout(120_000);
    await page.goto("/#export-harness");
    await page.waitForFunction(() => (window as unknown as { __exportHarness?: unknown }).__exportHarness !== undefined, null, { timeout: 30_000 });
    const markers = [
      { seconds: 0.5, name: "Intro", chapter: true }, // the first chapter starts at 00:00 in every output
      { seconds: 1, name: "just a marker", chapter: false },
      { seconds: 2, name: "Middle é", chapter: true },
      { seconds: 3, name: "", chapter: true }, // unnamed: "Chapter 3"
    ];
    const r = await page.evaluate((run) => (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<Outcome> } }).__exportHarness.run(run, true),
      { seconds: 4, markers, settings: { container, videoCodec } });
    test.skip(!r.ok && r.code === "unsupported", `this browser cannot encode ${videoCodec} here`);
    expect(r.message).toBeUndefined();
    const want = [{ startUs: 0, title: "Intro" }, { startUs: 2_000_000, title: "Middle é" }, { startUs: 3_000_000, title: "Chapter 3" }];
    expect(r.chapters?.map(({ startUs, title }) => ({ startUs, title }))).toEqual(want);
    expect(r.chapters?.at(-1)?.endUs).toBe(4_000_000);
    const bytes = new Uint8Array(Buffer.concat((r.slices ?? []).map((s) => Buffer.from(s, "base64"))));
    expect(container === "mp4" ? mp4Chapters(bytes) : matroskaChapters(bytes)).toEqual(want);
    if (HAS_FFPROBE) {
      const file = info.outputPath(`chapters.${container}`);
      writeFileSync(file, bytes);
      expect(ffprobeChapters(file)).toEqual(want);
    }
  });
}

async function openWithChapters(page: Page) {
  // No save picker in headless Chromium: the download path is the one under test (as in export-dialog.spec.ts).
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto("/?e2e=bare"); // `?e2e` exposes the session (window.__overcut) to add the markers with
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "vp9_opus.webm")); // 1 s
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.waitForFunction(() => !!(window as unknown as { __overcutStore?: unknown }).__overcutStore);
  await page.evaluate(async () => {
    const w = window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown>; getState(): { project: { sequences: { id: string }[] } } } };
    const seq = w.__overcutStore.getState().project.sequences[0]!.id;
    const T = 705_600_000;
    const add = (n: number, sec: number, name: string, kind: string) => ({ op: "add_marker", sequence: seq, marker: { id: `c0ffee${String(n).padStart(26, "0")}`, time: Math.round(sec * T), kind, name } });
    await w.__overcutStore.apply([add(1, 0.1, "Opening", "chapter"), add(2, 0.2, "plain", "marker"), add(3, 0.4, "Middle", "chapter"), add(4, 0.7, "End", "chapter")]);
  });
}

/** Each element is fully inside the dialog's visible box and above its sticky footer, without scrolling (as in subtitles.spec.ts). */
async function aboveFooter(page: Page, ids: string[]): Promise<string[]> {
  return page.evaluate((ids) => {
    const bad: string[] = [];
    const foot = document.querySelector(".export-done-footer")!.getBoundingClientRect();
    let sc: HTMLElement | null = document.querySelector<HTMLElement>(".export-done-footer")!.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const top = sc ? sc.getBoundingClientRect().top : 0;
    for (const id of ids) {
      const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
      if (!r) { bad.push(`${id}: missing`); continue; }
      if (r.top < top - 0.5 || r.bottom > foot.top + 0.5 || r.bottom > innerHeight) bad.push(`${id}: ${Math.round(r.top)}..${Math.round(r.bottom)}, footer at ${Math.round(foot.top)}, view from ${Math.round(top)}`);
    }
    return bad;
  }, ids);
}

const markersOf = (page: Page) => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { markers?: { name?: string; kind?: string }[] }[] }> } } } }).__overcut;
  return ((await session.editing.project()).sequences[0]!.markers ?? []).map((m) => [m.name ?? "", m.kind ?? "marker"]);
});

test("chapters: the chapter list, then Save chapters on the done card above the footer", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "phone";
  if (phone) await page.setViewportSize({ width: 360, height: 640 });
  await openWithChapters(page);

  // More > Chapter list: only the chapters; the switch shows every marker.
  await page.getByTestId("tl-more").click();
  await page.getByTestId("tl-chapter-list").click();
  const list = page.getByTestId("marker-list");
  await expect(list).toHaveAttribute("data-chapters", "true");
  await expect(list.getByTestId("marker-row")).toHaveCount(3);
  await expect(page.getByTestId("marker-filter-chapters")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("marker-filter-all").click();
  await expect(list.getByTestId("marker-row")).toHaveCount(4);
  await page.getByTestId("marker-filter-chapters").click();
  await expect(list.getByTestId("marker-row")).toHaveCount(3);
  for (const b of await list.locator("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(phone ? 43.5 : 31.5); // 44 px on touch, 32 px rows with a mouse (V-11)
  if (process.env.CH_SHOTS) await page.screenshot({ path: `${process.env.CH_SHOTS}/chapter-list-${phone ? "360x640" : "1280x800"}.png` });
  // Rename a chapter's title in place.
  await list.getByTestId("marker-rename").first().click();
  await page.getByTestId("marker-list-input").fill("Intro");
  await page.keyboard.press("Enter");
  await expect.poll(() => markersOf(page)).toContainEqual(["Intro", "chapter"]);
  await expect(list.getByTestId("marker-row").first()).toContainText("Intro");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  // Export (the default format), then the done card.
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  const group = page.getByTestId("export-chapters");
  await expect(group).toContainText("Chapters in the video: 3");
  await expect(group).not.toContainText("first chapter starts at 00:00"); // its marker is at 0.1 s: under a second, nothing to say
  await expect(group).toContainText("Video sites need 3 or more, each at least 10 s long"); // these are shorter than 10 s
  // The chapter buttons sit fully above the sticky footer without scrolling (the done card rule of W2A-1 / B-11), at 360x640 and 1280x800.
  const ids = ["export-chapters-vtt", "export-chapters-txt", "export-chapters-copy"];
  if (process.env.CH_SHOTS) await page.screenshot({ path: `${process.env.CH_SHOTS}/export-done-${phone ? "360x640" : "1280x800"}.png` });
  expect(await aboveFooter(page, ids)).toEqual([]);
  for (const id of ids) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(phone ? 43.5 : 35.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const [txt] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-chapters-txt").click()]);
  expect(txt.suggestedFilename()).toMatch(/\.chapters\.txt$/);
  expect(readFileSync((await txt.path())!, "utf8")).toBe("00:00 Intro\n00:00 Middle\n00:00 End\n");
  const [vtt] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-chapters-vtt").click()]);
  expect(vtt.suggestedFilename()).toMatch(/\.chapters\.vtt$/);
  const vttText = readFileSync((await vtt.path())!, "utf8");
  expect(vttText).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:00\.400\nIntro\n/);
  await expect(page.getByTestId("export-chapters-note")).toContainText("downloaded");

  const [video] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const bytes = new Uint8Array(readFileSync((await video.path())!));
  const read = video.suggestedFilename().endsWith(".mp4") ? mp4Chapters(bytes) : matroskaChapters(bytes);
  expect(read).toEqual([{ startUs: 0, title: "Intro" }, { startUs: 400_000, title: "Middle" }, { startUs: 700_000, title: "End" }]);
});

test("chapters: keyboard path to the chapter list and Save chapters", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop keyboard journey");
  test.setTimeout(180_000);
  await openWithChapters(page);
  await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press("Alt+M"); // the marker list, focus on its first row
  const list = page.getByTestId("marker-list");
  await expect(list).toBeVisible();
  await expect(list.getByTestId("marker-row")).toHaveCount(4);
  await page.keyboard.press("Shift+Tab"); // back from the first row to the switch
  await expect(page.getByTestId("marker-filter-chapters")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(list.getByTestId("marker-row")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  await page.getByTestId("export-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-go")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("export-go").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  const txt = page.getByTestId("export-chapters-txt");
  for (let i = 0; i < 25 && !(await txt.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(txt).toBeFocused();
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(download.suggestedFilename()).toMatch(/\.chapters\.txt$/);
});

/**
 * M3 FP-6: a 9:16 project with subtitles and chapters (the journey's done card holds the most: the sound note, Save .srt / .vtt, then the chapter
 * buttons): every button of both groups sits fully above the sticky footer, without a scroll, on 360x640, 390x844, iPhone 13 (390x664) and 320x568.
 */
for (const size of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 390, height: 664 }, { width: 320, height: 568 }] as const) {
  test(`done card ${size.width}x${size.height}: subtitles and chapters both above the footer on a 9:16 project`, async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "phone sizes");
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    await openWithChapters(page);
    await page.evaluate(async () => {
      const w = window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown>; getState(): { project: { sequences: { id: string }[] } } } };
      const seq = w.__overcutStore.getState().project.sequences[0]!.id;
      await w.__overcutStore.apply([{ op: "set_canvas", sequence: seq, frame_rate: { num: 30, den: 1 }, resolution: { width: 360, height: 640 }, size_fixed: true, rate_fixed: false }]);
    });
    const SRT = "1\n00:00:00,000 --> 00:00:00,800\nHello\n";
    await page.getByTestId("media-input").setInputFiles({ name: "words.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT, "utf8") });
    await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 10_000 });
    await page.keyboard.press("Escape");
    await page.getByTestId("export-open").click();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("export-chapters")).toBeVisible();
    const ids = ["export-sidecar-srt", "export-sidecar-vtt", "export-chapters-vtt", "export-chapters-txt", "export-chapters-copy", "export-save"];
    if (process.env.CH_SHOTS) await page.screenshot({ path: `${process.env.CH_SHOTS}/export-done-subs-chapters-${size.width}x${size.height}.png` });
    expect(await aboveFooter(page, ids.slice(0, -1))).toEqual([]);
    for (const id of ids) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(43.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}
