import { openRenderer, type EffectManifest } from "@app/engine-client";
import { defaultValues } from "../effects/effectsModel";
import { previewBackend } from "../preview/gpuChoice";

/**
 * UX-7: a small picture per starter look, so looks can be compared by eye instead of one tap at a time (FD4-10 / FP4-5). One shared test picture
 * (sky, skin, grass, sand) goes through each look at full strength on a scratch renderer that is never shown, once per session, when the Looks
 * list is first open. Fails soft: no GPU, a refusal or a look that errors just means a plain chip (the caller shows no picture).
 */
const W = 72;
const H = 40;
let cache: Promise<Map<string, string>> | null = null;

/** The test picture, RGBA8 sRGB. */
export function testPicture(): Uint8Array {
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const u = x / (W - 1);
      const v = y / (H - 1);
      let c: [number, number, number] = v < 0.55 ? [90 + 90 * v, 140 + 70 * v, 215 - 40 * v] : [200 - 90 * (v - 0.55), 170 - 50 * (v - 0.55), 110 - 40 * (v - 0.55)]; // sky over sand
      if (v > 0.7) c = [60 + 40 * u, 130 - 20 * u, 55]; // grass
      if (Math.hypot((u - 0.68) * 1.8, v - 0.45) < 0.2) c = [225 - 30 * v, 170 - 30 * v, 140 - 30 * v]; // skin
      if (u < 0.08) c = [235 * (1 - v) + 20, 235 * (1 - v) + 20, 235 * (1 - v) + 20]; // grey ramp
      px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
    }
  }
  return px;
}

async function render(looks: readonly EffectManifest[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const r = await openRenderer(new OffscreenCanvas(W, H), previewBackend()); // WebGL2 once WebGPU failed on this device
  try {
    r.resize(W, H);
    const rgba = testPicture();
    const seq = { width: W, height: H };
    const flat = document.createElement("canvas");
    flat.width = W;
    flat.height = H;
    const g = flat.getContext("2d");
    if (!g) return out;
    for (const m of looks) {
      const bytes = await r.readback([{ source: { rgba }, width: W, height: H, rotation: 0, center: [W / 2, H / 2], scale: [1, 1], angle: 0, opacity: 1, effects: [{ id: m.id, params: defaultValues(m) }] }], seq, seq);
      g.putImageData(new ImageData(new Uint8ClampedArray(bytes.slice(0, W * H * 4)), W, H), 0, 0);
      out.set(m.id, flat.toDataURL("image/jpeg", 0.7));
    }
  } finally {
    r.dispose();
  }
  return out;
}

/** Thumbnails by look id (an empty map when anything fails). Shared by every caller. */
export function lookThumbs(looks: readonly EffectManifest[]): Promise<Map<string, string>> {
  if (!cache) cache = render(looks).catch(() => new Map<string, string>());
  return cache;
}
