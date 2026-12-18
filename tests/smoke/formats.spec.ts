import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * The format support matrix (M2.1 T1-08, docs/features/media-io.md): one step per matrix row this headless Chromium can exercise, with tiny
 * fixtures (tests/fixtures/formats/make.sh). Rows that open here import as cards with their codec; refused rows say what the file is in plain
 * words and what to do (R-06), with the engine's own words behind Details. This Chromium decodes H.264, VP9, AV1, Opus and AAC, not HEVC.
 * Needs a build with the engine.
 */
const CRATE = (n: string) => resolve("crates/media/tests/fixtures", n);
const FMT = (n: string) => resolve("tests/fixtures/formats", n);

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overcut.binView", "list")); });

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await openBin(page);
}
/** The Media sheet on a phone closes after an import that reached the timeline: open it again to read the cards. */
async function openBin(page: Page) {
  if (!phone(page) || (await page.getByTestId("media-input").locator("xpath=..").isVisible().catch(() => false) && (await page.getByTestId("bin-item").count()) > 0)) return;
  const media = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" });
  if ((await media.getAttribute("aria-pressed")) !== "true" && (await media.getAttribute("aria-expanded")) !== "true") await media.click();
}
const card = (page: Page, name: string) => page.getByTestId("bin-item").filter({ hasText: name });

/** [file, what the card says about it]: rows that open in this Chromium. */
const OPENS: [string, string, RegExp][] = [
  ["MP4, H.264 + AAC", CRATE("h264_aac.mp4"), /H\.264 \+ AAC/],
  ["MOV, H.264 + AAC", CRATE("h264_aac.mov"), /H\.264 \+ AAC/],
  ["WebM, VP9 + Opus", CRATE("vp9_opus.webm"), /VP9 \+ OPUS/i],
  ["MKV, VP9 + Opus", FMT("vp9_opus.mkv"), /VP9 \+ OPUS/i],
  ["MKV, H.264 + AAC", FMT("h264_aac.mkv"), /H\.264 \+ AAC/],
  ["MP4, AV1", FMT("av1.mp4"), /AV1/],
  ["M4A, AAC", FMT("audio.m4a"), /AAC/],
  ["MP3", CRATE("tone.mp3"), /MP3/i],
  ["WAV", CRATE("tone.wav"), /PCM|WAV/i],
  ["Ogg Opus (a WhatsApp voice note)", FMT("sound.ogg"), /OPUS/i],
  ["Ogg Opus at a music rate (packets split across pages)", FMT("sound-split.ogg"), /OPUS/i],
  ["JPG", CRATE("still_blue_portrait.jpg"), /JPG/],
  ["PNG", CRATE("still_red.png"), /PNG/],
  ["WebP", FMT("still.webp"), /WEBP/i],
  ["BMP", FMT("still.bmp"), /BMP/],
  ["AVIF", FMT("still.avif"), /AVIF/],
  ["GIF (animated, as a still)", FMT("anim.gif"), /GIF/],
];

/** Rows refused here: the headline names the format, the next step says what to do. */
const REFUSED: [string, string, string][] = [
  ["H.265 (HEVC) in MP4", FMT("hevc.mp4"), "This video uses H.265 (HEVC), which this browser can't play. Open it in Chrome on Windows, Mac or Android, or convert it to H.264 (MP4)."],
  ["ProRes 422 HQ in MOV", FMT("prores_hq.mov"), "This video uses ProRes 422 HQ, which this browser can't play. Open it in the OverCut desktop app, or convert it to H.264 (MP4)."],
  ["HEIC photo", FMT("photo.heic"), "This picture is HEIC, which this browser can't open. Open it in Safari, or convert it to JPG or PNG."],
  ["SVG drawing", FMT("drawing.svg"), "OverCut can't open SVG files yet. Convert it to PNG, then import that."],
  ["AVI", FMT("clip.avi"), "OverCut can't open AVI files yet. Convert it to H.264 (MP4), then import that."],
  ["FLAC file", FMT("sound.flac"), "OverCut can't open FLAC files yet. Convert it to AAC (M4A) or WAV, then import that."],
  ["Ogg Vorbis file", FMT("sound-vorbis.ogg"), "OverCut can't open Ogg Vorbis files yet. Convert it to AAC (M4A) or WAV, then import that."],
];

test("matrix rows that open in this browser import as cards with their codec; an animated GIF says it comes in as a still", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(OPENS.map(([, f]) => f));
  await expect(page.locator("[data-announcer=polite], [data-testid=toast]").filter({ hasText: "anim.gif is an animated GIF. It comes in as a still picture (its first frame)." }).first()).toBeAttached({ timeout: 30_000 });
  await openBin(page);
  await expect(page.getByTestId("bin-item")).toHaveCount(OPENS.length, { timeout: 30_000 });
  for (const [row, f, codec] of OPENS) {
    await test.step(row, async () => {
      const c = card(page, f.split("/").pop()!);
      await expect(c).toContainText(codec, { timeout: 30_000 });
      await expect(c.getByTestId("bin-error")).toHaveCount(0);
    });
  }
  await expect(page.getByTestId("bin-error")).toHaveCount(0);
});

