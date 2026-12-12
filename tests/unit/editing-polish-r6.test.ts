/** Editing polish round 6 (audit 3): O1 Fit fits the picture, not a song running on past it; G1 corner places. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Project } from "@app/engine-client";
import { fitSeconds } from "../../apps/web/src/timeline/fitMusic";
import { cornerPlacement } from "../../apps/web/src/inspector/transformModel";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";

const sec = (s: number) => s * TICKS;
const id = (s: string) => s.padStart(32, "0");
const clip = (name: string, media: string, start: number, dur: number) => ({ id: id(name), media, start: sec(start), source_in: 0, duration: sec(dur) });

function project(picture: number, song: number): Project {
  const p = structuredClone(newProject("x"));
  p.media.push({ id: "mv", name: "clip.mp4", uri: "u", duration: sec(60) } as never, { id: "mu", name: "song.mp3", uri: "u", duration: sec(60) } as never);
  const [v, a] = p.sequences[0]!.tracks;
  if (picture > 0) v!.clips.push(clip("v1", "mv", 0, picture));
  if (song > 0) a!.clips.push(clip("m1", "mu", 0, song));
  return p;
}

test("O1: Fit fits the picture's 19 s, not the 30 s song under it", () => {
  assert.equal(fitSeconds(buildScene(project(19, 30)), 30), 19);
});
test("O1: a song shorter than the picture, or no song, changes nothing", () => {
  assert.equal(fitSeconds(buildScene(project(19, 10)), 19), 19);
  assert.equal(fitSeconds(buildScene(project(19, 0)), 19), 19);
});
test("O1: a sound-only project fits the sound", () => {
  assert.equal(fitSeconds(buildScene(project(0, 30)), 30), 30);
});

test("G1: a square logo in a 1920x1080 canvas: its side is 30% of 1080, 4% of 1080 from the top and right edges", () => {
  const p = cornerPlacement("tr", { width: 1920, height: 1080 }, { width: 500, height: 500 });
  const side = 0.3 * 1080, m = 0.04 * 1080;
  assert.ok(Math.abs(p.scale_x! * 1080 - side) < 1e-6); // contain: a square fills the height at scale 1
  assert.ok(Math.abs((0.5 - p.position_x!) * 1920 - (m + side / 2)) < 1e-6);
  assert.ok(Math.abs((0.5 + p.position_y!) * 1080 - (m + side / 2)) < 1e-6);
  const q = cornerPlacement("bl", { width: 1920, height: 1080 }, { width: 500, height: 500 });
  assert.ok(q.position_x! < 0 && q.position_y! > 0);
});
