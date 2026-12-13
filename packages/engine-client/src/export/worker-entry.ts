// The export Worker's entry point: `new Worker(new URL("./export/worker-entry.ts", import.meta.url), { type: "module" })` (spawned from `index.ts`, never from `wasm.ts`: this file imports `wasm.ts`, so the reverse would make the bundle contain itself).
import { reportWorkerNetwork } from "../net-report";
reportWorkerNetwork();
import { openWasmEvaluator, openWasmImageCodec, openWasmRenderer } from "../wasm";
import { serveExportWorker, type WorkerScope } from "./worker";
import { opfsStorage } from "./storage";
import { opfsJobStore } from "./job-store";

serveExportWorker(self as unknown as WorkerScope, openWasmEvaluator, (canvas, prefer) => openWasmRenderer(canvas, prefer), opfsStorage, opfsJobStore, openWasmImageCodec);
