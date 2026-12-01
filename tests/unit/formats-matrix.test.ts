import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { MediaDecodeError } from "@app/engine-client";
import en from "../../apps/web/src/i18n/en";
import { createTranslator } from "../../apps/web/src/i18n/core";
import {
  FORMAT_MATRIX, FormatRefusal, IMPORT_FORMATS, PLATFORMS, codecDisplayName, codecInMessage, codecRow, explainFailure, gifIsAnimated, platformOf, refusalText, sniffFormat,
  type Platform,
} from "../../apps/web/src/media/formats";
import { classify } from "../../apps/web/src/media/plan";

/** The support matrix (docs/features/media-io.md, ADR 0004): one case per row, so a row added without a test fails here. */
const { t } = createTranslator("en", en);
const bytes = (...parts: (string | number[])[]): Uint8Array => {
  const out: number[] = [];
  for (const p of parts) out.push(...(typeof p === "string" ? Array.from(p, (c) => c.charCodeAt(0)) : p));
  while (out.length < 400) out.push(0);
  return new Uint8Array(out);
};
const ts = (): Uint8Array => { const b = bytes(); b[0] = 0x47; b[188] = 0x47; return b; };

/** How each row is recognised: by its first bytes (containers, pictures) or by the codec string the demuxer reports. */
const CASES: Record<string, { head?: Uint8Array; codec?: string; name?: string }> = {
  mp4: { head: bytes([0, 0, 0, 0x18], "ftypisom") },
  mov: { head: bytes([0, 0, 0, 0x14], "ftypqt  ") },
  webm: { head: bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], "webm") },
  mkv: { head: bytes([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x82, 0x88], "matroska") },
  m4a: { head: bytes([0, 0, 0, 0x18], "ftypM4A ") },
  mp3: { head: bytes("ID3", [4, 0]) },
  wav: { head: bytes("RIFF", [0, 0, 0, 0], "WAVEfmt ") },
  avi: { head: bytes("RIFF", [0, 0, 0, 0], "AVI LIST") },
  mpegts: { head: ts() },
  mpegps: { head: bytes([0, 0, 1, 0xba]) },
  asf: { head: bytes([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11]) },
  flv: { head: bytes("FLV", [1]) },
  ogg: { head: bytes("OggS") },
  flac: { head: bytes("fLaC") },
  aiff: { head: bytes("FORM", [0, 0, 0, 0], "AIFF") },
  h264: { codec: "avc1.64001f" },
  hevc: { codec: "hvc1.1.6.L120.90" },
  vp9: { codec: "vp09.00.10.08" },
  vp8: { codec: "vp8" },
  av1: { codec: "av01.0.04M.08" },
  prores: { codec: "apch" },
  dnxhd: { codec: "avdn" },
  mpeg4: { codec: "mp4v" },
  mjpeg: { codec: "mjpa" },
  dv: { codec: "dvcp" },
  aac: { codec: "mp4a.40.2" },
  opus: { codec: "opus" },
  mp3codec: { codec: "mp3" },
  pcm: { codec: "pcm-s16" },
  vorbis: { codec: "vorbis" },
  flaccodec: { codec: "flac" },
  ac3: { codec: "ac-3" },
  eac3: { codec: "ec-3" },
  alac: { codec: "alac" },
  jpeg: { head: bytes([0xff, 0xd8, 0xff, 0xe0]) },
  png: { head: bytes([0x89], "PNG\r\n") },
  webp: { head: bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ") },
  bmp: { head: bytes("BM") },
  gif: { head: bytes("GIF89a") },
  avif: { head: bytes([0, 0, 0, 0x1c], "ftypavif") },
  heic: { head: bytes([0, 0, 0, 0x18], "ftypheic") },
  tiff: { head: bytes("II*", [0]) },
  svg: { head: bytes('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg">') },
};

const fail = (codec: string | undefined, kind: "video" | "audio") =>
  codec ? new MediaDecodeError("unsupported", `This device cannot decode ${codec} ${kind} (${codec}). Convert the file to H.264/AAC.`) : new MediaDecodeError("unsupported", "This is not a video or audio format OverCut can read.");

test("every matrix row has a case, every row is recognised, and ids are unique", () => {
  assert.equal(new Set(FORMAT_MATRIX.map((r) => r.id)).size, FORMAT_MATRIX.length);
  assert.deepEqual(FORMAT_MATRIX.map((r) => r.id).filter((id) => !CASES[id]), []);
  for (const r of FORMAT_MATRIX) {
    const c = CASES[r.id]!;
    const got = c.codec ? codecRow(c.codec) : sniffFormat(c.head!, c.name);
    assert.equal(got?.id, r.id, `row ${r.id}`);
  }
});

