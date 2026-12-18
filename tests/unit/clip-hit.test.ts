import test from "node:test";
import assert from "node:assert/strict";
import { clipAt } from "../../apps/web/src/preview/clipHit";
import { snapSize } from "../../apps/web/src/inspector/transformModel";
import type { Clip, Project } from "../../packages/engine-client/src/model.generated";

const canvas = { width: 1920, height: 1080 };
const clip = (id: string, extra: Partial<Clip> = {}): Clip => ({ id, media: id, start: 0, duration: 1000, ...extra }) as unknown as Clip;
const project = (tracks: { kind: string; clips: Clip[]; hidden?: boolean }[]): Project => ({ sequences: [{ tracks }] }) as unknown as Project;
const none = () => undefined;

test("clipAt: the topmost picture under the point wins; hidden tracks, other times and empty canvas do not", () => {
  const small = { transform: { scale_x: { value: 0.25 }, scale_y: { value: 0.25 } } } as unknown as Partial<Clip>;
  const p = project([{ kind: "video", clips: [clip("base")] }, { kind: "video", clips: [clip("pip", small)] }]);
  assert.equal(clipAt(p, 10, canvas, 960, 540, none)?.id, "pip");
  assert.equal(clipAt(p, 10, canvas, 100, 100, none)?.id, "base");
  assert.equal(clipAt(p, 5000, canvas, 960, 540, none), null);
  const hidden = project([{ kind: "video", clips: [clip("base")] }, { kind: "video", hidden: true, clips: [clip("pip", small)] }]);
  assert.equal(clipAt(hidden, 10, canvas, 960, 540, none)?.id, "base");
});

test("clipAt: a picture of another shape is letterboxed, so the bars belong to the clip below", () => {
  const p = project([{ kind: "video", clips: [clip("under")] }, { kind: "video", clips: [clip("tall")] }]);
  const pic = (m: string) => (m === "tall" ? { width: 1080, height: 1920 } : undefined);
  assert.equal(clipAt(p, 10, canvas, 960, 540, pic)?.id, "tall");
  assert.equal(clipAt(p, 10, canvas, 100, 540, pic)?.id, "under");
});

test("snapSize: a width or height within tolerance lands exactly on the frame's; far away it is left alone", () => {
  const box = { w: 960, h: 1080 };
  assert.deepEqual(snapSize(1.995, box, canvas, 6), { k: 2, hit: true }); // width 1915 -> 1920
  assert.deepEqual(snapSize(1.0, box, canvas, 6), { k: 1, hit: true }); // height already matches
  assert.deepEqual(snapSize(1.5, box, canvas, 6), { k: 1.5, hit: false });
});
