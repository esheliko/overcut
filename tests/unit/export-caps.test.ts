import assert from "node:assert/strict";
import type { ExportFormatOption } from "../../packages/engine-client/src/export/options";
import test from "node:test";
import { estimateLabel, fitsCap, formatApprox, formatApproxRange, formatFps, frameRateOf, inOutRange, nextPass, formatRange, noWhatsappSound, presetChoice, presetHint, refitVideoBps, smallerSize, REFIT_MARGIN, type Source } from "../../apps/web/src/export/model";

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
  assert.equal(formatRange(12_700_000, 17_200_000), "12.7–\u206017.2\u00a0MB");
  assert.doesNotMatch(estimateLabel(original, src, aac), /\d\.\d\d/); // M5P-22: no false precision
});

test("M5F-2: WhatsApp is not a fit without AAC", () => {
  assert.equal(noWhatsappSound("whatsapp", opus), true);
  assert.equal(noWhatsappSound("whatsapp", aac), false);
  assert.equal(noWhatsappSound("discord", opus), false);
  assert.equal(presetHint("whatsapp", src, "en", opus).key, "export.preset.whatsapp.noAac");
  assert.equal(presetHint("whatsapp", src, "en", aac).key, "export.preset.capped.hint");
});

test("M5P-10: the next try is sized from the bitrate the measured file was made with, not the first one", () => {
  const audio = 192_000, sec = 33, cap = 10_000_000;
  // first try asked 2.0 Mbps and came out 14.5 MB; the second asked ~1.3 Mbps and came out 12 MB: the third starts from the SECOND pass
  const second = nextPass({ videoBps: 2_000_000, width: 1280, height: 720 }, 14_500_000, cap, audio, sec);
  assert.ok(second.videoBps < 2_000_000 && second.width === 1280, "bitrate down, same size");
  const third = nextPass(second, 12_000_000, cap, audio, sec, { resize: true });
  assert.ok(third.videoBps < second.videoBps, "bitrate lowered again");
  assert.deepEqual([third.width, third.height], [960, 540], "and the size one step down, together");
});

test("M5P-10: Make it smaller never aims above the file it replaces", () => {
  const next = nextPass({ videoBps: 1_300_000, width: 960, height: 540 }, 15_300_000, 10_000_000, 192_000, 33, { resize: true, ceilingBytes: 15_300_000 });
  // aimed under cap and under 90 % of the file shown: a lower bitrate at the lower size than the pass it came from
  assert.ok(next.videoBps < 1_300_000);
  assert.deepEqual([next.width, next.height], [720, 406]);
});

test("M5P-22 / M5P-28: sizes are said without false precision, ranges round outwards", () => {
  assert.equal(formatApprox(8_980_000), "9\u00a0MB");
  assert.equal(formatApprox(1_440_000), "1.4\u00a0MB");
  assert.equal(formatApprox(843_000), "840\u00a0KB");
  assert.equal(formatApproxRange(4_250_000, 6_170_000), "4–\u20607\u00a0MB");
  assert.equal(formatApproxRange(12_700_000, 19_050_000), "12–\u206020\u00a0MB");
  assert.equal(formatApproxRange(1_200_000, 1_700_000), "1.2–\u20601.7\u00a0MB");
  assert.equal(formatApproxRange(1_910_000, 2_870_000), "1.9–\u20602.9\u00a0MB");
  assert.equal(formatApproxRange(420_000, 610_000), "420–\u2060610\u00a0KB");
});

test("M5P-19: broadcast frame rates are exact fractions, and In to Out is output frames", () => {
  assert.deepEqual(frameRateOf(23.976), { num: 24000, den: 1001 });
  assert.deepEqual(frameRateOf(29.97), { num: 30000, den: 1001 });
  assert.deepEqual(frameRateOf(59.94), { num: 60000, den: 1001 });
  assert.deepEqual(frameRateOf(25), { num: 25, den: 1 });
  assert.equal(formatFps(23.976023976), "23.976");
  assert.equal(formatFps(25), "25");
  const withRange = { ...src, fps: 25, range: { start: 2, end: 6.5 } } as Source;
  const part = inOutRange({ width: 1080, height: 1920, fps: null, format: "auto", quality: "high" }, withRange)!;
  assert.deepEqual(part.range, { startFrame: 50, endFrame: 163 });
  assert.equal(part.seconds, 113 / 25);
  assert.equal(inOutRange({ width: 1, height: 1, fps: null, format: "auto", quality: "high" }, src), null);
});
