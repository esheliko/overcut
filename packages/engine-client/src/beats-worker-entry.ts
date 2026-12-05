// The beat Worker's entry point (`new Worker(new URL("./beats-worker-entry.ts", import.meta.url), { type: "module" })`, spawned from
// `index.ts` for each "Detect beats").
import { reportWorkerNetwork } from "./net-report";
reportWorkerNetwork();
import { openWasmBeatDetector, openWasmEvaluator } from "./wasm";
import { serveBeatsWorker, type BeatsWorkerScope } from "./beats-worker";
// `export/storage.ts` and `wasm.ts` load these lazily; importing them here keeps them in this bundle (a Worker bundle cannot be split).
import { opfsJobStore } from "./export/job-store";
import { canvasStill } from "./export/image-env";
void opfsJobStore;
void canvasStill;

serveBeatsWorker(self as unknown as BeatsWorkerScope, {
  openEvaluator: openWasmEvaluator,
  detect: async (mono, rate) => (await openWasmBeatDetector())(mono, rate),
  now: () => performance.now(),
});
