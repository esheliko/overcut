import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, TextContent } from "../../packages/engine-client/src/model.generated";
import { PROJECT_SCHEMA_VERSION } from "../../packages/engine-client/src/project";
import { SubtitleError, toSubtitleError, type Cue, type Engine } from "../../packages/engine-client/src/types";
import { cueTimeOp, fitCues, importCueOps, isSubtitleFile, makeSidecar, parseSeconds, projectCues, secondsText, sidecarName, splitSubtitles, SUBTITLE_STYLE, subtitleTrackOf, trackStyleOf, withoutSubtitles } from "../../apps/web/src/subtitles/subtitleModel";
import { applyCaptionStyle, CAPTION_STYLES, captionStyleOf, KARAOKE_YELLOW } from "../../apps/web/src/subtitles/captionStyles";

const MS = 705_600;
const cue = (a: number, b: number, text: string): Cue => ({ start: a * MS, end: b * MS, text });

const project = (): Project => ({
  schema_version: PROJECT_SCHEMA_VERSION, id: "p", name: "t", media: [],
  sequences: [{ id: "s", name: "S", frame_rate: { num: 30, den: 1 }, resolution: { width: 1920, height: 1080 }, sample_rate: 48000,
    tracks: [{ id: "v", kind: "video", name: "V1", muted: false, locked: false, clips: [] }] }],
});

test(".srt and .vtt files go to the subtitle importer, the rest to the media bin", () => {
  assert.ok(isSubtitleFile("Film.SRT") && isSubtitleFile("a.vtt") && !isSubtitleFile("a.srt.mp4"));
  const files = ["a.mp4", "b.srt", "c.vtt", "d.png"].map((name) => ({ file: { name } }));
  const { subs, rest } = splitSubtitles(files);
  assert.deepEqual(subs.map((s) => s.file.name), ["b.srt", "c.vtt"]);
  assert.deepEqual(rest.map((s) => s.file.name), ["a.mp4", "d.png"]);
});

test("overlapping cues are shortened to the next start, exact in ticks; an emptied one is dropped", () => {
  const { cues, adjusted } = fitCues([cue(3000, 4000, "c"), cue(1000, 2500, "a"), cue(2000, 3000, "b"), cue(3000, 3500, "d"), cue(5, 5, "empty")]);
  assert.deepEqual(cues.map((c) => [c.start / MS, c.end / MS, c.text]), [[1000, 2000, "a"], [2000, 3000, "b"], [3000, 4000, "c"]]);
  assert.equal(adjusted, 3); // "a" shortened, "d" emptied by "c" (same start), the empty one
});

test("an import is one add_track op: a subtitle track on top with one cue clip per cue, in the track style, near the bottom", () => {
  const p = project();
  let n = 0;
  const r = importCueOps(p, [cue(1000, 2500, "שלום"), cue(3000, 4000, "مرحبا")], () => `id${++n}`, (k) => `Subtitles ${k}`);
  assert.equal(r.ops.length, 1);
  const add = r.ops[0]!;
  assert.ok(add.op === "add_track");
  assert.equal(add.index, 1);
  assert.equal(add.track.kind, "text");
  assert.equal(add.track.name, "Subtitles 1");
  assert.deepEqual(add.track.subtitle_style, { ...SUBTITLE_STYLE, text: "" });
  assert.deepEqual(add.track.clips.map((c) => [c.start, c.duration, c.text?.text]), [[1000 * MS, 1500 * MS, "שלום"], [3000 * MS, 1000 * MS, "مرحبا"]]);
  assert.equal(add.track.clips[0]!.transform?.position_y?.value, 0.36);
  assert.equal(r.count, 2);
  p.sequences[0]!.tracks.push(add.track);
  assert.equal(subtitleTrackOf(p, add.track.clips[1]!.id)?.id, add.track.id);
  assert.equal(subtitleTrackOf(p, "nope"), null);
  assert.equal(importCueOps(p, [cue(0, 1, "x")], () => "z", (k) => `S${k}`).ops[0]!.op === "add_track" && (importCueOps(p, [cue(0, 1, "x")], () => "z", (k) => `S${k}`).ops[0] as { track: { name: string } }).track.name, "S2");
});

test("the sidecar holds the cues of drawn subtitle tracks in time order, named after the video", async () => {
  const p = project();
  let n = 0;
  const one = importCueOps(p, [cue(3000, 4000, "late"), cue(0, 1000, "  ")], () => `a${++n}`, () => "S1").ops[0]!;
  const two = importCueOps(p, [cue(1000, 2000, "early")], () => `b${++n}`, () => "S2").ops[0]!;
  assert.ok(one.op === "add_track" && two.op === "add_track");
  p.sequences[0]!.tracks.push(one.track, two.track);
  assert.deepEqual(projectCues(p).map((c) => c.text), ["early", "late"]);
  two.track.hidden = true;
  assert.deepEqual(projectCues(p).map((c) => c.text), ["late"]);
  assert.equal(sidecarName("Holiday.mp4", "srt"), "Holiday.srt");
  assert.equal(sidecarName("x", "vtt"), "x.vtt");
  let written: { cues: readonly Cue[]; format: string } | null = null;
  const engine = { subtitles: { parse: async () => [], write: async (cues: readonly Cue[], format: string) => { written = { cues, format }; return "1\n"; } } } as unknown as Engine;
  assert.equal(makeSidecar(engine, []), undefined);
  const file = await makeSidecar(engine, projectCues(p))!.make("vtt", "Holiday.webm");
  assert.equal(file.name, "Holiday.vtt");
  assert.equal(file.type, "text/vtt");
  assert.deepEqual(written, { cues: projectCues(p), format: "vtt" });
});