test("every row on every platform: refused where the matrix says no or 'depends on the device', with its name in the sentence; never where it works", () => {
  for (const r of FORMAT_MATRIX) {
    const c = CASES[r.id]!;
    const kind = r.kind === "audio" ? "audio" : "video";
    for (const p of PLATFORMS) {
      const cell = r.support[p];
      const e = fail(c.codec, kind);
      const out = explainFailure(e, c.head ?? new Uint8Array(0), c.name ?? "file", p);
      if (c.codec) {
        // The engine refused a named codec: always explained (a codec the matrix marks "yes" can still be missing on an odd device).
        assert.ok(out instanceof FormatRefusal, `${r.id} on ${p}`);
      } else if (cell === "yes" || cell === "still") {
        assert.equal(out, e, `${r.id} works on ${p}: a failure there is a damaged file, not a format refusal`);
        continue;
      } else {
        assert.ok(out instanceof FormatRefusal, `${r.id} on ${p} (${cell})`);
      }
      const ref = (out as FormatRefusal).refusal;
      const text = refusalText(ref, t);
      assert.ok(text.includes(ref.what), `${r.id} on ${p}: ${text}`);
      assert.doesNotMatch(text, /damaged|isn't supported yet|\{|\}/, `${r.id} on ${p}: ${text}`);
      assert.equal((out as FormatRefusal).technical, e.message, "the engine's words stay for Details");
      if (ref.where === `formats.where.${p}`) assert.equal(`${p}:${cell}`, "chromium:device", "'open it in <this browser>' only for Chrome on other systems");
    }
  }
});

test("the owner's cases, word for word (audit FMT-1/2)", () => {
  const hevc = explainFailure(new MediaDecodeError("unsupported", "This device cannot decode H.265 (HEVC) video (hvc1.1.6.L120.90). Convert the file to H.264/AAC, or open it on a device that supports H.265 (HEVC)."), new Uint8Array(0), "hevc.mp4", "chromium") as FormatRefusal;
  assert.equal(refusalText(hevc.refusal, t), "This video uses H.265 (HEVC), which this browser can't play. Open it in Chrome on Windows, Mac or Android, or convert it to H.264 (MP4).");
  assert.match(hevc.technical, /hvc1\.1\.6\.L120\.90/, "the codec string stays in Details");
  const prores = explainFailure(new MediaDecodeError("unsupported", "This device cannot decode apch video (apch). Convert the file to H.264/AAC."), new Uint8Array(0), "prores.mov", "chromium") as FormatRefusal;
  assert.equal(refusalText(prores.refusal, t), "This video uses ProRes 422 HQ, which this browser can't play. Open it in the OverCut desktop app, or convert it to H.264 (MP4).");
  assert.equal(refusalText((explainFailure(fail("apch", "video"), new Uint8Array(0), "p.mov", "desktop") as FormatRefusal).refusal, t), "This video uses ProRes 422 HQ, which this computer can't play. Convert it to H.264 (MP4), then import that.");
  const heic = explainFailure(new MediaDecodeError("unsupported", "This browser cannot open HEIC images."), CASES.heic!.head!, "IMG_1.HEIC", "chromium") as FormatRefusal;
  assert.equal(refusalText(heic.refusal, t), "This picture is HEIC, which this browser can't open. Open it in Safari, or convert it to JPG or PNG.");
  const avi = explainFailure(fail(undefined, "video"), CASES.avi!.head!, "old.avi", "safari") as FormatRefusal;
  assert.equal(refusalText(avi.refusal, t), "OverCut can't open AVI files yet. Convert it to H.264 (MP4), then import that.");
  const svg = explainFailure(fail(undefined, "video"), CASES.svg!.head!, "logo.svg", "chromium") as FormatRefusal;
  assert.equal(refusalText(svg.refusal, t), "OverCut can't open SVG files yet. Convert it to PNG, then import that.");
  const hevcSafariOld = explainFailure(fail("hvc1.2.4.L153.B0", "video"), new Uint8Array(0), "x.mov", "firefox") as FormatRefusal;
  assert.match(refusalText(hevcSafariOld.refusal, t), /Open it in Chrome on Windows, Mac or Android/);
  const unknown = explainFailure(fail("cvid", "video"), new Uint8Array(0), "x.mov", "chromium") as FormatRefusal;
  assert.equal(refusalText(unknown.refusal, t), "This video uses cvid, which this browser can't play. Convert it to H.264 (MP4), then import that.");
  const sound = explainFailure(fail("ac-3", "audio"), new Uint8Array(0), "x.mp4", "chromium") as FormatRefusal;
  assert.equal(refusalText(sound.refusal, t), "The sound in this file uses Dolby Digital (AC-3), which this browser can't play. Open it in the OverCut desktop app, or convert it to AAC (M4A) or WAV.");
});

test("what is left alone: damaged files of working formats, cancelled and I/O errors", () => {
  const cancelled = new MediaDecodeError("cancelled", "superseded");
  assert.equal(explainFailure(cancelled, CASES.avi!.head!, "a.avi", "chromium"), cancelled);
  const io = new MediaDecodeError("io", "read failed");
  assert.equal(explainFailure(io, CASES.avi!.head!, "a.avi", "chromium"), io);
  const broken = new MediaDecodeError("invalid", "moov box is cut short");
  assert.equal(explainFailure(broken, CASES.mp4!.head!, "a.mp4", "chromium"), broken);
  assert.equal(explainFailure(broken, new Uint8Array(16), "a.bin", "chromium"), broken, "unknown bytes: no guess");
  const plain = new Error("boom");
  assert.equal(explainFailure(plain, CASES.avi!.head!, "a.avi", "chromium"), plain);
});

test("codec names: ProRes flavours by fourcc, WebCodecs strings in plain words, the engine's message parsed", () => {
  assert.deepEqual(["apco", "apcs", "apcn", "apch", "ap4h", "ap4x"].map(codecDisplayName), ["ProRes 422 Proxy", "ProRes 422 LT", "ProRes 422", "ProRes 422 HQ", "ProRes 4444", "ProRes 4444 XQ"]);
  assert.equal(codecDisplayName("hev1.1.6.L93.B0"), "H.265 (HEVC)");
  assert.equal(codecDisplayName("dvh1.05.06"), "H.265 (HEVC)");
  assert.equal(codecDisplayName("zzzz"), "zzzz");
  assert.deepEqual(codecInMessage("This device cannot decode H.265 (HEVC) video (hvc1.1.6.L120.90). Convert"), { kind: "video", codec: "hvc1.1.6.L120.90" });
  assert.deepEqual(codecInMessage("This device cannot decode AAC audio (mp4a.40.2)."), { kind: "audio", codec: "mp4a.40.2" });
  assert.equal(codecInMessage("This device cannot open this kind of picture."), undefined);
});

test("platform from the user agent; the desktop app whatever its webview", () => {
  const cases: [string, Platform][] = [
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "chromium"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0", "chromium"],
    ["Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36", "chromium"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", "safari"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "safari"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "firefox"],
  ];
  for (const [ua, p] of cases) assert.equal(platformOf(ua), p, ua);
  assert.equal(platformOf(cases[3]![0], true), "desktop");
});

test("animated GIF is told apart from a still GIF (block walk, real fixture and hand-made stills)", () => {
  const anim = new Uint8Array(readFileSync(new URL("../fixtures/formats/anim.gif", import.meta.url)));
  assert.equal(gifIsAnimated(anim), true);
  assert.equal(gifIsAnimated(anim.subarray(0, 40)), false, "cut before the second frame: not known to be animated");
  // 1x1 still: header, logical screen (no global table), one image, trailer.
  const still = new Uint8Array([...Array.from("GIF89a", (c) => c.charCodeAt(0)), 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0, 0x3b]);
  assert.equal(gifIsAnimated(still), false);
  assert.equal(gifIsAnimated(new Uint8Array([1, 2, 3])), false);
  for (let n = 0; n < anim.length; n += 97) gifIsAnimated(anim.subarray(0, n)); // never throws on a cut
});

test("every drop-zone chip is a format the matrix says works everywhere (a chip is a promise)", () => {
  const ids: Record<string, string> = { MP4: "mp4", MOV: "mov", WebM: "webm", MKV: "mkv", M4A: "m4a", MP3: "mp3", WAV: "wav", JPG: "jpeg", PNG: "png", WebP: "webp", GIF: "gif" };
  for (const f of IMPORT_FORMATS) {
    const r = FORMAT_MATRIX.find((x) => x.id === ids[f]);
    assert.ok(r, f);
    assert.ok(PLATFORMS.every((p) => r.support[p] === "yes" || r.support[p] === "still"), f);
    assert.notEqual(classify(`clip.${f.toLowerCase()}`, ""), null, f);
  }
});
