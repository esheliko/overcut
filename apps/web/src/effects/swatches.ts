/**
 * M4 sim 9 (P1): a small picture per effect tile that hints at what it does (Noir is grey, Sepia brown, Glitch split colours), so the tiles are
 * not one repeated stripe. Plain CSS gradients keyed by the effect's short id; an unknown effect falls back to its category's swatch (CSS).
 */
const SW: Record<string, string> = {
  // Looks: the grade itself.
  "look-noir": "linear-gradient(90deg, #0d0d0d, #6b6b6b 50%, #e6e6e6)",
  "look-sepia": "linear-gradient(90deg, #3b2614, #8a5a2b 50%, #e3c49a)",
  "look-teal-orange": "linear-gradient(90deg, #0f5d63, #2a9d8f 40%, #f4a261 60%, #e76f2a)",
  "look-warm-film": "linear-gradient(90deg, #5a2e12, #c9773a 50%, #f6d39a)",
  "look-cool-night": "linear-gradient(90deg, #070d24, #1d3a7a 50%, #6c8fd6)",
  "look-neon-night": "linear-gradient(90deg, #12002b, #ff2bd6 45%, #00e5ff)",
  "look-pastel-dream": "linear-gradient(90deg, #ffd1e8, #d7c6ff 50%, #bfeaff)",
  "look-autumn": "linear-gradient(90deg, #5b2a0d, #c2551b 50%, #e8b04a)",
  "look-bleach-bypass": "linear-gradient(90deg, #2b2f2f, #7d8580 50%, #d9dcd5)",
  "look-clean-bright": "linear-gradient(90deg, #cfe9ff, #ffffff 50%, #fff3d6)",
  "look-cold-steel": "linear-gradient(90deg, #1b2733, #5d7487 50%, #c3d3de)",
  "look-cross-process": "linear-gradient(90deg, #1a4d2e, #b8e04a 50%, #f2e85c)",
  "look-dusty-rose": "linear-gradient(90deg, #6b3b45, #c98b93 50%, #f0d3cf)",
  "look-faded-vintage": "linear-gradient(90deg, #5b5148, #a8998a 50%, #e8dcc6)",
  "look-golden-hour": "linear-gradient(90deg, #7a3b00, #f0a020 50%, #ffe08a)",
  "look-matte": "linear-gradient(90deg, #3a3a3e, #77767a 50%, #bdbab4)",
  "look-moody-green": "linear-gradient(90deg, #0c1f16, #2f5d45 50%, #9cbf9a)",
  "look-silver": "linear-gradient(90deg, #4a4a4a, #b5b5b5 50%, #f2f2f2)",
  "look-sunset-glow": "linear-gradient(90deg, #4a1a5c, #e0507a 45%, #ffb347)",
  "look-vivid-pop": "linear-gradient(90deg, #ff1f5a, #ffd400 50%, #00c2ff)",
  // Colour tools.
  "colour-contrast": "linear-gradient(90deg, #000 50%, #fff 50%)",
  "colour-exposure": "linear-gradient(90deg, #222, #fff8e0)",
  "colour-hsl": "linear-gradient(90deg, #f33, #fd3, #3d5, #3cf, #63f, #f3c)",
  "colour-saturation": "linear-gradient(90deg, #8a8a8a, #ff3060)",
  "colour-temperature": "linear-gradient(90deg, #4a8cff, #f2f2f2 50%, #ff9a3c)",
  "colour-tonal": "linear-gradient(90deg, #1a2a4a, #888 50%, #f5d9a8)",
  "colour-wheels": "conic-gradient(from 90deg, #f33, #fd3, #3d5, #3cf, #63f, #f33)",
  curves: "linear-gradient(135deg, #222 30%, #9ab 50%, #eee 70%)",
  lut: "linear-gradient(90deg, #2a3d66, #b87a4b 50%, #f0e0c0)",
  duotone: "linear-gradient(90deg, #2b1055 50%, #ff8a3d 50%)",
  invert: "linear-gradient(90deg, #fff 0 25%, #000 25% 50%, #ff8 50% 75%, #00f 75%)",
  threshold: "linear-gradient(90deg, #000 45%, #fff 45%)",
  posterize: "linear-gradient(90deg, #233 0 25%, #576 25% 50%, #9a8 50% 75%, #dec 75%)",
  solarize: "linear-gradient(90deg, #111, #e8c040 50%, #111)",
  // Blur and sharpen.
  "blur-gaussian": "radial-gradient(circle at 50% 50%, #e8f0ff, #8aa4d6 70%)",
  "blur-directional": "linear-gradient(90deg, #8aa4d6, #e8f0ff 50%, #8aa4d6)",
  "blur-radial": "radial-gradient(circle at 50% 50%, #fff 0 10%, #8aa4d6 60%)",
  sharpen: "repeating-linear-gradient(90deg, #111 0 2px, #ddd 2px 4px)",
  // Light.
  glow: "radial-gradient(circle at 50% 50%, #fffbe0, #ffcc33 35%, #2a1a00 75%)",
  "light-leak": "linear-gradient(110deg, #2a1206, #ff6a2a 40%, #ffd88a 60%, #2a1206)",
  vignette: "radial-gradient(ellipse at 50% 50%, #d8d8d8 30%, #000 85%)",
  flicker: "linear-gradient(90deg, #222 0 30%, #eee 30% 45%, #444 45% 70%, #ddd 70%)",
  strobe: "repeating-linear-gradient(90deg, #fff 0 6px, #111 6px 12px)",
  "cinema-bars": "linear-gradient(#000 0 28%, #6b8fb3 28% 72%, #000 72%)",
  // Stylise.
  "edge-detect": "linear-gradient(135deg, #000 45%, #fff 48% 52%, #000 55%)",
  emboss: "linear-gradient(135deg, #ddd, #888 50%, #444)",
  halftone: "radial-gradient(circle, #222 35%, #f4e9d0 40%) 0 0 / 6px 6px",
  kaleidoscope: "conic-gradient(#f39, #3cf, #fd3, #f39, #3cf, #fd3, #f39)",
  mosaic: "repeating-conic-gradient(#6a8 0 25%, #3a6 0 50%) 0 0 / 8px 8px",
  pixelate: "repeating-conic-gradient(#e57 0 25%, #5ae 0 50%) 0 0 / 10px 10px",
  tile: "repeating-conic-gradient(#888 0 25%, #ccc 0 50%) 0 0 / 12px 12px",
  mirror: "linear-gradient(90deg, #4a6, #ad5 50%, #4a6)",
  scanlines: "repeating-linear-gradient(#222 0 2px, #6a9 2px 4px)",
  // Retro.
  crt: "repeating-linear-gradient(#1a3a1a 0 2px, #4f4 2px 3px)",
  vhs: "linear-gradient(#3cf 0 30%, #f39 30% 36%, #666 36% 70%, #fd3 70% 76%, #444 76%)",
  "old-film": "linear-gradient(90deg, #3b2a18, #a08060 50%, #3b2a18)",
  grain: "repeating-radial-gradient(circle at 30% 40%, #777 0 1px, #aaa 1px 3px)",
  static: "repeating-linear-gradient(45deg, #888 0 2px, #333 2px 3px, #ccc 3px 5px)",
  // Glitch.
  "digital-glitch": "linear-gradient(#0ff 0 25%, #111 25% 40%, #f0f 40% 60%, #222 60% 75%, #ff0 75%)",
  "rgb-split": "linear-gradient(90deg, #f00 33%, #0f0 33% 66%, #00f 66%)",
  "chromatic-aberration": "linear-gradient(90deg, #ff3d7f, #888 50%, #2de2e6)",
  slice: "linear-gradient(#456 0 20%, #9ab 20% 40%, #456 40% 60%, #cde 60% 80%, #456 80%)",
  // Distort and motion.
  ripple: "repeating-radial-gradient(circle at 50% 50%, #2a6fb0 0 3px, #9cd 3px 6px)",
  wave: "repeating-linear-gradient(60deg, #2a8c80 0 5px, #8de0d4 5px 10px)",
  swirl: "conic-gradient(from 0deg, #a64d79, #ffb3d1, #a64d79, #ffb3d1, #a64d79)",
  lens: "radial-gradient(circle at 50% 50%, #fff 0 15%, #9ad 40%, #345 80%)",
  shake: "linear-gradient(90deg, transparent 0 20%, #57d0c0 20% 40%, transparent 40% 60%, #57d0c0 60% 80%, transparent 80%)",
  "zoom-pulse": "radial-gradient(circle, #57d0c0 0 20%, #1a4a44 21% 40%, #57d0c0 41% 60%, #1a4a44 61%)",
  // Keying and masks.
  "chroma-key": "linear-gradient(90deg, #12b347 50%, repeating-conic-gradient(#999 0 25%, #ddd 0 50%) 0 0 / 8px 8px)",
  "mask-shape": "radial-gradient(circle at 50% 50%, #ddd 0 35%, #222 36%)",
  "mask-polygon": "conic-gradient(from 45deg at 50% 50%, #ddd 0 25%, #222 0 50%, #ddd 0 75%, #222 0)",
};

/** The tile's swatch for an effect id like "overcut.look-noir", or undefined (the category's swatch applies). */
export function swatchOf(id: string): string | undefined {
  return SW[id.replace(/^[^.]*\./, "")];
}
