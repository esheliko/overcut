import test from "node:test";
import assert from "node:assert/strict";
import { waveInk } from "../../apps/web/src/timeline/soundLane";
import { CK_MUSIC, CK_SOUND } from "../../apps/web/src/timeline/scene";

const DARK = { audioWave: "#5fd1a8", musicStrip: "#f0b84a", audioBody: "#1c3a33", musicBody: "#4a3716" }; // draw.ts DARK palette

// T2-06: waveforms are inked per kind, so a music bed and a voice or camera sound read apart.
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

test("sound and music waveforms have different inks, each readable on its own body (3:1 for a graphic)", () => {
  assert.notEqual(waveInk(DARK, CK_SOUND), waveInk(DARK, CK_MUSIC));
  assert.ok(contrast(waveInk(DARK, CK_SOUND), DARK.audioBody) >= 3);
  assert.ok(contrast(waveInk(DARK, CK_MUSIC), DARK.musicBody) >= 3);
  assert.equal(waveInk(DARK, CK_MUSIC, "#8a5600"), "#8a5600"); // the theme's --clip-music-wave wins when it is set
  // light and high-contrast pairs (theme/tokens.css): --clip-audio-wave / --clip-music-wave on their body
  for (const [ink, body] of [["#17704e", "#cdeee0"], ["#8a5600", "#f6e3b8"], ["#6dffb8", "#003d2b"], ["#ffd166", "#3d2800"]] as const) assert.ok(contrast(ink, body) >= 3, `${ink} on ${body}`);
});
