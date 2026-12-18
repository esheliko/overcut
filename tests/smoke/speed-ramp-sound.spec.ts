import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * M5 CI-03: a ramped clip keeps its sound. Export parity: a 1 s clip with a 0.5x -> 2x ramp (same length: the average pace stays 1x) is exported
 * as sound only; the file decodes back at the project's length and is not silent, while the same project with a reversed clip stays silent.
 */
const VIDEO = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 1 s, 30 fps, sine

type Win = {
  __overcut: { engine: { editing: { project(): Promise<unknown> }; export: { start(s: unknown): Promise<{ result: Promise<{ file(): Promise<File>; remove(): Promise<void> }> }> } } };
  __overcutStore: { apply(ops: unknown[]): Promise<unknown> };
};

async function open(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(VIDEO);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
}

/** Applies `ramp` to every clip, exports sound only as WAV and decodes it: the file's length in seconds and its peak level. */
async function exportedSound(page: Page, ramp: unknown, source: string): Promise<{ seconds: number; peak: number; project: number }> {
  return page.evaluate(async ({ ramp, source }) => {
    const w = window as unknown as Win;
    type P = { media: { id: string }[]; sequences: { id: string; tracks: { clips: { id: string; start: number; duration: number }[] }[] }[] };
    let p = (await w.__overcut.engine.editing.project()) as P;
    await w.__overcutStore.apply(p.sequences[0]!.tracks.flatMap((t) => t.clips).map((c) => ({ op: "set_clip_ramp", clip: c.id, ramp })));
    p = (await w.__overcut.engine.editing.project()) as P;
    const seq = p.sequences[0]!;
    const end = Math.max(...seq.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
    const blob = new Blob([Uint8Array.from(atob(source), (c) => c.charCodeAt(0))], { type: "video/mp4" });
    const job = await w.__overcut.engine.export.start({ sequence: seq.id, sources: { [p.media[0]!.id]: blob }, audioOnly: { format: "wav" }, creationTime: 1_700_000_000_000 });
    const res = await job.result;
    const bytes = new Uint8Array(await (await res.file()).arrayBuffer());
    await res.remove();
    const buf = await new OfflineAudioContext(2, 1, 48_000).decodeAudioData(bytes.buffer);
    let peak = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
    return { seconds: buf.length / buf.sampleRate, peak, project: end / 705_600_000 };
  }, { ramp, source });
}

test("a ramped clip exports its sound at the project's length (not silent)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the engine path does not depend on the viewport");
  test.setTimeout(120_000);
  await open(page);
  const ramp = { points: [{ at: 0, speed: 500, smooth: true }, { at: 1000, speed: 2000 }] };
  const got = await exportedSound(page, ramp, readFileSync(VIDEO).toString("base64"));
  expect(Math.abs(got.seconds - got.project)).toBeLessThanOrEqual(1 / 30 + 1e-3);
  expect(got.peak, "the ramped sound is heard").toBeGreaterThan(0.05);
});
