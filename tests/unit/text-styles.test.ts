import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, TextContent } from "../../packages/engine-client/src/model.generated";
import { templateContent, templateTransform, TEMPLATES } from "../../apps/web/src/text/templates";
import { applyLook, applyLookOps, deleteStyle, lookOf, MAX_STYLES, NAME_MAX, parseStyles, renameStyle, saveStyle, type SavedStyle } from "../../apps/web/src/text/styles";
import { addTextOps, LINE_RANGE, SIZE_RANGE, SPACING_RANGE, STROKE_RANGE, WRAP_RANGE } from "../../apps/web/src/text/textModel";

const TICKS = 705_600_000;
const inPct = (v: number | undefined, r: { min: number; max: number }) => v === undefined || (v * 100 >= r.min && v * 100 <= r.max);

test("there are at least 8 templates, each a valid text look with words", () => {
  assert.ok(TEMPLATES.length >= 8);
  for (const id of ["lower_third", "big_title", "caption", "quote", "call_to_action", "countdown", "end_card", "label"] as const) assert.ok(TEMPLATES.includes(id), id);
  for (const id of TEMPLATES) {
    const c = templateContent(id, "Words");
    assert.equal(c.text, "Words");
    assert.ok(inPct(c.size, SIZE_RANGE), `${id} size`);
    assert.ok(inPct(c.letter_spacing, SPACING_RANGE), `${id} spacing`);
    assert.ok(inPct(c.line_spacing, LINE_RANGE), `${id} line`);
    assert.ok(inPct(c.wrap, WRAP_RANGE), `${id} wrap`);
    assert.ok(inPct(c.stroke?.width, STROKE_RANGE), `${id} stroke`);
    for (const m of [c.motion?.in, c.motion?.out, c.motion?.loop]) if (m) assert.ok(m.duration >= 1 && m.duration <= 30 * TICKS, `${id} motion length`);
    const tr = templateTransform(id);
    if (tr) for (const v of [tr.position_x?.value, tr.position_y?.value]) assert.ok(Math.abs(v ?? 0) < 0.5, `${id} stays on the canvas`);
  }
});

test("templates differ and carry motion; a template's content is a fresh copy", () => {
  const looks = new Set(TEMPLATES.map((id) => JSON.stringify(templateContent(id, ""))));
  assert.equal(looks.size, TEMPLATES.length);
  assert.ok(TEMPLATES.filter((id) => templateContent(id, "").motion).length >= 6);
  const a = templateContent("lower_third", "a");
  a.background!.opacity = 0;
  assert.equal(templateContent("lower_third", "a").background!.opacity, 0.8);
  assert.deepEqual(templateTransform("lower_third"), { position_x: { value: -0.22 }, position_y: { value: 0.3 } });
  assert.equal(templateTransform("big_title"), undefined);
});

test("a template title is placed by its transform", () => {
  const project = { sequences: [{ id: "s", tracks: [] }] } as unknown as Project;
  let n = 0;
  const { ops } = addTextOps(project, 0, TICKS, templateContent("label", "Here"), () => `id${n++}`, (i) => `T${i}`, templateTransform("label"));
  const ins = ops.find((o) => o.op === "insert_clip") as { clip: { transform?: unknown; text?: TextContent } };
  assert.deepEqual(ins.clip.transform, { position_x: { value: -0.3 }, position_y: { value: -0.38 } });
  assert.equal(ins.clip.text?.text, "Here");
});

const title: TextContent = { text: "Hello", font: "serif", size: 0.1, colour: [255, 0, 0], stroke: { colour: [0, 0, 0], width: 0.1 }, motion: { in: { preset: "fade", duration: TICKS } } };

test("save: the look without the words, newest first, unique names, blank -> fallback, capped", () => {
  let list: SavedStyle[] = [];
  list = saveStyle(list, "a", "  Red   serif ", title, "My style");
  assert.deepEqual(list[0], { id: "a", name: "Red serif", look: lookOf(title) });
  assert.equal("text" in list[0]!.look, false);
  list = saveStyle(list, "b", "red serif", title, "My style");
  assert.equal(list[0]!.name, "red serif 2");
  list = saveStyle(list, "c", "   ", title, "My style");
  assert.equal(list[0]!.name, "My style");
  assert.deepEqual(list.map((s) => s.id), ["c", "b", "a"]);
  assert.equal(saveStyle(list, "d", "x".repeat(80), title, "f")[0]!.name.length, NAME_MAX);
  let many: SavedStyle[] = [];
  for (let i = 0; i < MAX_STYLES + 5; i++) many = saveStyle(many, `s${i}`, `n${i}`, title, "f");
  assert.equal(many.length, MAX_STYLES);
  assert.equal(many[0]!.id, `s${MAX_STYLES + 4}`);
});

test("rename and delete", () => {
  let list = saveStyle(saveStyle([], "a", "One", title, "f"), "b", "Two", title, "f");
  list = renameStyle(list, "a", "Two");
  assert.equal(list.find((s) => s.id === "a")!.name, "Two 2");
  assert.equal(renameStyle(list, "b", "  ").find((s) => s.id === "b")!.name, "Two");
  assert.equal(renameStyle(list, "b", "Two").find((s) => s.id === "b")!.name, "Two");
  list = deleteStyle(list, "a");
  assert.deepEqual(list.map((s) => s.id), ["b"]);
});

test("apply: the words and word times stay, every style field comes from the look", () => {
  const other: TextContent = { text: "Other words", font: "display", size: 0.3, background: { colour: [1, 2, 3], opacity: 1, padding: 0.2 }, words: [{ start: 0, end: 10 }] as never };
  const next = applyLook(other, lookOf(title));
  assert.equal(next.text, "Other words");
  assert.deepEqual(next.words, other.words);
  assert.equal(next.font, "serif");
  assert.equal(next.size, 0.1);
  assert.equal(next.background, undefined);
  assert.deepEqual(next.motion, title.motion);
});

test("apply to the selected titles: one set_clip_text each, a cue restyles its track once", () => {
  const clip = (id: string, text?: TextContent) => ({ id, media: "0", start: 0, source_in: 0, duration: 1, speed: { num: 1, den: 1 }, ...(text ? { text } : {}) });
  const project = { sequences: [{ id: "s", tracks: [
    { id: "v", kind: "video", clips: [clip("pic")] },
    { id: "t", kind: "text", clips: [clip("t1", { text: "A" }), clip("t2", { text: "B" })] },
    { id: "sub", kind: "text", subtitle_style: { text: "" }, clips: [clip("c1", { text: "x" }), clip("c2", { text: "y" })] },
  ] }] } as unknown as Project;
  const ops = applyLookOps(project, new Set(["pic", "t1", "t2", "c1", "c2"]), lookOf(title));
  assert.deepEqual(ops.map((o) => o.op), ["set_clip_text", "set_clip_text", "set_subtitle_style"]);
  assert.equal((ops[1] as { text: TextContent }).text.text, "B");
  assert.equal((ops[1] as { text: TextContent }).text.font, "serif");
  assert.equal((ops[2] as { style: TextContent }).style.text, "");
});

test("stored styles: malformed entries are dropped, bad JSON is an empty list", () => {
  assert.deepEqual(parseStyles(null), []);
  assert.deepEqual(parseStyles("{nope"), []);
  assert.deepEqual(parseStyles('{"a":1}'), []);
  const ok = { id: "a", name: "A", look: { font: "sans" } };
  assert.deepEqual(parseStyles(JSON.stringify([ok, { id: 1 }, null, { id: "b", name: "B" }])), [ok]);
});
