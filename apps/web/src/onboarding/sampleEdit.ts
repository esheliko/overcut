/**
 * M5P-49 (first impression): "Try the sample" opens a real little edit, not one gradient with a square. Four shots are painted on the device (beach,
 * hills at dawn, city lights, a sunset field: canvas drawings with grain and a vignette, JPEG, nothing downloaded), each 4 s with a slow push in or out,
 * a Dissolve on every cut, the bundled sample music under all 16 s, a big title on the first shot and an end card on the last. Everything stays
 * editable like the person's own media. The plan (`sampleFinishOps`) is pure; the painting needs a DOM canvas.
 */
import type { EffectManifest, Op, Project } from "@app/engine-client";
import { defaultValues, transitionOfChoice } from "../effects/effectsModel";
import { addTextOps } from "../text/textModel";
import { templateContent, templateTransform } from "../text/templates";

/** FU-32: the sample's title is on screen from the very first frame (the template's pop-in starts from nothing, so the home card and the first frame showed no title); it keeps its fade out. */
function shownAtStart<C extends { motion?: { in?: unknown } | null }>(c: C): C {
  return c.motion ? { ...c, motion: { ...c.motion, in: undefined } } : c;
}

export const SAMPLE_SHOTS = ["beach", "hills", "city", "sunset"] as const;
export type SampleShot = (typeof SAMPLE_SHOTS)[number];
/** Each shot's length: four of them fill the 16 s sample music, whose fade out ends with the last one. */
export const SHOT_SECONDS = 4;
/** The Dissolve on each cut. */
export const SAMPLE_DISSOLVE_SECONDS = 0.8;
/** How far each shot pushes in (or out, every other shot): 100% to 112%. */
export const SAMPLE_ZOOM = 1.12;
const TICKS = 705_600_000;

/** A small seeded random (mulberry32), so a sample looks the same every time. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type G = CanvasRenderingContext2D;
const vgrad = (g: G, y0: number, y1: number, stops: [number, string][]) => {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
};
function glow(g: G, x: number, y: number, r: number, inner: string, outer: string): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, inner);
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
}
/** A ridge line across the width: a sum of sines with seeded phases. */
function ridge(g: G, w: number, h: number, base: number, amp: number, seed: number, fill: string | CanvasGradient): void {
  const r = rng(seed), p = [r() * 6, r() * 6, r() * 6];
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w; x += Math.max(2, w / 240)) {
    const u = x / w;
    g.lineTo(x, base - amp * (0.55 * Math.sin(u * 5.1 + p[0]!) + 0.3 * Math.sin(u * 11.7 + p[1]!) + 0.15 * Math.sin(u * 27.3 + p[2]!)));
  }
  g.lineTo(w, h);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

function beach(g: G, w: number, h: number): void {
  const hz = h * 0.56;
  g.fillStyle = vgrad(g, 0, hz, [[0, "#3f86c6"], [0.6, "#8fb9dc"], [1, "#f6c99a"]]);
  g.fillRect(0, 0, w, hz);
  glow(g, w * 0.84, hz - h * 0.08, h * 0.45, "rgba(255,226,170,0.55)", "rgba(255,226,170,0)");
  g.fillStyle = "#fff6d8";
  g.beginPath(); g.arc(w * 0.84, hz - h * 0.08, h * 0.055, 0, Math.PI * 2); g.fill();
  const sand = h * 0.8;
  g.fillStyle = vgrad(g, hz, sand, [[0, "#3a7ea3"], [1, "#1e5576"]]);
  g.fillRect(0, hz, w, sand - hz);
  const r = rng(7);
  for (let k = 0; k < 420; k++) { // sun glitter on the water, thickest under the sun
    const y = hz + Math.pow(r(), 1.6) * (sand - hz), spread = w * (0.04 + ((y - hz) / (sand - hz)) * 0.2);
    const x = w * 0.84 + (r() - 0.5) * 2 * spread;
    g.fillStyle = `rgba(255,240,205,${0.15 + r() * 0.5})`;
    g.fillRect(x, y, w * (0.004 + r() * 0.02), Math.max(1, h * 0.0025));
  }
  g.fillStyle = vgrad(g, sand - h * 0.02, h, [[0, "#ecd3a6"], [1, "#c59e68"]]);
  g.beginPath(); g.moveTo(0, h);
  for (let x = 0; x <= w; x += w / 120) g.lineTo(x, sand + Math.sin(x / w * 9 + 1) * h * 0.012);
  g.lineTo(w, h); g.closePath(); g.fill();
  g.strokeStyle = "rgba(255,255,255,0.75)"; g.lineWidth = Math.max(2, h * 0.006);
  g.beginPath();
  for (let x = 0; x <= w; x += w / 120) { const y = sand + Math.sin(x / w * 9 + 1) * h * 0.012 - h * 0.004; if (x === 0) g.moveTo(x, y); else g.lineTo(x, y); }
  g.stroke();
}

