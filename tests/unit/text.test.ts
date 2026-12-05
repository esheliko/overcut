import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, TextContent } from "../../packages/engine-client/src/model.generated";
import type { TransformValues } from "../../packages/engine-client/src/types";
import { textLayerOf, TextPainter, textScale, textsOf, type RawTextEngine, type TextModule } from "../../packages/engine-client/src/text";
import { addTextOps, editText, fieldsOf, motionSeconds, hexOf, NO_MEDIA, presetContent, rgbOf, selectedTextClip, textTicks } from "../../apps/web/src/text/textModel";

const props: TransformValues = { position: [0, 0], scale: [1, 1], rotation: 0, anchor: [0, 0], opacity: 1, crop: [0, 0, 0, 0], flip: [false, false], fit: "contain" };

/** A fake wasm text engine: "draws" a 10 x 4 bitmap per call, counts calls, and needs the fonts `fonts_needed` names. */
function fake(needs: string[] = ["sans"], frame: (local: number, length: number) => object = () => ({ alpha: 1, dy: 0, scale: 1, key: "", cache: true })) {
  const loaded = new Set<string>();
  let renders = 0;
  let renderAts = 0;
  let empty = false;
  const engine: RawTextEngine = {
    add_font: (n) => void loaded.add(n),
    has_font: (n) => loaded.has(n),
    render: (json) => { renders++; empty = !(JSON.parse(json) as TextContent).text; return new Uint8Array(empty ? 0 : 10 * 4 * 4); },
    render_at: (json) => { renderAts++; empty = !(JSON.parse(json) as TextContent).text; return new Uint8Array(empty ? 0 : 10 * 4 * 4); },
    last_width: () => (empty ? 0 : 10),
    last_height: () => (empty ? 0 : 4),
    last_missing: () => "[]",
    free: () => undefined,
  };
  const mod: TextModule = { TextEngine: Object.assign(function () { return engine; } as unknown as { new (): RawTextEngine }, { font_file: (n: string) => `${n}.ttf`, fonts_needed: () => JSON.stringify(needs), frame: (_: string, local: number, length: number) => JSON.stringify(frame(local, length)) }) };
  return { engine, mod, loaded, renders: () => renders, renderAts: () => renderAts };
}

test("a still title is drawn once: the painter keeps its bitmap until the content, canvas or scale changes", async () => {
  const f = fake();
  const files: string[] = [];
  const p = new TextPainter(f.mod, f.engine, async (file) => { files.push(file); return new Uint8Array([1]); });
  const c = presetContent("plain", "Hi");
  await p.ready(c);
  assert.deepEqual(files, ["sans.ttf"]);
  const seq = { width: 1920, height: 1080 };
  const a = p.draw(c, seq, 1);
  assert.equal(a?.width, 10);
  assert.equal(p.draw(c, seq, 1), a);
  assert.equal(f.renders(), 1);
  p.draw(c, seq, 0.5);
  p.draw({ ...c, text: "Ho" }, seq, 1);
  assert.equal(f.renders(), 3);
});

test("a missing font is loaded on demand: the first draw is not kept, onFonts fires, a font that fails draws with the typeface", async () => {
  const f = fake(["sans", "cjk"]);
  let fonts = 0;
  const p = new TextPainter(f.mod, f.engine, async (file) => { if (file === "cjk.ttf") throw new Error("offline"); return new Uint8Array([1]); });
  p.onFonts = () => fonts++;
  const c = presetContent("plain", "你好");
  p.draw(c, { width: 100, height: 100 }, 1);
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fonts, 1);
  assert.ok(f.loaded.has("sans") && !f.loaded.has("cjk"));
  p.draw(c, { width: 100, height: 100 }, 1);
  p.draw(c, { width: 100, height: 100 }, 1);
  assert.equal(f.renders(), 2, "drawn again once the fonts settled, then cached");
  assert.equal(p.draw({ ...c, text: "" }, { width: 100, height: 100 }, 1), undefined, "empty text draws nothing");
});

