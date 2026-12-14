/** M5P-33 (lane AH): at a cut, the edge on the pointer's side is the one that moves, whatever is selected; a trim held by the end of the footage says so. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Project } from "@app/engine-client";
import { pointerDown, pointerMove, pointerUp, type Ctx } from "../../apps/web/src/timeline/interact";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";
import { gut, LANE, RULER, type View } from "../../apps/web/src/timeline/view";

const sec = (s: number) => s * TICKS;
const id = (s: string) => s.padStart(32, "0");
const view = (pps: number): View => ({ width: 1280, height: 400, pps, scrollX: 0, scrollY: 0, compact: false }) as View;

/** V1: "left" (0-12 s, all of its 12 s file) and "right" (12-20 s, all of its 8 s file) touching at 12 s: neither can grow, like two fresh imports. */
function project(): Project {
  const p = structuredClone(newProject("x"));
  p.media.push({ id: "ml", name: "vlog-talk.mp4", uri: "u1", duration: sec(12) } as never, { id: "mr", name: "clip1-beach.mp4", uri: "u2", duration: sec(8) } as never);
  const v = p.sequences[0]!.tracks.find((t) => t.kind === "video")!;
  v.clips.push({ id: id("left"), media: "ml", start: 0, source_in: 0, duration: sec(12) } as never, { id: id("right"), media: "mr", start: sec(12), source_in: 0, duration: sec(8) } as never);
  return p;
}
const ctxOf = (p: Project, v: View, sel: string[]): Ctx => {
  const sc = buildScene(p), flags = new Uint8Array(sc.clipCount);
  for (const s of sel) flags[sc.id.indexOf(id(s))] = 1;
  return { scene: sc, view: v, selected: new Set(sel.map(id)), selFlags: flags, anchor: null, tool: "select", multi: false, magnetic: false, playhead: null } as unknown as Ctx;
};
const ev = (x: number, y: number, kind: "mouse" | "touch" = "mouse") => ({ x, y, kind, shift: false, additive: false });

for (const sel of [[], ["right"], ["left"]]) {
  test(`M5P-33: a mouse press 1-8 px inside the LEFT clip at a cut grabs the left clip's end (selected: ${sel.join(",") || "nothing"})`, () => {
    const v = view(50.6), c = ctxOf(project(), v, sel), sc = c.scene;
    const L = sc.id.indexOf(id("left")), R = sc.id.indexOf(id("right"));
    const cut = gut(v) + 12 * v.pps, y = RULER + sc.clipTrack[L]! * LANE + LANE / 2;
    for (const off of [1, 4, 8]) {
      const d = pointerDown(c, ev(cut - off, y));
      assert.ok(d.g.k === "trim" && d.g.clip === L && d.g.edge === "end", `${off} px left of the cut: ${JSON.stringify(d.g)}`);
      const r = pointerDown(c, ev(cut + off, y));
      assert.ok(r.g.k === "trim" && r.g.clip === R && r.g.edge === "start", `${off} px right of the cut: ${JSON.stringify(r.g)}`);
    }
  });
}

test("M5P-33: on touch a selected clip's handle never reaches onto its neighbour (a drag there scrolls)", () => {
  const v = view(50.6), c = ctxOf(project(), v, ["right"]), sc = c.scene;
  const cut = gut(v) + 12 * v.pps, y = RULER + sc.clipTrack[0]! * LANE + LANE / 2;
  assert.notEqual(pointerDown(c, ev(cut - 4, y, "touch")).g.k, "trim");
  const own = pointerDown(c, ev(cut + 6, y, "touch"));
  assert.ok(own.g.k === "trim" && own.g.clip === sc.id.indexOf(id("right")) && own.g.edge === "start");
});

test("M5P-33: dragging an edge past the end of its footage says so in the bubble, and letting go explains why nothing changed", () => {
  const v = view(50.6), c = ctxOf(project(), v, []), sc = c.scene;
  const L = sc.id.indexOf(id("left"));
  const cut = gut(v) + 12 * v.pps, y = RULER + sc.clipTrack[L]! * LANE + LANE / 2;
  const d = pointerDown(c, ev(cut - 4, y));
  const m = pointerMove(c, d.g, ev(cut + 60, y));
  assert.ok(m.g.k === "trim" && m.g.value === sec(12) && m.g.stop === true, JSON.stringify(m.g));
  const up = pointerUp(c, m.g, ev(cut + 60, y));
  assert.deepEqual(up.fx.say, { key: "timeline.say.noFootage", values: { edge: "end", name: "vlog-talk.mp4" } });
  // Shortening is not held: no stop, and the trim lands.
  const s = pointerMove(c, d.g, ev(cut - 80, y));
  assert.ok(s.g.k === "trim" && s.g.value < sec(12) && !s.g.stop);
  // The right clip's head dragged earlier: no footage before it either.
  const R = sc.id.indexOf(id("right"));
  const r = pointerDown(c, ev(cut + 4, y));
  const rm = pointerMove(c, r.g, ev(cut - 60, y));
  assert.ok(rm.g.k === "trim" && rm.g.clip === R && rm.g.stop === true);
  assert.deepEqual(pointerUp(c, rm.g, ev(cut - 60, y)).fx.say, { key: "timeline.say.noFootage", values: { edge: "start", name: "clip1-beach.mp4" } });
});
