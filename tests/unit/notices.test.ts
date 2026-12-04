import assert from "node:assert/strict";
import { test } from "node:test";
import { createNotices, findSlot, MIN_SHOWN_MS, type Notice } from "../../apps/web/src/layout/notices";

/** A hand-driven clock: `run()` fires the pending timers whose time has come. */
function clock() {
  let now = 0, seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    timer: { set: (fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; }, clear: (h: unknown) => { timers.delete(h as number); }, now: () => now },
    advance(ms: number) { now += ms; for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && timers.has(id)) { timers.delete(id); t.fn(); } },
  };
}
const n = (key: string, text: string, act = false, extra: Partial<Notice> = {}): Notice => ({ key, text, ms: 5000, ...(act ? { action: { label: "Do", run: () => undefined } } : {}), ...extra });

test("one notice at a time: a second actionable notice waits; the shown one keeps MIN_SHOWN_MS, the next its full time once shown", () => {
  const c = clock(), q = createNotices(c.timer);
  q.post(n("canvas", "Canvas set", true));
  c.advance(1000);
  q.post(n("fit", "Trim to the video", true));
  assert.equal(q.get()?.key, "canvas");
  c.advance(MIN_SHOWN_MS - 1001);
  assert.equal(q.get()?.key, "canvas"); // "Change" stays readable
  c.advance(1);
  assert.equal(q.get()?.key, "fit"); // and the next one is not held its whole 5 s
  c.advance(4999);
  assert.equal(q.get()?.key, "fit"); // its 5 s counted from when it showed
  c.advance(1);
  assert.equal(q.get(), null);
});

test("an info notice never replaces an actionable one; it waits, and only the newest info waits", () => {
  const c = clock(), q = createNotices(c.timer);
  let ended = 0;
  q.post(n("canvas", "Canvas set", true));
  q.post(n("app", "Added to Media", false, { onEnd: () => ended++ }));
  q.post(n("app2", "Saved", false));
  assert.equal(q.get()?.key, "canvas");
  assert.equal(q.waitingCount(), 1);
  assert.equal(ended, 1); // the older waiting info was dropped (its source is told)
  c.advance(5000);
  assert.equal(q.get()?.text, "Saved");
});

test("actionable notices queue ahead of a waiting info one; plain replaces plain", () => {
  const c = clock(), q = createNotices(c.timer);
  q.post(n("a", "one"));
  q.post(n("b", "two"));
  assert.equal(q.get()?.text, "two");
  q.post(n("act", "Do it", true));
  q.post(n("act2", "Do that", true));
  assert.equal(q.get()?.text, "two"); // an actionable one waits for the shown plain one (its time is short)
  c.advance(5000);
  assert.equal(q.get()?.key, "act");
  q.post(n("c", "three")); // while an actionable one shows: waits behind the actionable ones
  c.advance(5000);
  assert.equal(q.get()?.key, "act2");
  c.advance(5000);
  assert.equal(q.get()?.key, "c");
});

test("the same key updates in place without ending; drop and act end it and let the next in", () => {
  const c = clock(), q = createNotices(c.timer);
  let ended = 0, ran = 0;
  q.post(n("fit", "25 s past", true, { onEnd: () => ended++ }));
  q.post(n("canvas", "Canvas set", true));
  q.post({ ...n("fit", "24 s past", true), onEnd: () => ended++ });
  assert.equal(q.get()?.text, "24 s past");
  assert.equal(ended, 0);
  q.drop("fit");
  assert.equal(ended, 1);
  assert.equal(q.get()?.key, "canvas");
  q.post({ ...n("fit", "again", true), action: { label: "Trim", run: () => ran++ }, onEnd: () => ended++ });
  q.drop("canvas");
  assert.equal(q.get()?.key, "fit");
  q.act();
  assert.equal(ran, 1);
  assert.equal(ended, 2);
  assert.equal(q.get(), null);
});

test("findSlot: the free gap nearest the centre, never on an obstacle; the next region when the first is full", () => {
  const band = { x: 0, y: 0, w: 1000, h: 50 };
  const under = { x: 0, y: 200, w: 1000, h: 100 };
  const tools = [{ x: 0, y: 2, w: 380, h: 44 }, { x: 760, y: 2, w: 240, h: 44 }];
  assert.deepEqual(findSlot([band, under], tools, 300, 46, 500), { x: 384, y: 0 }); // in the gap between the tool groups
  assert.deepEqual(findSlot([band, under], tools, 400, 46, 500), { x: 300, y: 200 }); // too wide for the gap: under the lanes
  assert.equal(findSlot([band], tools, 400, 46, 500), null);
  assert.equal(findSlot([{ x: 0, y: 0, w: 100, h: 40 }], [], 120, 46, 50), null);
});
