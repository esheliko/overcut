import test from "node:test";
import assert from "node:assert/strict";
import { titleAt } from "../../apps/web/src/preview/titleHit";
import type { Clip, Project } from "../../packages/engine-client/src/model.generated";

const canvas = { width: 1920, height: 1080 };
const clip = (id: string, extra: Partial<Clip> = {}): Clip => ({ id, start: 0, duration: 1000, ...extra }) as unknown as Clip;
const title = (id: string, words = "Hello", extra: Partial<Clip> = {}) => clip(id, { text: { text: words } as Clip["text"], ...extra });
const project = (tracks: { kind: string; clips: Clip[]; hidden?: boolean }[]): Project => ({ sequences: [{ tracks }] }) as unknown as Project;
const block = () => ({ width: 400, height: 100 });

test("titleAt: the title's words take the point; the video under it does not", () => {
  const p = project([{ kind: "video", clips: [clip("v")] }, { kind: "text", clips: [title("t")] }]);
  assert.equal(titleAt(p, 10, canvas, 960, 540, block)?.id, "t");
  assert.equal(titleAt(p, 10, canvas, 960 + 190, 540 + 40, block)?.id, "t"); // inside the words' box
  assert.equal(titleAt(p, 10, canvas, 960 + 400, 540, block), null); // beside it: the video's
  assert.equal(titleAt(p, 10, canvas, 100, 100, block), null);
});

test("titleAt: only at the playhead, topmost track first, hidden tracks, shapes and empty words never count", () => {
  const two = project([{ kind: "text", clips: [title("low")] }, { kind: "text", clips: [title("high")] }]);
  assert.equal(titleAt(two, 10, canvas, 960, 540, block)?.id, "high");
  assert.equal(titleAt(two, 5000, canvas, 960, 540, block), null);
  const hidden = project([{ kind: "text", clips: [title("low")] }, { kind: "text", hidden: true, clips: [title("high")] }]);
  assert.equal(titleAt(hidden, 10, canvas, 960, 540, block)?.id, "low");
  const shape = project([{ kind: "text", clips: [clip("s", { text: { text: "", shape: { kind: "rect" } } as unknown as Clip["text"] }), title("e", "  ")] }]);
  assert.equal(titleAt(shape, 10, canvas, 960, 540, block), null);
});

test("titleAt: follows the title's position and scale", () => {
  const moved = project([{ kind: "text", clips: [title("t", "Hi", { transform: { position_x: { value: 0.25 }, scale_x: { value: 2 }, scale_y: { value: 2 } } as unknown as Clip["transform"] })] }]);
  assert.equal(titleAt(moved, 10, canvas, 960, 540, block), null);
  assert.equal(titleAt(moved, 10, canvas, 960 + 480 + 390, 540 + 90, block)?.id, "t");
});