test("a title is placed at its natural size: scale 1 is the font size, never fitted to the canvas", () => {
  const raster = { rgba: new Uint8Array(400 * 100 * 4), width: 400, height: 100, scale: 0.5 };
  const g = textLayerOf({ props: { ...props, position: [0.25, 0] }, opacity: 0.5 }, raster, { width: 1920, height: 1080 });
  // Drawn at half resolution: the layer scales back up by 2 to its sequence size, centred at canvas centre + a quarter of the width.
  assert.deepEqual(g.scale, [2, 2]);
  assert.deepEqual(g.center, [1920 / 2 + 480, 540]);
  assert.equal(g.opacity, 0.5);
  assert.equal(g.rotation, 0);
  const big = textLayerOf({ props: { ...props, scale: [1.5, 1.5], fit: "cover" }, opacity: 1 }, { ...raster, scale: 1 }, { width: 1920, height: 1080 });
  assert.deepEqual(big.scale, [1.5, 1.5]);
});

test("textScale: whole eighths of the output width, at most 2, never 0", () => {
  assert.equal(textScale(1920, 1920), 1);
  assert.equal(textScale(549, 640), 7 / 8);
  assert.equal(textScale(10, 1920), 1 / 8);
  assert.equal(textScale(8000, 1920), 2);
  assert.equal(textScale(0, 1920), 1);
});

const project = (): Project => ({
  schema_version: 9, id: "p", name: "t", media: [],
  sequences: [{ id: "s", name: "S", frame_rate: { num: 30, den: 1 }, resolution: { width: 1920, height: 1080 }, sample_rate: 48000,
    tracks: [{ id: "v", kind: "video", name: "V1", muted: false, locked: false, clips: [] }, { id: "a", kind: "audio", name: "A1", muted: false, locked: false, clips: [] }] }],
});

test("adding a title makes a text track on top, then reuses it where it has room", () => {
  const p = project();
  let n = 0;
  const id = () => `id${++n}`;
  const first = addTextOps(p, 100, 3000, presetContent("plain", "A"), id, (k) => `T${k}`);
  assert.deepEqual(first.ops.map((o) => o.op), ["add_track", "insert_clip"]);
  const add = first.ops[0] as Extract<(typeof first.ops)[number], { op: "add_track" }>;
  assert.equal(add.index, 2);
  assert.equal(add.track.kind, "text");
  assert.equal(add.track.name, "T1");
  const ins = first.ops[1] as Extract<(typeof first.ops)[number], { op: "insert_clip" }>;
  assert.equal(ins.clip.media, NO_MEDIA);
  assert.deepEqual([ins.clip.start, ins.clip.duration], [100, 3000]);
  // Apply by hand: the track holds the title now.
  p.sequences[0]!.tracks.push({ ...add.track, clips: [ins.clip] });
  const later = addTextOps(p, 5000, 1000, presetContent("plain", "B"), id, (k) => `T${k}`);
  assert.deepEqual(later.ops.map((o) => o.op), ["insert_clip"]);
  const overlapping = addTextOps(p, 200, 1000, presetContent("plain", "C"), id, (k) => `T${k}`);
  assert.equal((overlapping.ops[0] as { track: { name: string } }).track.name, "T2");
  assert.equal(selectedTextClip(p, new Set([ins.clip.id]))?.id, ins.clip.id);
  assert.equal(selectedTextClip(p, new Set(["nope"])), null);
  assert.equal(textTicks({ num: 30, den: 1 }), 3 * 705_600_000);
});

