/** Editing polish round 8 (audit 4): M2 a picture's start trims earlier freely; M5 a box turned on drops the outline. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Project } from "@app/engine-client";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";
import { trimRange } from "../../apps/web/src/timeline/edit";
import { editText, presetContent } from "../../apps/web/src/text/textModel";

const sec = (s: number) => s * TICKS;
const id = (s: string) => s.padStart(32, "0");

test("M2: a picture placed at 4 s can start at 0 (no source limit); a video clip cut from its start cannot reveal what is not there", () => {
  const p: Project = structuredClone(newProject("x"));
  p.media.push({ id: "mp", name: "logo.png", uri: "u", kind: "image" } as never, { id: "mv", name: "clip.mp4", uri: "u", kind: "video", duration: sec(60) } as never);
  const [v] = p.sequences[0]!.tracks;
  v!.clips.push({ id: id("v1"), media: "mv", start: 0, source_in: 0, duration: sec(2) } as never, { id: id("p1"), media: "mp", start: sec(4), source_in: 0, duration: sec(5) } as never);
  const sc = buildScene(p);
  const pic = sc.id.indexOf(id("p1")), vid = sc.id.indexOf(id("v1"));
  assert.equal(trimRange(sc, pic, "start").min, sec(2)); // up to the clip before it, not stuck at 4 s
  assert.equal(trimRange(sc, vid, "start").min, 0);
});

test("M5: turning a title's box on drops its outline and makes a solid caption box; turning it off and on again keeps the choice", () => {
  const outlined = presetContent("outline", "hi");
  assert.ok(outlined.stroke);
  const boxed = editText(outlined, { k: "box", on: true });
  assert.equal(boxed.stroke, undefined);
  assert.ok((boxed.background?.opacity ?? 0) >= 0.7);
  const restroked = editText(boxed, { k: "stroke", on: true });
  assert.ok(restroked.stroke && restroked.background); // both, when the person asks for both
});

test("M6: searching transitions for crossfade or cross fade finds Dissolve", async () => {
  const { filterTransitions } = await import("../../apps/web/src/transitions/model");
  const list = [{ id: "overcut.dissolve", name: "Dissolve", category: "basic", description: "A smooth cross-fade between the two clips.", kind: "transition" }] as never[];
  for (const q of ["crossfade", "cross fade", "Cross-Fade"]) assert.equal(filterTransitions(list, null, q).length, 1, q);
  assert.equal(filterTransitions(list, null, "whip").length, 0);
});
