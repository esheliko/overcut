import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, Shape } from "../../packages/engine-client/src/model.generated";
import { editShape, graphicContent, newShape, SHAPE_KINDS, shapeFields, shapeLabel, svgAspect, svgFileProblem, svgShape, MAX_SVG_BYTES } from "../../apps/web/src/shapes/shapeModel";
import { addTextOps } from "../../apps/web/src/text/textModel";
import { applyLookOps, lookOf, selectedTexts } from "../../apps/web/src/text/styles";

test("every kind starts as a valid graphic: lines and arrows with a stroke, boxes with a fill", () => {
  assert.deepEqual([...SHAPE_KINDS], ["rect", "rounded_rect", "ellipse", "line", "arrow"]);
  for (const k of SHAPE_KINDS) {
    const s = newShape(k);
    assert.equal(s.kind, k);
    assert.ok(s.width >= 0.002 && s.width <= 4 && s.height >= 0.002 && s.height <= 4, k);
    if (k === "line" || k === "arrow") assert.ok(s.stroke && s.stroke.width > 0, k);
    else assert.ok(s.fill, k);
  }
  assert.equal(newShape("ellipse").width, newShape("ellipse").height, "a circle by default");
  assert.deepEqual(graphicContent(newShape("rect")), { text: "", shape: newShape("rect") });
});

test("a graphic is added like a title: on a text track, no media, no words", () => {
  const project = { sequences: [{ id: "s", tracks: [] }] } as unknown as Project;
  let n = 0;
  const { ops, clip } = addTextOps(project, 0, 100, graphicContent(newShape("arrow")), () => `id${n++}`, (i) => `T${i}`);
  assert.deepEqual(ops.map((o) => o.op), ["add_track", "insert_clip"]);
  const ins = ops[1] as { clip: { id: string; text: { text: string; shape: Shape } } };
  assert.equal(ins.clip.id, clip);
  assert.equal(ins.clip.text.text, "");
  assert.equal(ins.clip.text.shape.kind, "arrow");
});

test("edits clamp to the engine's ranges; lines keep their stroke", () => {
  const r = newShape("rounded_rect");
  assert.equal(editShape(r, { k: "width", v: 1000 }).width, 4);
  assert.equal(editShape(r, { k: "height", v: 0 }).height, 0.002);
  assert.equal(editShape(r, { k: "corner", v: 80 }).corner, 0.5);
  assert.equal(editShape(r, { k: "fillOpacity", v: 40 }).fill_opacity, 0.4);
  assert.equal(editShape(r, { k: "fill", on: false }).fill, undefined);
  assert.deepEqual(editShape(r, { k: "fill", on: true, colour: "#ff0000" }).fill, [255, 0, 0]);
  const stroked = editShape(r, { k: "stroke", on: true, width: 50 });
  assert.equal(stroked.stroke!.width, 0.2);
  assert.equal(editShape(stroked, { k: "stroke", on: false }).stroke, undefined);
  const line = newShape("line");
  assert.ok(editShape(line, { k: "stroke", on: false }).stroke, "a line cannot lose its stroke");
  assert.equal(editShape(line, { k: "stroke", on: true, width: 0 }).stroke!.width, 0.001, "nor go to zero thickness");
  assert.deepEqual(shapeFields(r), { width: 60, height: 30, stroke: 1, corner: 20, fillOpacity: 100 });
});

test("SVG files: size and kind are checked before the engine, the aspect comes from the viewBox or the size", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><rect width="300" height="100"/></svg>';
  assert.equal(svgFileProblem("logo.svg", svg.length, svg), null);
  assert.equal(svgFileProblem("logo.svg", MAX_SVG_BYTES + 1, svg), "size");
  assert.equal(svgFileProblem("photo.png", 10, "PNG..."), "notSvg");
  assert.equal(svgFileProblem("fake.svg", 10, "<html></html>"), "notSvg");
  assert.equal(svgAspect(svg), 3);
  assert.equal(svgAspect('<svg width="20px" height="40"></svg>'), 0.5);
  assert.equal(svgAspect('<svg width="50%" height="10"></svg>'), 1);
  assert.equal(svgAspect("<svg/>"), 1);
  const wide = svgShape(svg, 3);
  assert.equal(wide.kind, "svg");
  assert.equal(wide.svg, svg);
  assert.ok(Math.abs(wide.width / wide.height - 3) < 0.01);
  assert.ok(wide.width <= 0.9);
  assert.deepEqual([svgShape(svg, 1).width, svgShape(svg, 1).height], [0.5, 0.5]);
  assert.deepEqual(svgShape(svg, NaN).width, 0.5);
});

test("timeline labels and saved styles leave graphics alone", () => {
  assert.equal(shapeLabel(newShape("arrow")), "→");
  assert.equal(shapeLabel({ kind: "svg", width: 1, height: 1 }), "SVG");
  const clip = (id: string, text: unknown) => ({ id, media: "0", start: 0, source_in: 0, duration: 1, speed: { num: 1, den: 1 }, text });
  const project = { sequences: [{ id: "s", tracks: [{ id: "t", kind: "text", clips: [clip("a", { text: "Hi" }), clip("g", graphicContent(newShape("rect")))] }] }] } as unknown as Project;
  assert.deepEqual(selectedTexts(project, new Set(["a", "g"])).map((c) => c.id), ["a"]);
  assert.deepEqual(applyLookOps(project, new Set(["g"]), lookOf({ text: "x", font: "serif" })), []);
});