test("style edits stay inside the engine's ranges and toggles add or remove the effect", () => {
  const c = presetContent("plain", "x");
  assert.equal(editText(c, { k: "size", v: 500 }).size, 0.5);
  assert.equal(editText(c, { k: "size", v: -3 }).size, 0.01);
  assert.equal(editText(c, { k: "line", v: Number.NaN }).line_spacing, 0.5);
  assert.equal(editText(c, { k: "spacing", v: 10 }).letter_spacing, 0.1);
  assert.equal(editText(c, { k: "wrap", v: 50 }).wrap, 0.5);
  assert.deepEqual(editText(c, { k: "colour", v: "#ff8000" }).colour, [255, 128, 0]);
  const stroked = editText(c, { k: "stroke", on: true, width: 99 });
  assert.equal(stroked.stroke?.width, 0.3);
  assert.equal(editText(stroked, { k: "stroke", on: false }).stroke, undefined);
  const boxed = editText(c, { k: "box", on: true, opacity: 40, colour: "#102030" });
  assert.deepEqual(boxed.background, { colour: [16, 32, 48], opacity: 0.4, padding: 0.3 });
  assert.ok(editText(c, { k: "shadow", on: true }).shadow);
  assert.equal(editText(c, { k: "text", v: "y".repeat(6000) }).text.length, 5000);
  assert.deepEqual(fieldsOf(presetContent("outline", "x")), { size: 8, spacing: 0, line: 120, wrap: 90, stroke: 8 });
  assert.equal(hexOf([255, 0, 16]), "#ff0010");
  assert.deepEqual(rgbOf("bad"), [255, 255, 255]);
});

test("textsOf maps every text clip of the project by id", () => {
  const p = project();
  p.sequences[0]!.tracks.push({ id: "t", kind: "text", name: "T1", muted: false, locked: false, clips: [{ id: "c1", media: NO_MEDIA, start: 0, source_in: 0, duration: 10, text: presetContent("box", "Hi") }] });
  const m = textsOf(p);
  assert.equal(m.size, 1);
  assert.equal(m.get("c1")?.text, "Hi");
});

test("colour field (W1A-3): hex text parses to #rrggbb; anything else is refused", async () => {
  const { parseHex, SWATCHES } = await import("../../apps/web/src/text/textModel");
  assert.equal(parseHex("#FF0000"), "#ff0000");
  assert.equal(parseHex(" ffd400 "), "#ffd400");
  assert.equal(parseHex("#fd0"), "#ffdd00");
  for (const bad of ["", "#", "#ff00", "#gg0000", "red", "#ff00000", "rgb(1,2,3)"]) assert.equal(parseHex(bad), null, bad);
  assert.deepEqual(SWATCHES.map((s) => s.hex), ["#ffffff", "#ffd400", "#000000", "#ff3b30", "#0a84ff"]);
  for (const s of SWATCHES) assert.equal(parseHex(s.hex), s.hex);
});

test("words focus (W1A-2 / W2A-4): a request is taken once, and only for its clip", async () => {
  const { requestWordsFocus, takeWordsFocus } = await import("../../apps/web/src/text/focusWords");
  requestWordsFocus("c1", true);
  assert.equal(takeWordsFocus("c2"), null);
  assert.deepEqual(takeWordsFocus("c1"), { clip: "c1", select: true });
  assert.equal(takeWordsFocus("c1"), null);
});