test("FF-1: an H.264 video with a Dolby AC-3 sound imports muted, plays, and the note names the sound's codec", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (process.env.FORMAT_SHOTS) await page.setViewportSize(info.project.name === "phone" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/?e2e=bare"); // the test hooks, to read the project
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await openBin(page);
  await page.getByTestId("media-input").setInputFiles(FMT("h264_ac3.mp4"));
  const note = page.locator("[data-announcer=polite], [data-testid=toast]").filter({ hasText: "h264_ac3.mp4 came in without sound: its sound (Dolby Digital (AC-3)) can't play in this browser." }).first();
  await expect(note).toBeAttached({ timeout: 30_000 });
  if (process.env.FORMAT_SHOTS) await page.screenshot({ path: `${process.env.FORMAT_SHOTS}/ac3-note-${info.project.name}.png` });
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 }); // on the timeline: the picture only, no sound clip
  const tracks = await page.evaluate(async () => {
    type P = { media: { has_audio?: boolean; hasAudio?: boolean }[]; sequences: { tracks: { kind: string; clips: unknown[] }[] }[] };
    const p = (await (window as unknown as { __overcut: { session: { editing: { project(): Promise<P> } } } }).__overcut.session.editing.project());
    return p.sequences[0]!.tracks.filter((t) => t.clips.length > 0).map((t) => t.kind);
  });
  expect(tracks).toEqual(["video"]); // muted: no sound clip was made
  await openBin(page);
  const c = card(page, "h264_ac3.mp4");
  await expect(c).toContainText(/H\.264 \+ AC-3 \(muted\)/, { timeout: 30_000 });
  await expect(c.getByTestId("bin-error")).toHaveCount(0);
  // It plays: the playhead moves.
  if (phone(page)) await page.keyboard.press("Escape");
  const play = page.getByTestId("panel-preview").getByRole("button", { name: "Play", exact: true });
  await play.click();
  const slider = page.getByRole("slider", { name: "Playhead position" });
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow")), { timeout: 10_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("matrix rows this browser refuses name the format in plain words and say what to do; the engine's words stay in Details", async ({ page }) => {
  test.setTimeout(90_000);
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(REFUSED.map(([, f]) => f));
  await expect(page.getByTestId("bin-error")).toHaveCount(REFUSED.length, { timeout: 30_000 });
  for (const [row, f, sentence] of REFUSED) {
    await test.step(row, async () => {
      const c = card(page, f.split("/").pop()!);
      await expect(c.locator(".bin-error-text")).toHaveText(sentence);
      expect(await c.locator(".bin-error-text").evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true); // never clipped (R-06)
      await expect(c).not.toContainText(/damaged|isn't supported yet/);
    });
  }
  const prores = card(page, "prores_hq.mov");
  await prores.locator("summary").click();
  await expect(prores.locator("details")).toContainText("(apch)"); // the fourcc is for Details, never the headline
  await expect(prores.locator("details")).toContainText("ProRes 422 HQ video (apch)"); // FF-5: Details name it too; the bare code only in brackets
  await expect(prores.locator("details")).not.toContainText(/decode apch|supports apch/);
  // ADR 0019: "Send report" on the card sends the real error (no file name) only when tapped; the endpoint is faked here.
  const posted: string[] = [];
  await page.route("**/api/report", async (r) => { posted.push(r.request().postData() ?? ""); await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, stored: "issue", issue: 7 }) }); });
  expect(posted).toEqual([]);
  await prores.getByTestId("bin-report-send").click();
  await expect(prores.getByTestId("bin-report-sent")).toContainText("Sent as report 7");
  const sent = JSON.parse(posted[0]!) as { v: number; report: string };
  const rep = JSON.parse(sent.report) as { source: string; error: { message: string }; detail: string };
  expect(rep.source).toBe("import");
  expect(rep.detail).toContain("MOV");
  expect(sent.report).not.toContain("prores_hq");
  await expect(page.locator("[data-announcer=polite]")).toContainText(/can't (play|open)|can't open/);
  if (phone(page)) {
    // The phone's refusal note keeps the whole sentence: what the file is and what to do (R-06), never cut off.
    const li = page.getByTestId("refusal-note").locator("li").filter({ hasText: "ProRes 422 HQ" });
    await expect(li).toContainText("Open it in the OverCut desktop app, or convert it to H.264 (MP4).");
    expect(await li.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  }
  await expect(page.locator("#tl-summary")).toContainText("0 clips");
});
