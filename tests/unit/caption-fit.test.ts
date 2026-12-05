import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Project } from "../../packages/engine-client/src/model.generated";
import { PROJECT_SCHEMA_VERSION } from "../../packages/engine-client/src/project";
import type { CaptionCue } from "../../packages/engine-client/src/speech";
import { textLayerOf } from "../../packages/engine-client/src/text";
import { breakUnits, captionChars, captionSize, cueLines, splitLongCues } from "../../apps/web/src/subtitles/captionFit";
import { captionTrackOps } from "../../apps/web/src/captions/captionOps";
import { importCueOps, SUBTITLE_STYLE } from "../../apps/web/src/subtitles/subtitleModel";

/** M3 FP-1: captions fit a portrait picture (size from the canvas, at most two lines per cue). */
const S = 705_600_000;
const PORTRAIT = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const SQUARE = { width: 1080, height: 1080 };

/** The JFK clip's first sentence as auto captions write it: one cue, word times from the cue's start. */
const REF = JSON.parse(readFileSync("tests/fixtures/speech/jfk.json", "utf8")) as { words: [string, number, number][] };
const jfkCue = (): CaptionCue => {
  const ws = REF.words.slice(0, 12); // "And so ... your country can do" (59 characters, the audit's first cue)
  const t0 = ws[0]![1];
  const words = ws.map(([w, a, b], i) => ({ text: i ? ` ${w}` : w, start: Math.round((a - t0) * S), end: Math.round((b - t0) * S) }));
  return { start: Math.round(t0 * S), end: Math.round(ws[11]![2] * S), text: words.map((w) => w.text).join(""), words };
};

const project = (res: { width: number; height: number }): Project => ({
  schema_version: PROJECT_SCHEMA_VERSION, id: "p", name: "t", media: [],
  sequences: [{ id: "s", name: "S", frame_rate: { num: 30, den: 1 }, resolution: res, sample_rate: 48000, tracks: [] }],
} as unknown as Project);

test("caption size follows the canvas' short side; 16:9 keeps 5.5% of the height", () => {
  assert.equal(captionSize(WIDE), 0.055);
  assert.equal(captionSize(SQUARE), 0.055);
  // 9:16: 5.5% of 1080 = 59.4 px, as on 16:9 (was 105.6 px).
  assert.equal(captionSize(PORTRAIT), 0.0309);
  assert.ok(Math.abs(captionSize(PORTRAIT) * 1920 - 0.055 * 1080) < 0.2);
  assert.equal(captionSize({ width: 0, height: 0 }), 0.055);
});

test("characters per line mirror the engine (42 / 32 / 24)", () => {
  assert.deepEqual([captionChars(WIDE), captionChars(SQUARE), captionChars(PORTRAIT)], [42, 32, 24]);
});

test("break units spell the text, split before spaces and around CJK characters", () => {
  assert.deepEqual(breakUnits("And so  my"), ["And", " so", "  my"]);
  assert.deepEqual(breakUnits("日本語 ok"), ["日", "本", "語", " ok"]);
  assert.equal(breakUnits("שלום עולם, מה").join(""), "שלום עולם, מה");
  assert.equal(cueLines("And so my fellow Americans ask not what your country can do", 24), 3);
  assert.equal(cueLines("And so my fellow\nAmericans", 24), 2);
  // CJK counts double: 13 characters = 26 > 24.
  assert.equal(cueLines("日本語日本語日本語日本語日", 24), 2);
});

test("the JFK cue on 9:16 splits at word times into cues of at most two lines that cover the same time", () => {
  const c = jfkCue();
  assert.equal(cueLines(c.text, 24), 3);
  const out = splitLongCues([c], PORTRAIT);
  assert.equal(out.length, 2);
  assert.equal(out.map((x) => x.text).join(" "), c.text);
  for (const x of out) {
    assert.ok(cueLines(x.text, 24) <= 2, x.text);
    assert.equal(x.words!.map((w) => w.text).join(""), x.text, "words spell the piece");
    assert.ok(x.words!.every((w) => w.start >= 0 && w.end <= x.end - x.start && w.start <= w.end));
  }
  // Contiguous, same span; the second starts at its first word's time.
  assert.equal(out[0]!.start, c.start);
  assert.equal(out[0]!.end, out[1]!.start);
  assert.equal(out[1]!.end, c.end);
  const firstWord = c.words.find((w) => w.text.trim() === out[1]!.text.split(" ")[0])!;
  assert.equal(out[1]!.start, c.start + firstWord.start);
  // Even pieces, not a long one and a stub.
  const [a, b] = out.map((x) => x.text.length);
  assert.ok(Math.abs(a! - b!) <= 16, `${a} vs ${b}`);
});

