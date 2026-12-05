import { writeFileSync } from "node:fs";

/**
 * A rendered band loop for the beat smoke tests (M3 T3-03): kick on 1 and 3, snare on 2 and 4, hats on every eighth, a bass note per beat,
 * at `bpm` from 0 s, as a 22 050 Hz mono 16-bit WAV. The same recipe as `app_audio::beats` tests' `band` (without the timing jitter, so the
 * expected beats are exact: `k * 60 / bpm`).
 */
export function writeBandLoop(path: string, bpm = 120, secs = 20, rate = 22_050): void {
  const n = Math.round(secs * rate);
  const x = new Float64Array(n);
  let seed = 99;
  const rnd = () => ((seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32) - 0.5;
  const beat = 60 / bpm;
  const bass = [55, 55, 65.4, 73.4, 49, 49, 61.7, 65.4];
  const hit = (at: number, dur: number, f: (t: number) => number) => {
    const s = Math.round(at * rate);
    for (let i = 0; i < dur * rate && s + i < n; i++) x[s + i]! += f(i / rate);
  };
  for (let b = 0; b * beat < secs; b++) {
    const t0 = b * beat;
    if (b % 2 === 0) hit(t0, 0.3, (t) => 0.9 * Math.exp(-t / 0.08) * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-t / 0.02)) * t));
    else hit(t0, 0.2, (t) => 0.5 * Math.exp(-t / 0.05) * rnd() * 2 + 0.3 * Math.exp(-t / 0.04) * Math.sin(2 * Math.PI * 190 * t));
    for (const e of [0, 1]) hit(t0 + (e * beat) / 2, 0.04, (t) => 0.24 * Math.exp(-t / 0.01) * rnd());
    const hz = bass[b % bass.length]!;
    hit(t0, beat * 0.9, (t) => 0.35 * Math.exp(-t / 0.4) * Math.sin(2 * Math.PI * hz * t));
  }
  const pcm = Buffer.alloc(44 + n * 2);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 2, 4); pcm.write("WAVE", 8); pcm.write("fmt ", 12);
  pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22); pcm.writeUInt32LE(rate, 24); pcm.writeUInt32LE(rate * 2, 28);
  pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i]! * 0.6 * 32767))), 44 + i * 2);
  writeFileSync(path, pcm);
}
