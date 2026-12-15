import type { ProbeReq, ProbeRes } from "./probe.worker";

/**
 * Runs an export-format probe in a Worker, so the browser's `isConfigSupported` rounds never hold the UI thread (see `probe.worker.ts`). Anything that goes wrong
 * (no Worker, no WebCodecs in a Worker, the Worker dies) asks the page itself with `fallback`: the answer is the same, only slower for the page.
 */
let worker: Worker | null | undefined;
let next = 0;
const waiting = new Map<number, (r: ProbeRes) => void>();

function open(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const w = new Worker(new URL("./probe.worker.ts", import.meta.url), { type: "module", name: "export-probe" });
    w.onmessage = (e: MessageEvent<ProbeRes>) => { const r = waiting.get(e.data.id); waiting.delete(e.data.id); r?.(e.data); };
    w.onerror = () => { worker = null; for (const [id, r] of waiting) { waiting.delete(id); r({ id, unavailable: true }); } };
    worker = w;
  } catch { worker = null; }
  return worker;
}

export function probeInWorker<T>(kind: ProbeReq["kind"], size: { width: number; height: number; fps: number }, fallback: () => Promise<T>): Promise<T> {
  const w = open();
  if (!w) return fallback();
  return new Promise<ProbeRes>((resolve) => {
    const id = ++next;
    waiting.set(id, resolve);
    w.postMessage({ id, kind, ...size } satisfies ProbeReq);
  }).then((r) => (r.unavailable ? fallback() : (r.value as T)));
}
