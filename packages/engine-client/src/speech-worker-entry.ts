// The captions Worker's entry point (`new Worker(new URL("./speech-worker-entry.ts", import.meta.url), { type: "module" })`, spawned from
// `index.ts`). onnxruntime-web is only in this Worker, which starts when captions run: its WASM (~15 MB) is not part of the app's startup.
import { reportWorkerNetwork } from "./net-report";
reportWorkerNetwork();
import { openWasmEvaluator, openWasmSpeechJob } from "./wasm";
import { serveSpeechWorker, type SpeechWorkerScope } from "./speech-worker";
// `export/storage.ts` and `wasm.ts` load these lazily; importing them here keeps them in this bundle (a Worker bundle cannot be split, the
// export Worker does the same by using them).
import { opfsJobStore } from "./export/job-store";
import { canvasStill } from "./export/image-env";
void opfsJobStore;
void canvasStill;
import type { OrtLike } from "./speech-web";
import * as ortWeb from "onnxruntime-web/wasm";
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import ortMjs from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";

serveSpeechWorker(self as unknown as SpeechWorkerScope, {
  openEvaluator: openWasmEvaluator,
  speechJob: openWasmSpeechJob,
  ort: async () => {
    const ort = ortWeb;
    const threads = globalThis.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1;
    ort.env.wasm.numThreads = threads;
    ort.env.wasm.wasmPaths = { wasm: ortWasm, mjs: ortMjs };
    return { ort: ort as unknown as OrtLike, threads };
  },
  now: () => performance.now(),
});
