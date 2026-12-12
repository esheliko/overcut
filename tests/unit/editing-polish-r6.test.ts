/** Editing polish round 6 (audit 3, O1): Fit fits the picture, not a song running on past it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Project } from "@app/engine-client";
import { fitSeconds } from "../../apps/web/src/timeline/fitMusic";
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