function hills(g: G, w: number, h: number): void {
  g.fillStyle = vgrad(g, 0, h * 0.75, [[0, "#26285a"], [0.5, "#b4638a"], [1, "#f7b77b"]]);
  g.fillRect(0, 0, w, h);
  const r = rng(11);
  for (let k = 0; k < 90; k++) { g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.6})`; g.fillRect(r() * w, r() * h * 0.3, Math.max(1, h * 0.002), Math.max(1, h * 0.002)); }
  glow(g, w * 0.3, h * 0.62, h * 0.5, "rgba(255,200,140,0.6)", "rgba(255,200,140,0)");
  const layers: [number, number, string][] = [[0.55, 0.1, "#9a6f9c"], [0.64, 0.09, "#6e4f7e"], [0.74, 0.08, "#463760"], [0.86, 0.07, "#241d3a"]];
  layers.forEach(([base, amp, col], i) => {
    ridge(g, w, h, h * base, h * amp, 31 + i * 17, col);
    g.fillStyle = vgrad(g, h * (base - 0.02), h * (base + 0.12), [[0, "rgba(247,183,123,0.22)"], [1, "rgba(247,183,123,0)"]]); // haze in each valley
    g.fillRect(0, h * (base - 0.02), w, h * 0.14);
  });
}

function city(g: G, w: number, h: number): void {
  g.fillStyle = vgrad(g, 0, h, [[0, "#070b1f"], [0.65, "#1f2a57"], [1, "#3c3a6b"]]);
  g.fillRect(0, 0, w, h);
  glow(g, w * 0.8, h * 0.2, h * 0.25, "rgba(244,241,222,0.35)", "rgba(244,241,222,0)");
  g.fillStyle = "#f4f1de";
  g.beginPath(); g.arc(w * 0.8, h * 0.2, h * 0.045, 0, Math.PI * 2); g.fill();
  const r = rng(23), ground = h * 0.9;
  glow(g, w * 0.5, ground, w * 0.6, "rgba(255,150,80,0.35)", "rgba(255,150,80,0)");
  for (let pass = 0; pass < 2; pass++) { // a far row, then a near one
    let x = -w * 0.02;
    while (x < w) {
      const bw = w * (0.035 + r() * 0.06), bh = h * (pass === 0 ? 0.25 + r() * 0.35 : 0.15 + r() * 0.3), top = ground - bh;
      g.fillStyle = pass === 0 ? "#1a2146" : "#0d1129";
      g.fillRect(x, top, bw, bh);
      const cw = bw / 6, ch = h * 0.018;
      for (let yy = top + ch; yy < ground - ch; yy += ch * 1.8) for (let xx = x + cw * 0.6; xx < x + bw - cw; xx += cw * 1.5) {
        if (r() < (pass === 0 ? 0.25 : 0.4)) { g.fillStyle = `rgba(255,${190 + Math.floor(r() * 50)},${100 + Math.floor(r() * 60)},${0.5 + r() * 0.5})`; g.fillRect(xx, yy, cw * 0.8, ch * 0.7); }
      }
      x += bw + w * 0.004;
    }
  }
  g.fillStyle = "#06081a";
  g.fillRect(0, ground, w, h - ground);
}

function sunset(g: G, w: number, h: number): void {
  const hz = h * 0.68;
  g.fillStyle = vgrad(g, 0, hz, [[0, "#3b2667"], [0.45, "#d0587e"], [0.8, "#f99a5b"], [1, "#ffd58a"]]);
  g.fillRect(0, 0, w, hz);
  glow(g, w * 0.5, hz, h * 0.6, "rgba(255,214,140,0.7)", "rgba(255,214,140,0)");
  g.fillStyle = "#ffe3a3";
  g.beginPath(); g.arc(w * 0.5, hz, h * 0.11, Math.PI, 0); g.fill();
  ridge(g, w, h, hz + h * 0.01, h * 0.02, 5, "#2a1a33");
  g.fillStyle = "#1c1226";
  g.fillRect(0, hz + h * 0.02, w, h);
  const r = rng(41);
  g.strokeStyle = "#1c1226"; g.lineWidth = Math.max(1, h * 0.003);
  for (let k = 0; k < 500; k++) { const x = r() * w, y = hz + h * 0.01 + r() * h * 0.05; g.beginPath(); g.moveTo(x, y + h * 0.03); g.lineTo(x + (r() - 0.5) * h * 0.02, y - h * 0.01 * r()); g.stroke(); }
  const tx = w * 0.2, ty = hz + h * 0.02; // a lone tree
  g.fillStyle = "#140c1b";
  g.fillRect(tx - h * 0.008, ty - h * 0.16, h * 0.016, h * 0.17);
  for (const [dx, dy, rr] of [[0, -0.2, 0.07], [-0.05, -0.16, 0.05], [0.05, -0.17, 0.055], [-0.02, -0.25, 0.045], [0.03, -0.24, 0.05]] as const) {
    g.beginPath(); g.arc(tx + dx * h, ty + dy * h, rr * h, 0, Math.PI * 2); g.fill();
  }
}

const PAINT: Record<SampleShot, (g: G, w: number, h: number) => void> = { beach, hills, city, sunset };

/** Film grain and a soft vignette, so the drawings read as photos rather than flat vector art. */
function finish(g: G, w: number, h: number, seed: number): void {
  const v = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(0,0,0,0.38)");
  g.fillStyle = v;
  g.fillRect(0, 0, w, h);
  const img = g.getImageData(0, 0, w, h), d = img.data, r = rng(seed);
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 14; d[i] = d[i]! + n; d[i + 1] = d[i + 1]! + n; d[i + 2] = d[i + 2]! + n; }
  g.putImageData(img, 0, 0);
}

/** One shot as a JPEG file the size of the canvas, named for the bin ("Beach.jpg"). */
export async function sampleShot(shot: SampleShot, width: number, height: number, name: string): Promise<File> {
  const w = Math.max(2, Math.min(3840, Math.round(width))), h = Math.max(2, Math.min(3840, Math.round(height)));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  if (!g) throw new Error("no canvas");
  if (h > w) { // a tall canvas: paint the landscape scene at the height and keep its middle, so a phone project gets the same pictures, not squashed ones
    const lw = Math.round((h * 16) / 9);
    g.save(); g.translate((w - lw) / 2, 0); PAINT[shot](g, lw, h); g.restore();
  } else PAINT[shot](g, w, h);
  finish(g, w, h, SAMPLE_SHOTS.indexOf(shot) + 3);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("no JPEG"))), "image/jpeg", 0.88));
  return new File([blob], name, { type: "image/jpeg" });
}

export interface SampleWords { title: string; end: string; trackName(n: number): string }

/**
 * After the shots and the music landed (in that order, shots one after another on the main track, music under them): each shot becomes SHOT_SECONDS long
 * with a slow push (keys on scale x and y), a Dissolve leads into every shot after the first, the music ends with the last shot, and two titles go on top.
 * `shots`: the media ids of the four shots, in order; `music`: the music's media id. Empty when the timeline is not what the import was expected to leave.
 */
export function sampleFinishOps(project: Project, shots: readonly string[], music: string | null, catalog: readonly EffectManifest[], words: SampleWords, newId: () => string): Op[] {
  const seq = project.sequences[0];
  if (!seq) return [];
  const frame = (TICKS * seq.frame_rate.den) / seq.frame_rate.num;
  const len = Math.round(Math.round((SHOT_SECONDS * seq.frame_rate.num) / seq.frame_rate.den) * frame);
  const main = seq.tracks.find((t) => t.kind === "video");
  if (!main) return [];
  const clips = shots.map((m) => main.clips.find((c) => c.media === m)).filter((c) => !!c);
  if (clips.length === 0 || clips.length !== shots.length) return [];
  const ops: Op[] = [];
  // Latest first, so a longer shot never runs into one that has not moved yet.
  for (let k = clips.length - 1; k >= 0; k--) {
    const c = clips[k]!, start = k * len;
    if (c.start !== start) ops.push({ op: "move", clip: c.id, track: main.id, start });
    ops.push({ op: "trim_out", clip: c.id, end: start + len });
  }
  clips.forEach((c, k) => {
    const [a, b] = k % 2 === 0 ? [1, SAMPLE_ZOOM] : [SAMPLE_ZOOM, 1];
    for (const prop of ["scale_x", "scale_y"] as const) {
      ops.push({ op: "set_keyframe", clip: c.id, prop, key: { t: 0, v: a, easing: { kind: "linear" } } });
      ops.push({ op: "set_keyframe", clip: c.id, prop, key: { t: len - frame, v: b } });
    }
  });
  const dissolve = catalog.find((m) => m.kind === "transition" && m.id.replace(/^[^.]*\./, "") === "dissolve");
  if (dissolve) for (const c of clips.slice(1)) ops.push({ op: "set_clip_transition", clip: c.id, transition: transitionOfChoice({ id: dissolve.id, version: dissolve.version, values: defaultValues(dissolve), duration: SAMPLE_DISSOLVE_SECONDS, easing: "ease-in-out" }, len) });
  // The music ends with the last shot (the import may already have trimmed it to the shots' first length): never past its own end.
  const song = music ? seq.tracks.flatMap((t) => (t.kind === "audio" ? t.clips : [])).find((c) => c.media === music) : undefined;
  const songMax = song ? song.start + ((project.media.find((m) => m.id === music)?.duration ?? song.duration) - song.source_in) : 0;
  if (song) { const end = Math.min(len * clips.length, songMax); if (end > song.start && end !== song.start + song.duration) ops.push({ op: "trim_out", clip: song.id, end }); }
  // The titles: big on the first shot, an end card on the last (the second is planned with the first in place, so both share one text track).
  const first = addTextOps(project, 0, len - frame * 6, shownAtStart(templateContent("big_title", words.title)), newId, words.trackName, templateTransform("big_title"));
  ops.push(...first.ops);
  const after = structuredClone(project), tracks = after.sequences[0]!.tracks;
  for (const o of first.ops) {
    if (o.op === "add_track") tracks.splice(o.index, 0, structuredClone(o.track));
    else if (o.op === "insert_clip") tracks.find((t) => t.id === o.track)?.clips.push(structuredClone(o.clip));
  }
  ops.push(...addTextOps(after, len * (clips.length - 1) + frame * 12, len - frame * 18, templateContent("end_card", words.end), newId, words.trackName, templateTransform("end_card")).ops);
  return ops;
}

// ---- loading it (DOM: canvas painting, the import) ----

/** The name the sample's project takes (read once by the shell's auto-namer when the first clip lands). */
let sampleName: string | null = null;
export function takeSampleName(): string | null { const n = sampleName; sampleName = null; return n; }

export interface SampleDeps {
  project(): Project | null;
  apply(ops: Op[], label: string): Promise<unknown>;
  /** The shell's import (places the shots one after another on an empty timeline, the music under them). */
  onImport(sources: { file: File }[]): void | Promise<void>;
  /** The bundled sample music as a file, or null when it cannot be had (offline before it was cached): the edit goes on without it. */
  music(): Promise<File | null>;
  catalog(): readonly EffectManifest[];
  words: SampleWords & { shots: Record<SampleShot, string>; project: string; label: string };
  newId(): string;
}

/** Paints the shots, imports them with the music and finishes the edit (one more undo step). Throws when the shots cannot be made. */
export async function loadSampleEdit(d: SampleDeps): Promise<void> {
  const res = d.project()?.sequences[0]?.resolution;
  const w = res && res.width > 0 ? res.width : 1920, h = res && res.height > 0 ? res.height : 1080;
  const files = await Promise.all(SAMPLE_SHOTS.map((s) => sampleShot(s, w, h, d.words.shots[s])));
  const music = await d.music().catch(() => null);
  sampleName = d.words.project;
  await d.onImport([...files.map((file) => ({ file })), ...(music ? [{ file: music }] : [])]);
  // The import may hand the files to a queue and return first: wait (up to 30 s) until every shot and the music are on the timeline.
  const names = [...files, ...(music ? [music] : [])].map((f) => f.name);
  const placed = (p: Project | null) => !!p && names.every((n) => { const m = [...p.media].reverse().find((x) => x.name === n); return !!m && p.sequences[0]!.tracks.some((t) => t.clips.some((c) => c.media === m.id)); });
  for (const until = Date.now() + 30_000; !placed(d.project()) && Date.now() < until;) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 0)); // let follow-ups of the last import (the music's "trim to the video") land first
  const p = d.project();
  if (!p) return;
  const byName = (n: string) => [...p.media].reverse().find((m) => m.name === n)?.id;
  const shots = files.map((f) => byName(f.name)).filter((x): x is string => !!x);
  const ops = sampleFinishOps(p, shots, music ? byName(music.name) ?? null : null, d.catalog(), d.words, d.newId);
  if (ops.length > 0) await d.apply(ops, d.words.label);
}
