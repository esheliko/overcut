import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { readFileSync, writeFileSync } from "node:fs";
import { CSP } from "./csp";
// @ts-expect-error plain .mjs helper shared with the unit test
import { buildHash, stampSw } from "../../scripts/stamp-sw.mjs";

const wasmPkg = fileURLToPath(new URL("../../packages/engine-client/wasm-pkg/app_wasm.js", import.meta.url));

const wasmPkgGpu = fileURLToPath(new URL("../../packages/engine-client/wasm-pkg/gpu/app_wasm.js", import.meta.url));

// Cross-origin isolation (COOP/COEP) is required for SharedArrayBuffer and threaded WebAssembly; production sets the same headers in vercel.json.
const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

// XT-06: the strict CSP goes into the production index.html only (dev needs inline refresh scripts and a WebSocket).
const csp: Plugin = { name: "overcut-csp", apply: "build", transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }] };

// Stamps dist/sw.js with the build hash so each build has its own cache (old ones are deleted on activate).
const stampWorker: Plugin = {
  name: "overcut-stamp-sw", apply: "build",
  writeBundle(opts, bundle) {
    const file = `${opts.dir ?? "dist"}/sw.js`;
    const src = readFileSync(file, "utf8");
    writeFileSync(file, stampSw(src, buildHash(Object.keys(bundle), src)));
  },
};

export default defineConfig({
  plugins: [react(), csp, stampWorker],
  resolve: {
    alias: { "@app/wasm-pkg-gpu": wasmPkgGpu, "@app/wasm-pkg": wasmPkg }, // the longer name first: Vite matches aliases by prefix
    // onnxruntime-web (the captions Worker) without its runtime inlined: the bundled build spawns its threads with `new Worker(new URL(...))`,
    // which Vite would try to rebuild; the captions Worker points ORT at the copied runtime files instead (`speech-worker-entry.ts`).
    conditions: ["onnxruntime-web-use-extern-wasm", "module", "browser", "development|production"],
  },
  server: { port: 5173, strictPort: true, headers: isolation },
  preview: { port: 4173, strictPort: true, headers: isolation },
  // The Effects check fetches the golden PNGs from crates/ as files: a data: URL would be refused by the CSP's connect-src.
  // Workers are ES modules (every `new Worker` here is `type: "module"`): the export-probe Worker imports the client, which has dynamic imports, and the default
  // iife output cannot be split into chunks.
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true, assetsInlineLimit: (file) => (file.includes("/crates/") ? false : undefined) },
});
