// The WebGPU self-test Worker's entry point (`new Worker(new URL("./webgpu-probe-entry.ts", import.meta.url), { type: "module" })`, spawned from
// `wasm.ts`). The test runs in a WebAssembly instance of its own: a browser that cannot do one of its steps makes wgpu panic, and a panicked
// instance stays broken for good (every later call traps), so the test must never run in the instance that will draw the preview.
import { reportWorkerNetwork } from "./net-report";
reportWorkerNetwork();
import { webgpuSelfTest } from "./wasm";
// `export/storage.ts` and `wasm.ts` load these lazily; importing them here keeps them in this bundle (a Worker bundle cannot be split).
import { opfsJobStore } from "./export/job-store";
import { canvasStill } from "./export/image-env";
void opfsJobStore;
void canvasStill;

void webgpuSelfTest().then(
  (ok) => postMessage(ok),
  () => postMessage(false),
);
