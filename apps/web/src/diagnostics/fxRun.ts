import { openRenderer, type GpuLayer, type LayerEffect } from "@app/engine-client";
import { run as renderScenes, type FxInput, type FxScenes } from "../FxGolden";
import { FX_BAR, decodePng, isNoAdapter, maxDiff, perfStats, type GoldRun, type PerfRun } from "./fxCheck";

/** The goldens, exactly the files the native and the browser golden tests read (crates/fx/effects/<name>/golden.json and golden/, crates/render/tests/golden/fx_*). */
const sceneFiles = import.meta.glob<string>("../../../../crates/fx/effects/*/golden.json", { query: "?raw", import: "default" });
const cubeFiles = import.meta.glob<string>("../../../../crates/fx/effects/*/golden/*.cube", { query: "?raw", import: "default" });
const pngUrls = import.meta.glob<string>("../../../../crates/fx/effects/*/golden/*.png", { query: "?url", import: "default", eager: true });
const setupFile = import.meta.glob<string>("../../../../crates/render/tests/golden/fx_setup.json", { query: "?raw", import: "default", eager: true });
const inputUrls = import.meta.glob<string>("../../../../crates/render/tests/golden/fx_in_*.png", { query: "?url", import: "default", eager: true });

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const bytes = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());
const b64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Every golden scene with its expected pixels, loaded from the app's own files (nothing leaves the device). */
export async function loadGoldens() {
  const setup = JSON.parse(Object.values(setupFile)[0]!) as { width: number; height: number; inputs: Record<string, string> };
  const urlOfInput = (file: string) => Object.entries(inputUrls).find(([p]) => base(p) === file)?.[1];
  const inputs: Record<string, FxInput> = {};
  for (const [k, file] of Object.entries(setup.inputs)) {
    const url = urlOfInput(file);
    if (!url) throw new Error(`missing input ${file}`);
    const p = await decodePng(await bytes(url));
    inputs[k] = { width: p.width, height: p.height, base64: b64(p.rgba) };
  }
  const expected: Record<string, string> = {};
  const scenes: FxScenes["scenes"] = [];
  const luts: Record<string, string> = {};
  for (const [path, load] of Object.entries(sceneFiles).sort(([a], [b]) => a.localeCompare(b))) {
    const dir = path.slice(0, path.lastIndexOf("/"));
    const list = (JSON.parse(await load()) as { scenes: FxScenes["scenes"] }).scenes;
    for (const s of list) {
      const url = Object.entries(pngUrls).find(([p]) => p === `${dir}/golden/${s.name}.png`)?.[1];
      if (!url) throw new Error(`missing golden ${s.name}`);
      expected[s.name] = url;
      for (const l of s.layers) for (const e of l.effects ?? []) {
        const cube = e.lut && cubeFiles[`${dir}/golden/${e.lut}`];
        if (cube) luts[e.lut!] = await cube();
      }
    }
    scenes.push(...list);
  }
  return { width: setup.width, height: setup.height, scenes, luts, inputs, expected };
}

/** Every golden scene on one backend, max per-channel difference against the shared PNG (the same `run` as tests/smoke/fx-golden.spec.ts). */
export async function goldRun(backend: "webgl2" | "webgpu", g: Awaited<ReturnType<typeof loadGoldens>>, noAdapter: string): Promise<GoldRun> {
  const empty: GoldRun = { backend, adapter: "", accum: "", scenes: [], errors: 0, firstMs: 0, steadyMs: 0 };
  // A browser can have WebGPU and still no adapter for this GPU (Chrome on some phones): that backend is skipped, not failed.
  if (backend === "webgpu" && !(await webgpuAdapter())) return { ...empty, skipped: noAdapter };
  const r = await renderScenes(backend, { width: g.width, height: g.height, scenes: g.scenes, luts: g.luts }, g.inputs);
  const out: GoldRun = { backend: r.info?.backend ?? backend, adapter: r.info?.adapter ?? "", accum: r.info?.accum ?? "", scenes: [], errors: r.errors, firstMs: r.firstMs, steadyMs: r.steadyMs };
  if (r.error) return backend === "webgpu" && isNoAdapter(r.error) ? { ...empty, skipped: noAdapter } : { ...out, error: r.error };
  for (const f of r.frames) {
    const want = await decodePng(await bytes(g.expected[f.name]!));
    out.scenes.push({ name: f.name, max: maxDiff(Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)), want.rgba) });
  }
  return out;
}

