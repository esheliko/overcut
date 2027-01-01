import assert from "node:assert/strict";
import { test } from "node:test";
import { applyUpdate, exportRunning, flushSaves, FLUSH_EVENT } from "../../apps/web/src/update/apply";
import { newestWaiting } from "../../apps/web/src/update/state";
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

// ---- the newest build at the tap (state.ts), seen in the first usage log: an old waiting build, then the line again ----

type FakeWorker = ServiceWorker & { fire(state: ServiceWorkerState): void };
const worker = (state: ServiceWorkerState): FakeWorker => {
  const ls: (() => void)[] = [];
  const w = { state, addEventListener: (_: string, l: () => void) => void ls.push(l), postMessage: () => undefined, fire(s: ServiceWorkerState) { w.state = s; ls.forEach((l) => l()); } };
  return w as unknown as FakeWorker;
};

test("Reload takes the newest build: a newer one found at the tap is waited for, not the one that waited for hours", async () => {
  const old = worker("installed"), fresh = worker("installing");
  const reg = { waiting: old as ServiceWorker | null, installing: null as ServiceWorker | null, update: async () => { reg.installing = fresh; setTimeout(() => { fresh.fire("installed"); reg.installing = null; reg.waiting = fresh; }, 20); return reg as unknown as ServiceWorkerRegistration; } };
  assert.equal(await newestWaiting(reg, 1000, 1000), fresh);
});

test("Reload still goes on when the check fails or a newer build hangs", async () => {
  const old = worker("installed");
  const failing = { waiting: old as ServiceWorker | null, installing: null, update: async () => { throw new Error("offline"); } };
  assert.equal(await newestWaiting(failing, 50, 50), old);
  const stuck = worker("installing");
  const slow = { waiting: old as ServiceWorker | null, installing: stuck as ServiceWorker | null, update: () => new Promise<ServiceWorkerRegistration>(() => undefined) };
  const t = Date.now();
  assert.equal(await newestWaiting(slow, 30, 30), old);
  assert.ok(Date.now() - t < 500);
});
