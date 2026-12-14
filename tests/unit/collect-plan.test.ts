import assert from "node:assert/strict";
import { test } from "node:test";
import type { MediaRef, Project } from "@app/engine-client";
import { collectOps, collectPercent, collectedUri, formatBytes, planCollect, safeName, spaceCheck, uniqueName, usedMediaIds, type CollectSource } from "../../apps/web/src/media/collect-plan";

const src = (id: string, name: string, size: number | null, hash: string | null = `b3-64k:${size}:${id}`, uri = `fs:${id}`): CollectSource => ({ id, name, size, hash, uri });
const project = (clips: string[]): Pick<Project, "sequences"> => ({
  sequences: [{ tracks: [{ clips: clips.map((media, i) => ({ id: `c${i}`, media, start: 0, duration: 1, source_in: 0 })) }] }] as unknown as Project["sequences"],
});

test("only media a clip uses are collected; unused ones are counted and stay where they are", () => {
  const used = usedMediaIds(project(["a", "c", "a"]));
  assert.deepEqual([...used].sort(), ["a", "c"]);
  const plan = planCollect([src("a", "a.mp4", 10), src("b", "b.mp4", 20), src("c", "c.wav", 5)], used);
  assert.deepEqual(plan.items.map((i) => i.name), ["a.mp4", "c.wav"]);
  assert.equal(plan.total, 15);
  assert.equal(plan.unused, 1);
  assert.deepEqual(plan.offline, []);
});

test("an image background's picture (T3-02) is used media: Collect copies it too; a background that is not an image does not count", () => {
  const p = project(["a"]);
  const seq = p.sequences[0]! as unknown as Record<string, unknown>;
  seq.background = { mode: "image", image: "bg", image_fit: "blur" };
  assert.deepEqual([...usedMediaIds(p)].sort(), ["a", "bg"]);
  seq.background = { mode: "blur", image: "bg" };
  assert.deepEqual([...usedMediaIds(p)], ["a"], "a picture kept for later but not shown stays where it is");
});

test("the same content is copied once and both media point to it (dedupe by fingerprint, else by locator)", () => {
  const used = new Set(["a", "b", "c", "d"]);
  const plan = planCollect([src("a", "take.mp4", 10, "h1"), src("b", "take copy.mp4", 10, "h1"), src("c", "x.mp4", 3, null, "file:x"), src("d", "x.mp4", 3, null, "file:x")], used);
  assert.equal(plan.items.length, 2);
  assert.deepEqual(plan.items[0]!.ids, ["a", "b"]);
  assert.deepEqual(plan.items[1]!.ids, ["c", "d"]);
  assert.equal(plan.total, 13);
});

test("name collisions get (2), (3)... against the folder and within the plan, ignoring case", () => {
  const used = new Set(["a", "b", "c"]);
  const plan = planCollect([src("a", "Clip.mp4", 1), src("b", "clip.mp4", 2), src("c", "clip.mp4", 3)], used, ["CLIP.mp4"]);
  assert.deepEqual(plan.items.map((i) => i.name), ["Clip (2).mp4", "clip (3).mp4", "clip (4).mp4"]);
  const taken = new Set<string>();
  assert.equal(uniqueName("noext", taken), "noext");
  assert.equal(uniqueName("noext", taken), "noext (2)");
  assert.equal(uniqueName(".env", new Set([".env"])), ".env (2)");
});

test("unsafe names are cleaned", () => {
  assert.equal(safeName("a/b\\c:d*?.mp4"), "a_b_c_d__.mp4");
  assert.equal(safeName("..hidden. "), "hidden");
  assert.equal(safeName(""), "media");
});

test("offline media block nothing silently: they are listed by name and not planned", () => {
  const plan = planCollect([src("a", "here.mp4", 4), src("b", "gone.mp4", null)], new Set(["a", "b"]));
  assert.deepEqual(plan.offline, ["gone.mp4"]);
  assert.equal(plan.items.length, 1);
});

test("space check, percent, sizes", () => {
  assert.equal(spaceCheck(10, 20), "ok");
  assert.equal(spaceCheck(30, 20), "short");
  assert.equal(spaceCheck(30, null), "unknown");
  assert.equal(collectPercent(0, 0), 0);
  assert.equal(collectPercent(999, 1000), 99);
  assert.equal(collectPercent(1000, 1000), 100);
  assert.equal(formatBytes(1_500_000_000), "1.5\u00a0GB");
  assert.equal(formatBytes(350_000_000), "350\u00a0MB");
  assert.equal(formatBytes(12), "1\u00a0KB");
  assert.equal(formatBytes(0), "0\u00a0KB");
});

test("the relink is one set_media per moved media (one op array = one undo step), keeping the fingerprint", () => {
  const media = [{ id: "a", uri: "kept:a", hash: "h1" }, { id: "b", uri: "fs:b", hash: null }, { id: "c", uri: "fs:c" }] as MediaRef[];
  const uris = new Map([["a", collectedUri("s1", "a")], ["b", "path:/x/b.mp4"], ["c", "fs:c"]]);
  assert.deepEqual(collectOps(media, uris), [
    { op: "set_media", media: "a", uri: "fs:collect:s1:a", hash: "h1" },
    { op: "set_media", media: "b", uri: "path:/x/b.mp4", hash: null },
  ]);
});
