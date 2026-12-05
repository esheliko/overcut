import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
// @ts-expect-error -- plain .mjs perf tooling, no types
import { normalize as normalizeS6, wer as werS6 } from "../perf/s6-stt.mjs";
import { CAP, PUBLISHED_WER, capReport, clipUrl, judgeCap, normalize, wer, werBar, type CapRun } from "../../apps/web/src/diagnostics/cap";
import clips from "../../apps/web/src/diagnostics/cap-clips.json";

/** M3 T1-11 CAP (docs/features/diagnostics.md "Captions check"): the in-app check scores like S6, judges like the exit bar, and its clips are the committed fixtures. */

test("WER and normaliser are S6's (in-app numbers compare with docs/m3/s6-stt.md)", () => {
  for (const s of ["Mr. Smith paid $1,850 in 1850 -- St. Paul's", "It's 21 o'clock, isn't it? 'Yes' they said", "HE HOPED THERE WOULD BE STEW"]) assert.deepEqual(normalize(s), normalizeS6(s));
  const ref = clips.full.text;
  const hyp = ref.replace(/\bSTEW\b/, "STEAK").replace(/\bTHE\b/, "");
  assert.deepEqual(wer(ref, hyp), werS6(ref, hyp));
  assert.equal(wer(ref, ref).wer, 0);
  assert.equal(ref.split(" ").length, 1477); // S6: 1477 reference words (normalised: S6 splits a few, same count as its own function)
  assert.equal(wer(ref, ref).refWords, werS6(ref, ref).refWords);
});

test("the CAP bars: published WER + 10 %, 10 min in under 3 min, judged only on the 10 min clip", () => {
  assert.equal(werBar("whisper-tiny_timestamped"), 8.25);
  assert.equal(werBar("whisper-base_timestamped"), 5.5);
  assert.equal(werBar("nope"), null);
  assert.equal(CAP.maxWallSeconds, 180);
  const run: CapRun = { model: "whisper-tiny_timestamped", audioSeconds: 600.1, wallSeconds: 130, loadSeconds: 3, speechSeconds: 120, rtf: 0.2, werPct: 6.3, refWords: 1477, backend: "onnxruntime-web", threads: 4, clip: "full" };
  assert.deepEqual(judgeCap(run), { verdict: "pass", time: "pass", wer: "pass", werBar: 8.25 });
  assert.equal(judgeCap({ ...run, wallSeconds: 180 }).verdict, "fail");
  assert.equal(judgeCap({ ...run, werPct: 8.3 }).verdict, "fail");
  assert.deepEqual(judgeCap({ ...run, clip: "ci", wallSeconds: 999 }), { verdict: "info", time: "none", wer: "pass", werBar: 8.25 });
  assert.deepEqual(judgeCap({ ...run, clip: "own", werPct: null }), { verdict: "info", time: "none", wer: "none", werBar: 8.25 });
  const line = JSON.parse(capReport(run, { ua: "UA", cores: 8, memoryGb: 8, crossOriginIsolated: true, webgpu: false }, { name: "overcut", version: "0.1.0" }));
  assert.equal(line.overcut_device_report, 1);
  assert.deepEqual(line.tests.cap, { verdict: "pass", clip: "full", model: "whisper-tiny_timestamped", runtime: "onnxruntime-web wasm x4", audio_s: 600.1, wall_s: 130, load_s: 3, speech_s: 120, rtf: 0.2, wer_pct: 6.3, wer_bar_pct: 8.25, ref_words: 1477, max_wall_s: 180 });
  assert.equal(line.device.cores, 8);
  assert.ok(Object.keys(PUBLISHED_WER).every((k) => k.startsWith("whisper-")));
});

test("the pinned clips are the committed fixtures (size and SHA-256), fetched from the repository", () => {
  for (const c of [clips.ci, clips.full]) {
    const bytes = readFileSync(`tests/fixtures/speech/${c.file}`);
    assert.equal(bytes.length, c.bytes, c.file);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), c.sha256, c.file);
    assert.match(clipUrl(c), /^https:\/\/raw\.githubusercontent\.com\/esheliko\/overcut\/main\/tests\/fixtures\/speech\//);
  }
  assert.ok(clips.full.seconds >= 600 && clips.full.seconds < 601);
  assert.equal(clips.full.utterances, 64); // S6: 64 utterances, 40 speakers
  assert.equal(clips.full.speakers, 40);
  assert.ok(clips.ci.seconds >= 60 && clips.ci.seconds < 62);
});
