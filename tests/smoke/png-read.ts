/** Minimal PNG reader for test fixtures: 8-bit RGBA, not interlaced (what the `png` crate writes for the render goldens). Node only. */
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

export function readPng(path: string): { width: number; height: number; rgba: Uint8Array } {
  const d = readFileSync(path);
  let i = 8, width = 0, height = 0;
  const idat: Buffer[] = [];
  while (i < d.length) {
    const n = d.readUInt32BE(i), type = d.toString("latin1", i + 4, i + 8), body = d.subarray(i + 8, i + 8 + n);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error(`${path}: only 8-bit RGBA, not interlaced`);
    } else if (type === "IDAT") idat.push(body);
    i += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4, out = new Uint8Array(stride * height);
  for (let y = 0, p = 0; y < height; y++) {
    const f = raw[p++]!, row = y * stride, up = row - stride;
    for (let x = 0; x < stride; x++, p++) {
      const a = x >= 4 ? out[row + x - 4]! : 0, b = y > 0 ? out[up + x]! : 0, c = x >= 4 && y > 0 ? out[up + x - 4]! : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      out[row + x] = (raw[p]! + pred) & 255;
    }
  }
  return { width, height, rgba: out };
}
