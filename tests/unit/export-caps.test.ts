import assert from "node:assert/strict";
import type { ExportFormatOption } from "../../packages/engine-client/src/export/options";
import test from "node:test";
import { estimateLabel, fitsCap, formatRange, noWhatsappSound, presetChoice, presetHint, refitVideoBps, smallerSize, REFIT_MARGIN, type Source } from "../../apps/web/src/export/model";

const src = { width: 1080, height: 1920, fps: 30, seconds: 60, name: "t" } as Source;
const aac = { id: "mp4-h264", container: "mp4", videoCodec: "h264", audioCodec: "aac", warnings: [] } as ExportFormatOption;
const opus: ExportFormatOption = { ...aac, audioCodec: "opus" };

test("M5F-1: refit scales the picture's share so the file lands under the cap", () => {
  const cap = 16_000_000;
  const audio = 192_000;
  const sec = 60;
  const videoBps = 1_900_000;
  const fixed = (audio * sec) / 8 + 16_000;
  const actual = 17_200_000; // measured: +35 % over the ask
  const next = refitVideoBps(videoBps, actual, cap, audio, sec);
  assert.ok(next < videoBps);
  // if the encoder overshoots by the same ratio again, the file still fits
  const predicted = fixed + (actual - fixed) * (next / videoBps);
  assert.ok(predicted <= cap * REFIT_MARGIN + 1, `${predicted}`);
  assert.ok(predicted < cap);
});

test("M5F-1: refit never goes under the floor and shrink asks for less", () => {
  assert.equal(refitVideoBps(150_000, 90_000_000, 1_000_000, 192_000, 60), 100_000);
  const a = refitVideoBps(2_000_000, 12_000_000, 10_000_000, 192_000, 60);
  assert.ok(refitVideoBps(2_000_000, 12_000_000, 10_000_000, 192_000, 60, 0.75) < a);
  assert.equal(refitVideoBps(2_000_000, 100, 10_000_000, 192_000, 60), 2_000_000); // nothing measured: unchanged
});

test("M5F-1: fitsCap and the next size down", () => {
  assert.equal(fitsCap(16_000_000, 16_000_000), true);
  assert.equal(fitsCap(16_000_001, 16_000_000), false);
  assert.equal(fitsCap(5e9, undefined), true);
  assert.deepEqual(smallerSize(1280, 720), { width: 960, height: 540 });
  assert.equal(smallerSize(426, 240), null);
});

test("M5F-1: an uncapped estimate is a range, a capped one a single figure", () => {
  const original = presetChoice("original", src);
  assert.match(estimateLabel(original, src, aac), /–/);
  const wa = presetChoice("whatsapp", src);
  assert.doesNotMatch(estimateLabel(wa, src, aac), /–/);
  assert.equal(formatRange(12_700_000, 17_200_000), "12.7–17.2 MB");
});

test("M5F-2: WhatsApp is not a fit without AAC", () => {
  assert.equal(noWhatsappSound("whatsapp", opus), true);
  assert.equal(noWhatsappSound("whatsapp", aac), false);
  assert.equal(noWhatsappSound("discord", opus), false);
  assert.equal(presetHint("whatsapp", src, "en", opus).key, "export.preset.whatsapp.noAac");
  assert.equal(presetHint("whatsapp", src, "en", aac).key, "export.preset.capped.hint");
});