test("cue time fields read seconds to the millisecond and move one edge with set_clip", () => {
  assert.equal(secondsText(1250 * MS), "1.250");
  assert.equal(parseSeconds("1,25"), 1250 * MS);
  assert.equal(parseSeconds("0:01.5"), 1500 * MS);
  assert.equal(parseSeconds("1:02:03.004"), 3723004 * MS);
  assert.equal(parseSeconds("abc"), null);
  const c = { id: "c", start: 1000 * MS, duration: 1000 * MS, source_in: 0 };
  assert.deepEqual(cueTimeOp(c, "start", "0.5"), { op: "set_clip", clip: "c", start: 500 * MS, source_in: 0, duration: 1500 * MS });
  assert.deepEqual(cueTimeOp(c, "end", "2.25"), { op: "set_clip", clip: "c", start: 1000 * MS, source_in: 0, duration: 1250 * MS });
  assert.equal(cueTimeOp(c, "end", "2.000"), null); // unchanged
  assert.equal(cueTimeOp(c, "end", "0.9"), null); // would end before it starts
  assert.equal(cueTimeOp(c, "start", "x"), null);
});

test("a style edit on a cue becomes the track style without the words; engine errors name the line", () => {
  assert.deepEqual(trackStyleOf({ ...SUBTITLE_STYLE, text: "hi", size: 0.1 }), { ...SUBTITLE_STYLE, text: "", size: 0.1 });
  const e = toSubtitleError(new Error('{"line":6,"message":"the cue ends before it starts"}'));
  assert.ok(e instanceof SubtitleError);
  assert.equal(e.line, 6);
  assert.equal(e.message, "line 6: the cue ends before it starts");
  assert.equal(toSubtitleError("boom").message, "boom");
});

test("burn-in off (W2A-3): the export snapshot hides subtitle tracks only; the project and its sidecar cues are untouched", () => {
  const p = project();
  let n = 0;
  const r = importCueOps(p, [cue(1000, 2500, "a")], () => `id${++n}`, (k) => `Subtitles ${k}`);
  const add = r.ops[0]!;
  assert.ok(add.op === "add_track");
  const title = { ...add.track, id: "t", subtitle_style: undefined, name: "Titles" };
  const withSubs: Project = { ...p, sequences: [{ ...p.sequences[0]!, tracks: [...p.sequences[0]!.tracks, add.track, title] }] };
  const clean = withoutSubtitles(withSubs);
  const tracks = clean.sequences[0]!.tracks;
  assert.deepEqual(tracks.map((t) => [t.id, !!t.hidden]), [["v", false], [add.track.id, true], ["t", false]]);
  assert.equal(withSubs.sequences[0]!.tracks[1]!.hidden, undefined, "the live project is not changed");
  assert.equal(projectCues(clean).length, 0);
  assert.equal(projectCues(withSubs).length, 1);
  assert.equal(withoutSubtitles(p), p, "nothing to hide: the same object");
});

test("caption styles: one tap sets the look and caption line breaks, keeps font and size, and is recognised again; karaoke keeps its colour", () => {
  const base: TextContent = { ...SUBTITLE_STYLE, font: "serif", size: 0.07 };
  assert.equal(base.balance, true, "new subtitle tracks break lines like captions");
  for (const id of CAPTION_STYLES) {
    const s = applyCaptionStyle(base, id);
    assert.equal(captionStyleOf(s), id);
    assert.equal(s.font, "serif");
    assert.equal(s.size, 0.07);
    assert.equal(s.balance, true);
  }
  const box = applyCaptionStyle(applyCaptionStyle(base, "outline"), "bold_box");
  assert.equal(box.stroke, undefined, "the outline is cleared");
  assert.ok(box.background);
  const k = applyCaptionStyle(base, "karaoke");
  assert.deepEqual(k.highlight, KARAOKE_YELLOW);
  const red = applyCaptionStyle({ ...k, highlight: [255, 59, 48] }, "karaoke");
  assert.deepEqual(red.highlight, [255, 59, 48]);
  assert.equal(captionStyleOf(red), "karaoke");
  assert.equal(applyCaptionStyle(k, "clean").highlight, undefined, "leaving karaoke drops the highlight");
  assert.equal(captionStyleOf({ ...k, colour: [1, 2, 3] }), null, "changed by hand");
  assert.ok(!JSON.stringify(trackStyleOf(k)).includes("undefined"));
});
