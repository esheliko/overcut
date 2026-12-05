import assert from "node:assert/strict";
import test from "node:test";
import { codecName } from "@app/engine-client";
import { unsupported } from "../../packages/engine-client/src/decode/errors";
import en from "../../apps/web/src/i18n/en";
import { createTranslator } from "../../apps/web/src/i18n/core";
import { FormatRefusal, explainFailure, looksDamaged } from "../../apps/web/src/media/formats";
import { overrunLabel } from "../../apps/web/src/timeline/fitMusic";

// M3 carried items (docs/m3/LEDGER.md C-11: FF-2, FF-5).

test("FF-2: a file named like a container every platform opens is damaged, not unsupported; the message says what to do", () => {
  for (const ext of ["MP4", "mov", "WebM", "MKV", "M4A", "MP3", "WAV", "M4V"]) assert.equal(looksDamaged(ext), true, ext);
  for (const ext of ["AVI", "TS", "FLAC", "JPG", "GIF", "", "?"]) assert.equal(looksDamaged(ext), false, ext);
  const { t } = createTranslator("en", en);
  const text = t("media.err.damaged", { name: "garbage.mp4" });
  assert.match(text, /garbage\.mp4/);
  assert.match(text, /looks damaged/);
  assert.match(text, /Download or export it again/);
  assert.doesNotMatch(text, /isn't supported|a MP4/);
});

test("FF-5: Details name the codec (ProRes 422 HQ), the bracketed code stays for whoever needs it", () => {
  assert.equal(codecName("apch"), "ProRes 422 HQ");
  assert.equal(codecName("AP4H"), "ProRes 4444");
  assert.equal(codecName("hvc1.1.6.L120.90"), "H.265 (HEVC)");
  assert.equal(codecName("zzzz"), "zzzz", "an unknown code stays as it is");
  const msg = unsupported("video", "apch").message;
  assert.match(msg, /cannot decode ProRes 422 HQ video \(apch\)/);
  assert.match(msg, /supports ProRes 422 HQ\./);
  const e = explainFailure(unsupported("video", "apch"), new Uint8Array(16), "a.mov", "chromium");
  assert.ok(e instanceof FormatRefusal);
  assert.doesNotMatch(e.technical, /decode apch|supports apch/);
});

test("C-04: the 'sound runs past the video' offer never says 0 s", () => {
  assert.equal(overrunLabel(0.05), "0.1");
  assert.equal(overrunLabel(0.016), "0.1");
  assert.equal(overrunLabel(0.3), "0.3");
  assert.equal(overrunLabel(2.04), "2.1");
  assert.equal(overrunLabel(9.9), "9.9");
  assert.equal(overrunLabel(12.4), "12");
  assert.equal(overrunLabel(29.6), "30");
});
