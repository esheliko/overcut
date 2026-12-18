import test from "node:test";
import assert from "node:assert/strict";
import { dragOut } from "../../apps/web/src/export/dragout";

const dt = () => { const data: Record<string, string> = {}; return { data, setData: (t: string, v: string) => { data[t] = v; } }; };

test("a file adds a DownloadURL: type, name and a blob URL", () => {
  const g = globalThis as unknown as { URL: { createObjectURL?: (b: Blob) => string; revokeObjectURL?: (u: string) => void } };
  const made: Blob[] = [];
  g.URL.createObjectURL = (b) => { made.push(b); return "blob:test/1"; };
  g.URL.revokeObjectURL = () => undefined;
  const t = dt();
  const f = new File(["abc"], "Holiday: cut.mp4", { type: "video/mp4;codecs=avc1" });
  assert.equal(dragOut(t, f), true);
  assert.equal(t.data.DownloadURL, "video/mp4:Holiday- cut.mp4:blob:test/1"); // a colon in the name would break the field split
  dragOut(dt(), f);
  assert.equal(made.length, 1, "one blob URL per file, reused by the next drag");
});

test("nothing to drag (no file, an empty placeholder) or a browser that throws: false, never an error", () => {
  assert.equal(dragOut(dt(), null), false);
  assert.equal(dragOut(null, new File(["x"], "a.mp4")), false);
  assert.equal(dragOut(dt(), new File([], "desktop.mp4")), false);
  assert.equal(dragOut({ setData() { throw new Error("read-only"); } }, new File(["x"], "b.mp4", { type: "video/mp4" })), false);
});
