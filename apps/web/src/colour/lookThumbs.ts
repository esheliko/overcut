/**
 * UX-7: the stock test picture (sky, skin, grass, sand) the look and effect tiles are drawn from when the clip has no poster to use (M5A-20 draws
 * them from the clip's own picture: `../effects/tileThumbs.ts`).
 */
/** The test picture, RGBA8 sRGB, `W` x `H`. */
export function testPicture(W: number, H: number): Uint8Array {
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