test("16:9 leaves the JFK cue alone; short cues are never touched", () => {
  const c = jfkCue();
  assert.deepEqual(splitLongCues([c], WIDE), [c]);
  const short = { start: 0, end: S, text: "Hello world", words: [{ text: "Hello", start: 0, end: S / 2 }, { text: " world", start: S / 2, end: S }] };
  assert.deepEqual(splitLongCues([short], PORTRAIT), [short]);
});

test("a cue without word times (an imported .srt) splits by its share of the characters", () => {
  const text = "This is a rather long subtitle line\nthat an SRT file holds for a portrait video, too long";
  const out = splitLongCues([{ start: 10 * S, end: 16 * S, text }], PORTRAIT);
  assert.ok(out.length >= 2);
  assert.equal(out.map((x) => x.text).join(" "), text.replace("\n", " "));
  assert.equal(out[0]!.start, 10 * S);
  assert.equal(out[out.length - 1]!.end, 16 * S);
  for (let i = 1; i < out.length; i++) assert.equal(out[i]!.start, out[i - 1]!.end);
  for (const x of out) assert.ok(cueLines(x.text, 24) <= 2 && !("words" in x));
});

test("a single word longer than a line stays one cue (overflows its line, never cut)", () => {
  const w = "Supercalifragilisticexpialidocious";
  const out = splitLongCues([{ start: 0, end: S, text: `${w} ${w} ${w}` }], PORTRAIT);
  assert.deepEqual(out.map((x) => x.text), [`${w} ${w}`, w]);
  for (const x of out) assert.ok(cueLines(x.text, 24) <= 2);
});

test("auto captions and .srt import on a 9:16 project: small size, two lines at most; 16:9 as before", () => {
  let n = 0;
  const id = () => `id${n++}`;
  const portrait = captionTrackOps(project(PORTRAIT), [jfkCue()], id, (k) => `Captions ${k}`).ops[0]!;
  assert.ok(portrait.op === "add_track");
  if (portrait.op !== "add_track") return;
  assert.equal(portrait.track.subtitle_style!.size, 0.0309);
  assert.equal(portrait.track.clips.length, 2);
  for (const c of portrait.track.clips) {
    assert.equal(c.text!.size, 0.0309);
    assert.ok(cueLines(c.text!.text, 24) <= 2);
    assert.equal(c.text!.words!.map((w) => w.text).join(""), c.text!.text);
  }
  const wide = captionTrackOps(project(WIDE), [jfkCue()], id, (k) => `Captions ${k}`).ops[0]!;
  assert.ok(wide.op === "add_track" && wide.track.clips.length === 1 && wide.track.subtitle_style!.size === SUBTITLE_STYLE.size);
  const srt = importCueOps(project(PORTRAIT), [{ start: 0, end: 4 * S, text: jfkCue().text }], id, (k) => `Subtitles ${k}`).ops[0]!;
  assert.ok(srt.op === "add_track");
  if (srt.op !== "add_track") return;
  assert.equal(srt.track.clips.length, 2);
  assert.equal(srt.track.subtitle_style!.size, 0.0309);
});

test("a caption layer stays inside the frame; a title may leave it", () => {
  const props = { position: [0, 0.36] as [number, number], scale: [1, 1] as [number, number], rotation: 0, anchor: [0, 0] as [number, number], opacity: 1, crop: [0, 0, 0, 0] as [number, number, number, number], flip: [false, false] as [boolean, boolean], fit: "contain" as const };
  const canvas = { width: 1080, height: 1920 };
  // A 5-line block (600 px) centred at 0.86 of the height would end 31 px below the frame: moved up to end at its bottom edge.
  const raster = { rgba: new Uint8Array(4), width: 800, height: 600, scale: 1 };
  const cap = textLayerOf({ props, opacity: 1 }, { ...raster, inside: true }, canvas);
  assert.equal(cap.center[1], 1920 - 300);
  assert.equal(cap.center[0], 540);
  const title = textLayerOf({ props, opacity: 1 }, raster, canvas);
  assert.equal(title.center[1], 1920 / 2 + 0.36 * 1920);
  // Wider than the frame: centred; rotated captions are left where the transform puts them.
  assert.equal(textLayerOf({ props, opacity: 1 }, { ...raster, width: 2000, inside: true }, canvas).center[0], 540);
  assert.equal(textLayerOf({ props: { ...props, rotation: 10 }, opacity: 1 }, { ...raster, inside: true }, canvas).center[1] > 1620, true);
});
