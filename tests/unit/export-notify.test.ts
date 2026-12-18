import test from "node:test";
import assert from "node:assert/strict";
import { show } from "../../apps/web/src/export/notify";

/** M5P-3: the finished-export notice goes through the service worker registration (Chrome for Android refuses `new Notification()`). */
const g = globalThis as unknown as Record<string, unknown>;
function env(opts: { reg?: { showNotification: (t: string, o: unknown) => Promise<void> } | undefined; ctorThrows?: boolean }) {
  const calls: string[] = [];
  g.window = g;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker: { getRegistration: async () => opts.reg } } });
  g.Notification = class { static permission = "granted"; constructor(t: string) { if (opts.ctorThrows) throw new TypeError("Illegal constructor"); calls.push("ctor:" + t); } };
  return calls;
}

test("with a service worker registration the notice is shown by the worker, never the constructor", async () => {
  const calls = env({ reg: { showNotification: async (t) => { calls.push("worker:" + t); } }, ctorThrows: true });
  assert.equal(await show("Done", { tag: "x" }), "worker");
  assert.deepEqual(calls, ["worker:Done"]);
});

test("without a registration the constructor is the fallback (desktop)", async () => {
  const calls = env({ reg: undefined });
  assert.equal(await show("Done", {}), "page");
  assert.deepEqual(calls, ["ctor:Done"]);
});

test("a worker that throws falls back; nothing available shows nothing and never throws", async () => {
  const calls = env({ reg: { showNotification: async () => { throw new Error("no"); } } });
  assert.equal(await show("Done", {}), "page");
  assert.deepEqual(calls, ["ctor:Done"]);
  env({ reg: undefined, ctorThrows: true });
  assert.equal(await show("Done", {}), "none");
});
