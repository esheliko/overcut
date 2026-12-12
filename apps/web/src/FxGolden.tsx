/** EF-20 golden harness (ADR 0022): open `/#fx-golden`. Renders effect scenes through the production compositor (`openRenderer`, the wasm
 *  `GpuRenderer` with `add_effect` / `set_transition`) on a chosen backend and reads the frames back, so `tests/smoke/fx-golden.spec.ts` can compare
 *  them with the same PNG goldens the native test uses (`crates/render/tests/golden/fx_*.png`). Not linked from the UI. */
import { useEffect, useState } from "react";
import { createEngine, NO_PICTURE, openRenderer, type BlendMode, type GpuLayer } from "@app/engine-client";

export interface FxSceneLayer {
  /** Absent for `kind` adjust / group (M4 T2-03: no picture of their own; the scene's size). */
  input?: string;
  /** Default: the scene's centre, scale 1. */
  center?: [number, number];
  scale?: [number, number];
  /** Radians clockwise; default 0. Opacity default 1. */
  rotation?: number;
  opacity?: number;
  /** A blend mode name (T1-07); absent = normal. */
  blend?: BlendMode;
  /** `lut`: a key of {@link FxScenes.luts}. */
  effects?: { id: string; params?: number[]; lut?: string }[];
  transition?: { id: string; progress: number; params?: number[] };
  kind?: "adjust" | "group";
  depth?: number;
}
export interface FxScenes {
  width: number;
  height: number;
  scenes: { name: string; layers: FxSceneLayer[] }[];
  /** `.cube` texts by key, uploaded once with `setLut` before the first frame (format 2). */
  luts?: Record<string, string>;
}
/** An input picture: RGBA8 (sRGB, straight alpha) as base64. */
export interface FxInput {
  width: number;
  height: number;
  base64: string;
}
export interface FxRun {
  info?: { backend: string; accum: string; adapter: string };
  /** Effect ids the engine's catalogue lists (`Engine.effects.catalog`). */
  catalog: string[];
  frames: { name: string; base64: string }[];
  /** First frame (compiles every effect pipeline, WGSL -> GLSL on WebGL2) and the average of later ones, ms. */
  firstMs: number;
  steadyMs: number;
  errors: number;
  error?: string;
}

const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toBase64 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function run(backend: "webgl2" | "webgpu", spec: FxScenes, inputs: Record<string, FxInput>): Promise<FxRun> {
  const out: FxRun = { catalog: [], frames: [], firstMs: 0, steadyMs: 0, errors: 0 };
  try {
    const engine = await createEngine();
    out.catalog = (await engine.effects.catalog()).map((m) => m.id);
    const canvas = new OffscreenCanvas(spec.width, spec.height);
    const r = await openRenderer(canvas, backend);
    out.info = r.info;
    r.resize(spec.width, spec.height);
    for (const [key, cube] of Object.entries(spec.luts ?? {})) r.setLut(key, { cube });
    const pics = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, { ...v, rgba: fromBase64(v.base64) }]));
    const layersOf = (s: FxScenes["scenes"][number]): GpuLayer[] =>
      s.layers.map((l) => ({
        source: l.input ? { rgba: pics[l.input]!.rgba } : NO_PICTURE,
        width: l.input ? pics[l.input]!.width : spec.width,
        height: l.input ? pics[l.input]!.height : spec.height,
        rotation: 0,
        center: l.center ?? [spec.width / 2, spec.height / 2],
        scale: l.scale ?? [1, 1],
        ...(l.kind ? { kind: l.kind } : {}),
        ...(l.depth ? { depth: l.depth } : {}),
        angle: l.rotation ?? 0,
        opacity: l.opacity ?? 1,
        ...(l.blend ? { blend: l.blend } : {}),
        effects: l.effects,
        transition: l.transition,
      }));
    const seq = { width: spec.width, height: spec.height };
    let t = performance.now();
    for (const [i, s] of spec.scenes.entries()) {
      const px = await r.readback(layersOf(s), seq, seq);
      if (i === 0) out.firstMs = performance.now() - t;
      out.frames.push({ name: s.name, base64: toBase64(px) });
    }
    t = performance.now();
    const rounds = 3;
    for (let k = 0; k < rounds; k++) for (const s of spec.scenes) await r.readback(layersOf(s), seq, seq);
    out.steadyMs = (performance.now() - t) / (rounds * spec.scenes.length);
    out.errors = r.allocStats().errors;
    r.dispose();
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

export function FxGolden() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    (window as unknown as { __fxGolden: unknown }).__fxGolden = { run };
    setReady(true);
  }, []);
  return <p style={{ padding: 16 }}>{ready ? "fx golden harness ready" : "loading"}</p>;
}
