// UX r17, lane L4 (export and canvas): the pure parts of M2.1-UX-15 (canvas notice) and M2.1-UX-17 (no false alarms).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MediaRef, Project, Sequence } from "@app/engine-client";
import { adoptedNotice } from "../../apps/web/src/canvas";
import { ETA_MIN_FRACTION, TRAILING_GAP_MIN_S, warnGaps } from "../../apps/web/src/export/model";

const seq = (width: number, height: number, size_fixed = false): Sequence =>
  ({ id: "s", name: "Main", frame_rate: { num: 30, den: 1 }, resolution: { width, height }, sample_rate: 48000, tracks: [], size_fixed }) as Sequence;
const media = (name: string, kind: MediaRef["kind"] = "video"): MediaRef => ({ id: name, kind, name, uri: name, duration: 1, hash: null });
const proj = (s: Sequence, m: MediaRef[] = [], id = "p"): Project => ({ id, name: "", schema_version: 1, media: m, sequences: [s] });

test("canvas notice: said when the first picture changes the shape, with the ratio and the clip's name", () => {
  assert.deepEqual(adoptedNotice(proj(seq(1920, 1080)), proj(seq(1080, 1920), [media("portrait.mp4")])), { ratio: "9:16", name: "portrait.mp4" });
  // a sound first, then the picture: the picture is still the first picture
  assert.deepEqual(adoptedNotice(proj(seq(1920, 1080), [media("a.wav", "audio")]), proj(seq(1080, 1080), [media("a.wav", "audio"), media("sq.png", "image")])), { ratio: "1:1", name: "sq.png" });
});

test("canvas notice (audit 2 R1): a photo picked first does not set the canvas, the batch's first video does, and the notice names the video", () => {
  const before = proj(seq(1920, 1080), [media("title.jpg", "image")]); // the photo came in first and changed nothing
  assert.deepEqual(adoptedNotice(before, proj(seq(1080, 1920), [media("title.jpg", "image"), media("portrait.mp4")])), { ratio: "9:16", name: "portrait.mp4" });
});

test("canvas notice: not for a 16:9 first clip, a later import, a fixed canvas or another project", () => {
  assert.equal(adoptedNotice(proj(seq(1920, 1080)), proj(seq(3840, 2160), [media("wide.mp4")])), null); // same shape as the default
  assert.equal(adoptedNotice(proj(seq(1080, 1920), [media("a.mp4")]), proj(seq(1080, 1920), [media("a.mp4"), media("b.mp4")])), null); // later import
  assert.equal(adoptedNotice(proj(seq(1920, 1080)), proj(seq(1080, 1920, true), [media("p.mp4")])), null); // the person chose the canvas
  assert.equal(adoptedNotice(proj(seq(1920, 1080), [], "p"), proj(seq(1080, 1920), [media("p.mp4")], "q")), null); // opened another project
  assert.equal(adoptedNotice(null, proj(seq(1080, 1920), [media("p.mp4")])), null);
});

test("gap warning: a black tail under 0.25 s is not a warning; gaps inside the video always are", () => {
  const end = 10;
  assert.deepEqual(warnGaps([{ start: 9.9, end: 10 }], end), []); // C-3: music 0.1 s longer than the picture
  assert.equal(warnGaps([{ start: 10 - TRAILING_GAP_MIN_S, end: 10 }], end).length, 1);
  assert.equal(warnGaps([{ start: 4, end: 4.1 }], end).length, 1); // a short gap in the middle is still black in the middle
  assert.equal(warnGaps([{ start: 4, end: 4.1 }, { start: 9.95, end: 10 }], end).length, 1);
});

test("time left waits for 5% of the job", () => {
  assert.equal(ETA_MIN_FRACTION, 0.05);
});