/** Whether the browser offers a WebGPU adapter at all (none: no `navigator.gpu`, or `requestAdapter` gives null or throws). */
async function webgpuAdapter(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try { return (await gpu.requestAdapter()) != null; } catch { return false; }
}

/** A busy 1080p picture (gradient, grid, bright discs and fine noise), so blur, glow and vignette all have something to do. */
function testPicture(w: number, h: number): Uint8Array {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#1b3a6b"); grad.addColorStop(0.5, "#d98c3f"); grad.addColorStop(1, "#2f7d5a");
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 2;
  for (let x = 0; x < w; x += 60) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (let y = 0; y < h; y += 60) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  for (let i = 0; i < 40; i++) { g.fillStyle = `hsl(${(i * 47) % 360} 90% ${i % 3 ? 55 : 92}%)`; g.beginPath(); g.arc(((i * 337) % w), ((i * 211) % h), 30 + (i % 5) * 18, 0, 7); g.fill(); }
  return new Uint8Array(g.getImageData(0, 0, w, h).data.buffer);
}

/** What a clip with two masks adds after its effects (`mask_use` in crates/timeline/src/evaluate.rs): a feathered ellipse and a five-corner polygon. */
const MASKS: LayerEffect[] = [
  { id: "overcut.mask-shape", params: [1, 0.5, 0.5, 0.7, 0.6, 15, 0.08, 0, 1] },
  { id: "overcut.mask-polygon", params: [0.5, 0.5, 0.9, 0.9, 0, 0.03, 0, 1, ...[[0, -0.5], [0.48, -0.15], [0.3, 0.5], [-0.3, 0.5], [-0.48, -0.15]].flat(), ...[[-0.48, -0.15], [-0.48, -0.15], [-0.48, -0.15], [-0.48, -0.15], [-0.48, -0.15]].flat()] },
];

/** Plays 1080p with blur, exposure (colour tools), vignette and glow stacked for `seconds`, presenting on every display frame into a canvas in `host`. */
export async function perfRun(host: HTMLElement, seconds: number, signal: AbortSignal, onProgress: (f: number) => void, prefer: "auto" | "webgl2" = "auto", masked = false): Promise<PerfRun> {
  const W = 1920, H = 1080;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  canvas.style.cssText = "width:100%;max-width:320px;height:auto;aspect-ratio:16/9;display:block";
  canvas.setAttribute("aria-hidden", "true");
  host.replaceChildren(canvas);
  const r = await openRenderer(canvas.transferControlToOffscreen(), prefer);
  try {
    r.resize(W, H);
    const rgba = testPicture(W, H);
    const seq = { width: W, height: H };
    const layers = (t: number): GpuLayer[] => [{
      source: { rgba, key: 1 }, width: W, height: H, rotation: 0, center: [W / 2 + Math.sin(t) * 20, H / 2], scale: [1, 1], angle: 0, opacity: 1,
      effects: [
        { id: "overcut.blur-gaussian", params: [0.004, 1] },
        { id: "overcut.colour-exposure", params: [0.3, 1] },
        { id: "overcut.vignette", params: [0.6, 0.6, 0.5] },
        { id: "overcut.glow", params: [0.8, 0.04, 0.5] },
        ...(masked ? MASKS : []),
      ],
    }];
    for (const e of ["overcut.blur-gaussian", "overcut.colour-exposure", "overcut.vignette", "overcut.glow", ...(masked ? ["overcut.mask-shape", "overcut.mask-polygon"] : [])]) r.prepareEffect(e);
    for (let i = 0; i < 5; i++) r.present(layers(0), seq); // pipelines compiled and the picture uploaded before timing starts
    const times: number[] = [], submit: number[] = [];
    await new Promise<void>((done) => {
      const step = (ts: number) => {
        const t0 = performance.now();
        r.present(layers(ts / 1000), seq);
        submit.push(performance.now() - t0);
        times.push(ts);
        const f = (ts - times[0]!) / (seconds * 1000);
        onProgress(Math.min(1, f));
        if (f >= 1 || signal.aborted) done(); else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    if (signal.aborted) throw new DOMException("cancelled", "AbortError");
    const coarse = matchMedia("(pointer: coarse)").matches;
    return {
      ...perfStats(times, submit), backend: r.info.backend, adapter: r.info.adapter, accum: r.info.accum, width: W, height: H,
      errors: r.allocStats().errors, masked, coarse, targetFps: coarse ? FX_BAR.phoneFps : FX_BAR.laptopFps,
    };
  } finally {
    r.dispose();
  }
}
