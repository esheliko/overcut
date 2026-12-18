import assert from "node:assert/strict";
import { test } from "node:test";
import { applyUpdate, exportRunning, flushSaves, FLUSH_EVENT } from "../../apps/web/src/update/apply";
import { isMetered } from "../../apps/web/src/models/metered";

const deps = (over: Partial<Parameters<typeof applyUpdate>[0]> = {}) => {
  const log: string[] = [];
  return { log, d: { exporting: () => false, flush: async () => { log.push("flush"); }, activate: async () => { log.push("activate"); }, reload: () => { log.push("reload"); }, ...over } };
};

test("an update saves first, then activates, then reloads", async () => {
  const { log, d } = deps();
  assert.equal(await applyUpdate(d), "reloading");
  assert.deepEqual(log, ["flush", "activate", "reload"]);
});

test("an update never reloads while an export runs", async () => {
  const { log, d } = deps({ exporting: () => true });
  assert.equal(await applyUpdate(d), "busy");
  assert.deepEqual(log, []);
});

test("an export that starts during the save stops the update before it activates", async () => {
  let n = 0;
  const { log, d } = deps({ exporting: () => ++n > 1 });
  assert.equal(await applyUpdate(d), "busy");
  assert.deepEqual(log, ["flush"]);
});

test("a worker that does not start leaves the page as it is", async () => {
  const { log, d } = deps({ activate: async () => { throw new Error("no"); } });
  assert.equal(await applyUpdate(d), "failed");
  assert.deepEqual(log, ["flush"]);
});

test("flushSaves waits for every listener and gives up on one that hangs", async () => {
  const done: string[] = [];
  const target = new EventTarget();
  target.addEventListener(FLUSH_EVENT, (e) => (e as CustomEvent<{ wait: Promise<unknown>[] }>).detail.wait.push(new Promise((r) => setTimeout(() => { done.push("a"); r(1); }, 10))));
  await flushSaves(target, 500);
  assert.deepEqual(done, ["a"]);
  const hang = new EventTarget();
  hang.addEventListener(FLUSH_EVENT, (e) => (e as CustomEvent<{ wait: Promise<unknown>[] }>).detail.wait.push(new Promise(() => undefined)));
  const t0 = Date.now();
  await flushSaves(hang, 50);
  assert.ok(Date.now() - t0 < 1000);
});

test("exportRunning looks for the export chip or a running export dialog", () => {
  const doc = (sel: string[]) => ({ querySelector: (s: string) => (sel.some((x) => s.includes(x)) ? {} : null) }) as unknown as Document;
  assert.equal(exportRunning(doc(["export-chip"])), true);
  assert.equal(exportRunning(doc([])), false);
});

test("isMetered: cellular or Data Saver only; no API means no question", () => {
  assert.equal(isMetered({ connection: { type: "cellular" } }), true);
  assert.equal(isMetered({ connection: { saveData: true } }), true);
  assert.equal(isMetered({ connection: { type: "wifi" } }), false);
  assert.equal(isMetered({}), false);
});