test("animated and karaoke titles: whole-text motion moves the cached bitmap, a karaoke word or typewriter step is cached by key, smooth per-letter frames are not kept", async () => {
  const seq = { width: 1920, height: 1080 };
  // Whole-text fade: the engine says alpha 0.5 and the still bitmap is reused.
  let f = fake(["sans"], () => ({ alpha: 0.5, dy: 0.1, scale: 0.8, key: "", cache: true }));
  let p = new TextPainter(f.mod, f.engine, async () => new Uint8Array([1]));
  const faded: TextContent = { ...presetContent("plain", "Hi"), motion: { in: { preset: "fade", duration: 705_600_000 } } };
  await p.ready(faded);
  const a = p.draw(faded, seq, 1, { local: 0, length: 705_600_000 * 3 })!;
  const b = p.draw(faded, seq, 1, { local: 1000, length: 705_600_000 * 3 })!;
  assert.equal(f.renders(), 1);
  assert.equal(f.renderAts(), 0);
  assert.equal(a.key, b.key, "same GPU upload key: no re-upload while it fades");
  assert.deepEqual(a.look, { alpha: 0.5, dy: 0.1, scale: 0.8 });
  const still = textLayerOf({ props, opacity: 1 }, { ...a, look: undefined }, seq);
  const moved = textLayerOf({ props, opacity: 0.8 }, a, seq);
  assert.equal(moved.opacity, 0.4);
  assert.ok(Math.abs(moved.center[1] - still.center[1] - 108) < 1e-9, "10% of the canvas height lower");
  assert.ok(Math.abs(moved.scale[0] - still.scale[0] * 0.8) < 1e-12);
  // Karaoke: one bitmap per word, drawn with render_at and kept.
  let word = 0;
  f = fake(["sans"], () => ({ alpha: 1, dy: 0, scale: 1, key: `h${word}`, cache: true }));
  p = new TextPainter(f.mod, f.engine, async () => new Uint8Array([1]));
  const cue: TextContent = { ...presetContent("plain", "Hi there"), highlight: [255, 212, 0] };
  await p.ready(cue);
  const w0 = p.draw(cue, seq, 1, { local: 0, length: 10 })!;
  assert.equal(p.draw(cue, seq, 1, { local: 1, length: 10 }), w0);
  word = 1;
  assert.notEqual(p.draw(cue, seq, 1, { local: 5, length: 10 })?.key, w0.key);
  assert.equal(f.renderAts(), 2);
  assert.equal(w0.look, undefined);
  // Smooth per-letter motion: a new raster every frame, none kept.
  f = fake(["sans"], (local) => ({ alpha: 1, dy: 0, scale: 1, key: `mi${local}`, cache: false }));
  p = new TextPainter(f.mod, f.engine, async () => new Uint8Array([1]));
  const letters: TextContent = { ...presetContent("plain", "Hi"), motion: { in: { preset: "slide_up", by: "character", duration: 100 } } };
  p.draw(letters, seq, 1, { local: 1, length: 10 });
  p.draw(letters, seq, 1, { local: 1, length: 10 });
  assert.equal(f.renderAts(), 2);
  // A still title never asks the engine for a frame.
  f = fake(["sans"], () => { throw new Error("not asked"); });
  p = new TextPainter(f.mod, f.engine, async () => new Uint8Array([1]));
  assert.ok(p.draw(presetContent("plain", "Hi"), seq, 1, { local: 3, length: 10 }));
});

test("animation fields: a preset per slot with a length in ticks, by word for smooth presets only, none clears it", () => {
  const c = presetContent("plain", "Hi");
  const s = 705_600_000;
  let n = editText(c, { k: "motion", slot: "in", preset: "fade" });
  assert.deepEqual(n.motion, { in: { preset: "fade", duration: s / 2 } });
  n = editText(n, { k: "motion", slot: "in", by: "word" });
  assert.deepEqual(n.motion?.in, { preset: "fade", duration: s / 2, by: "word" });
  n = editText(n, { k: "motion", slot: "in", preset: "typewriter" });
  assert.deepEqual(n.motion?.in, { preset: "typewriter", duration: s / 2 }, "typewriter has no 'by'");
  n = editText(n, { k: "motion", slot: "loop", preset: "pop", seconds: 99 });
  assert.equal(n.motion?.loop?.duration, 10 * s, "clamped to 10 s");
  assert.equal(motionSeconds(n.motion?.loop, "loop"), 10);
  n = editText(n, { k: "motion", slot: "out", seconds: 2 });
  assert.equal(n.motion?.out, undefined, "a length alone does not add an animation");
  n = editText(editText(n, { k: "motion", slot: "in", preset: null }), { k: "motion", slot: "loop", preset: null });
  assert.equal(n.motion, undefined, "nothing left: no motion at all");
  assert.deepEqual(editText(c, { k: "highlight", v: "#ff3b30" }).highlight, [255, 59, 48]);
});
