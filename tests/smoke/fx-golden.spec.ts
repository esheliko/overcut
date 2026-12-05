import { expect, test } from "@playwright/test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readPng } from "./png-read";

// The shapes `window.__fxGolden.run` takes and returns (apps/web/src/FxGolden.tsx).
interface FxScenes { width: number; height: number; scenes: { name: string; layers: unknown[] }[]; luts?: Record<string, string> }
interface FxInput { width: number; height: number; base64: string }
interface FxRun { info?: { backend: string; accum: string; adapter: string }; catalog: string[]; frames: { name: string; base64: string }[]; firstMs: number; steadyMs: number; errors: number; error?: string }

// EF-20 golden frames in the browser (ADR 0022): every effect's scenes (crates/fx/effects/<name>/golden.json) through the production compositor on
// WebGL2 and WebGPU, against the PNGs the native test (Vulkan, GL; crates/render/tests/fx_golden.rs) also matches. One set of goldens, every
// backend, max 2/255 per channel (crates/render/tests/golden/fx_setup.json).
const DIR = resolve("crates/render/tests/golden");
const EFFECTS = resolve("crates/fx/effects");
const setup = JSON.parse(readFileSync(join(DIR, "fx_setup.json"), "utf8")) as { width: number; height: number; tolerance: number; inputs: Record<string, string> };
const goldenOf: Record<string, string> = {};
// `.cube` files a scene's effects read (format 2 `"lut": "<file>"`, in the effect's golden folder), by file name.
const luts: Record<string, string> = {};
const scenes: FxScenes["scenes"] = readdirSync(EFFECTS)
  .sort()
  .filter((d) => existsSync(join(EFFECTS, d, "golden.json")))
  .flatMap((d) => {
    const list = (JSON.parse(readFileSync(join(EFFECTS, d, "golden.json"), "utf8")) as { scenes: FxScenes["scenes"] }).scenes;
    for (const s of list) {
      goldenOf[s.name] = join(EFFECTS, d, "golden", `${s.name}.png`);
      for (const l of s.layers as { effects?: { lut?: string }[] }[]) {
        for (const e of l.effects ?? []) if (e.lut) luts[e.lut] = readFileSync(join(EFFECTS, d, "golden", e.lut), "utf8");
      }
    }
    return list;
  });
const spec: FxScenes & { tolerance: number } = { width: setup.width, height: setup.height, tolerance: setup.tolerance, scenes };
const inputs: Record<string, FxInput> = Object.fromEntries(
  Object.entries(setup.inputs).map(([k, file]) => {
    const p = readPng(join(DIR, file));
    return [k, { width: p.width, height: p.height, base64: Buffer.from(p.rgba).toString("base64") }];
  }),
);

// WebGPU in headless Chromium needs the flag (SwiftShader's Vulkan where there is no GPU). Kept with this spec: the rest of the suite runs as before.
const exe = process.env.PLAYWRIGHT_CHROMIUM_PATH;
test.use({ launchOptions: { ...(exe ? { executablePath: exe } : {}), args: [...(exe ? ["--no-sandbox"] : []), "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-webgpu-adapter=swiftshader"] } });

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`effect and transition goldens match on ${backend} (EF-20)`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "one viewport is enough: the frames are offscreen");
    await page.goto("/#fx-golden");
    await expect(page.getByText("fx golden harness ready")).toBeVisible({ timeout: 20_000 });
    const r = await page.evaluate(
      ([b, s, i]) => (window as unknown as { __fxGolden: { run(b: string, s: unknown, i: unknown): Promise<FxRun> } }).__fxGolden.run(b, s, i),
      [backend, { width: spec.width, height: spec.height, scenes: spec.scenes, luts }, inputs] as const,
    );
    expect(r.error, `renderer on ${backend}`).toBeUndefined();
    expect(r.info?.backend).toBe(backend);
    expect(r.catalog).toEqual(expect.arrayContaining(["overcut.vignette", "overcut.rgb-split", "overcut.wipe", "overcut.blur-gaussian", "overcut.lut"]));
    expect(r.errors, "uncaptured GPU errors").toBe(0);
    const report: string[] = [];
    const worst: Record<string, number> = {};
    for (const f of r.frames) {
      const got = Buffer.from(f.base64, "base64");
      const want = readPng(goldenOf[f.name]!).rgba;
      expect(got.length).toBe(want.length);
      let max = 0;
      for (let k = 0; k < got.length; k++) max = Math.max(max, Math.abs(got[k]! - want[k]!));
      report.push(`${f.name}: ${max}`);
      worst[f.name] = max;
      if (max > spec.tolerance) writeFileSync(info.outputPath(`${f.name}-${backend}.rgba`), got); // raw RGBA for a look
    }
    const line = `${backend} ${r.info?.adapter} accum ${r.info?.accum}: ${report.join(", ")}; first frame ${r.firstMs.toFixed(0)} ms, then ${r.steadyMs.toFixed(1)} ms`;
    info.annotations.push({ type: "fx-golden", description: line });
    console.log(`[fx-golden] ${line}`);
    for (const [name, max] of Object.entries(worst)) expect(max, `${name} on ${backend} (${r.info?.adapter})`).toBeLessThanOrEqual(spec.tolerance);
  });
}
