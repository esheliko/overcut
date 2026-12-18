import { useEffect, useRef, useState } from "react";
import { openRenderer, type EffectManifest, type MediaRef } from "@app/engine-client";
import { defaultValues } from "./effectsModel";
import { previewBackend } from "../preview/gpuChoice";
import { fingerprint } from "../media/cache";
import { loadPoster } from "../media/posterCache";
import { frameAt } from "../media/frameSource";
import { testPicture } from "../colour/lookThumbs";

/**
 * M5A-20 (lane R): the tiles of the Looks and Effects lists show the selected clip's own picture through each effect, not a stock photo or a
 * gradient. The picture is the clip's media poster (the bin keeps one per file on the device, so there is nothing to decode but one small JPEG),
 * cropped to W x H; each tile is ONE small render on a scratch renderer that is never shown, a few per turn of the event loop so scrolling and
 * typing stay smooth, the most wanted first (Looks and the popular effects), cached by media + effect for the session. Fails soft everywhere:
 * no GPU, no poster or an effect that errors leaves that tile as it was (the stock picture for looks, the gradient swatch for effects).
 */
export const TILE_W = 96;
export const TILE_H = 54;
const BATCH = 4;

interface Pic { key: string; rgba: Uint8Array }
const pics = new Map<string, Promise<Pic>>();
const tiles = new Map<string, Map<string, string>>(); // picture key -> effect id -> JPEG data URL
const subs = new Set<() => void>();
const queues = new Map<string, { todo: EffectManifest[]; running: boolean }>();
/** Playback has the GPU first: while it plays the queue waits (App.tsx sets this), and carries on when it stops. */
export const tileGate = { paused: false };
/** Measured by the smoke test and the PR: ms from the first request to the first and to the last tile, per picture key. */
export const tileStats = { firstMs: 0, lastMs: 0, rendered: 0 };

const rgbaOf = (bmp: ImageBitmap): Uint8Array | null => {
  const c = new OffscreenCanvas(TILE_W, TILE_H);
  const g = c.getContext("2d");
  if (!g) return null;
  const s = Math.max(TILE_W / bmp.width, TILE_H / bmp.height);
  g.drawImage(bmp, (TILE_W - bmp.width * s) / 2, (TILE_H - bmp.height * s) / 2, bmp.width * s, bmp.height * s);
  return new Uint8Array(g.getImageData(0, 0, TILE_W, TILE_H).data.buffer);
};
/** A picture kept for the session is dropped, oldest first, past this many (each frame the tiles were made from is its own picture). */
const KEEP_PICS = 6;
const forget = (): void => {
  while (pics.size > KEEP_PICS) {
    const k = pics.keys().next().value as string;
    pics.delete(k); tiles.delete(k); queues.delete(k);
  }
};

/**
 * The clip's picture as W x H RGBA (cover crop): the frame at `seconds` of its own time when the timeline can decode one (FU-18: the tiles show the
 * frame under the playhead), else the media poster, else the stock test picture. `seconds` is rounded to half a second so a still playhead reuses it.
 */
export function clipPicture(m: Pick<MediaRef, "hash" | "uri"> | null, seconds?: number, full?: MediaRef | null): Promise<Pic> {
  const at = seconds === undefined || !full ? undefined : Math.round(seconds * 2) / 2;
  const key = m ? fingerprint(m) + (at === undefined ? "" : `@${at}`) : "stock";
  let p = pics.get(key);
  if (!p) {
    p = (async (): Promise<Pic> => {
      const stock: Pic = { key: "stock", rgba: testPicture(TILE_W, TILE_H) };
      if (!m) return stock;
      if (at !== undefined && full) {
        const bmp = await frameAt(full, at);
        if (bmp) {
          try {
            const rgba = rgbaOf(bmp);
            if (rgba) return { key, rgba };
          } catch { /* the poster below */ } finally { bmp.close(); }
        }
      }
      let url: string | undefined;
      try {
        url = await loadPoster(m);
        if (!url) return stock;
        const img = new Image(); // not fetch(): the page's CSP does not allow reading a blob: URL that way, an <img> is allowed
        img.src = url;
        await img.decode();
        const bmp = await createImageBitmap(img);
        const rgba = rgbaOf(bmp);
        bmp.close();
        return rgba ? { key, rgba } : stock;
      } catch { return stock; } finally { if (url) URL.revokeObjectURL(url); }
    })();
    pics.set(key, p);
    forget();
  }
  return p;
}

async function pump(pic: Pic): Promise<void> {
  const q = queues.get(pic.key)!;
  if (q.running) return;
  q.running = true;
  const t0 = performance.now();
  let r: Awaited<ReturnType<typeof openRenderer>> | null = null;
  try {
    r = await openRenderer(new OffscreenCanvas(TILE_W, TILE_H), previewBackend());
    r.resize(TILE_W, TILE_H);
    const seq = { width: TILE_W, height: TILE_H };
    const flat = document.createElement("canvas");
    flat.width = TILE_W; flat.height = TILE_H;
    const g = flat.getContext("2d");
    if (!g) return;
    const done = tiles.get(pic.key)!;
    while (q.todo.length > 0) {
      while (tileGate.paused) await new Promise<void>((res) => setTimeout(res, 250));
      for (const m of q.todo.splice(0, BATCH)) {
        try {
          const bytes = await r.readback([{ source: { rgba: pic.rgba }, width: TILE_W, height: TILE_H, rotation: 0, center: [TILE_W / 2, TILE_H / 2], scale: [1, 1], angle: 0, opacity: 1, effects: [{ id: m.id, params: defaultValues(m) }] }], seq, seq);
          g.putImageData(new ImageData(new Uint8ClampedArray(bytes.slice(0, TILE_W * TILE_H * 4)), TILE_W, TILE_H), 0, 0);
          done.set(m.id, flat.toDataURL("image/jpeg", 0.7));
          if (tileStats.rendered++ === 0) tileStats.firstMs = Math.round(performance.now() - t0);
        } catch { /* this tile keeps its stock look */ }
      }
      tileStats.lastMs = Math.round(performance.now() - t0);
      subs.forEach((f) => f());
      await new Promise<void>((res) => setTimeout(res, 0)); // let input and painting through between batches
    }
  } catch { q.todo.length = 0; } finally { r?.dispose(); q.running = false; }
}

/** Effects that can be drawn as a tile: plain effects with no file to read (a LUT) and no mask. */
export const tileable = (m: EffectManifest): boolean => m.kind === "effect" && m.category !== "mask" && !m.params.some((p) => p.type === "lut");

/**
 * Tiles (effect id -> JPEG data URL) for `manifests` made from the picture of `media` (null: the stock picture). What is ready shows at once and the
 * rest arrives a few at a time, in the order given; the clip changing starts over from the cache. Re-renders when more tiles arrive.
 */
export function useTileThumbs(media: Pick<MediaRef, "hash" | "uri"> | null, manifests: readonly EffectManifest[], at?: { media: MediaRef; seconds: number } | null): ReadonlyMap<string, string> {
  const [, tick] = useState(0);
  const [pic, setPic] = useState<Pic | null>(null);
  const fp = media ? fingerprint(media) : "stock";
  const mediaRef = useRef(media);
  mediaRef.current = media;
  // The playhead is read once per clip (when the list opens): tiles that re-made themselves at every playhead move would never settle.
  const latched = useRef<{ fp: string; at: { media: MediaRef; seconds: number } | null }>({ fp: "", at: null });
  if (latched.current.fp !== fp) latched.current = { fp, at: at ?? null };
  useEffect(() => {
    let live = true;
    const l = latched.current.at;
    void clipPicture(mediaRef.current, l?.seconds, l?.media).then((p) => { if (live) setPic(p); });
    return () => { live = false; };
  }, [fp]);
  const ids = manifests.map((m) => m.id).join("|");
  useEffect(() => {
    if (!pic || manifests.length === 0) return;
    const done = tiles.get(pic.key) ?? new Map<string, string>();
    tiles.set(pic.key, done);
    const q = queues.get(pic.key) ?? { todo: [], running: false };
    queues.set(pic.key, q);
    for (const m of manifests) if (tileable(m) && !done.has(m.id) && !q.todo.some((x) => x.id === m.id)) q.todo.push(m);
    void pump(pic);
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, [pic, ids]);
  return (pic && tiles.get(pic.key)) || EMPTY;
}
const EMPTY: ReadonlyMap<string, string> = new Map();

/**
 * M5F-17 (lane Z): transition tiles. Each shows the middle of that transition between the two clips around the cut: the outgoing clip's poster
 * under the incoming clip's poster, rendered with the transition at 50 % on the same hidden scratch renderer, lazily (a few per turn, the order
 * given) and cached by the two pictures + transition id. No GPU, no poster or a transition that errors leaves that card word-only.
 */
const tTiles = new Map<string, Map<string, string>>();
const tQueues = new Map<string, { todo: EffectManifest[]; running: boolean }>();

async function pumpTransitions(key: string, a: Pic, b: Pic): Promise<void> {
  const q = tQueues.get(key)!;
  if (q.running) return;
  q.running = true;
  let r: Awaited<ReturnType<typeof openRenderer>> | null = null;
  try {
    r = await openRenderer(new OffscreenCanvas(TILE_W, TILE_H), previewBackend());
    r.resize(TILE_W, TILE_H);
    const seq = { width: TILE_W, height: TILE_H };
    const flat = document.createElement("canvas");
    flat.width = TILE_W; flat.height = TILE_H;
    const g = flat.getContext("2d");
    if (!g) return;
    const done = tTiles.get(key)!;
    const layer = (p: Pic) => ({ source: { rgba: p.rgba }, width: TILE_W, height: TILE_H, rotation: 0, center: [TILE_W / 2, TILE_H / 2] as [number, number], scale: [1, 1] as [number, number], angle: 0, opacity: 1 });
    while (q.todo.length > 0) {
      while (tileGate.paused) await new Promise<void>((res) => setTimeout(res, 250));
      for (const m of q.todo.splice(0, BATCH)) {
        try {
          const bytes = await r.readback([layer(a), { ...layer(b), transition: { id: m.id, params: defaultValues(m), progress: 0.5, time: 0.5 } }], seq, seq);
          g.putImageData(new ImageData(new Uint8ClampedArray(bytes.slice(0, TILE_W * TILE_H * 4)), TILE_W, TILE_H), 0, 0);
          done.set(m.id, flat.toDataURL("image/jpeg", 0.7));
        } catch { /* this card stays word-only */ }
      }
      subs.forEach((f) => f());
      await new Promise<void>((res) => setTimeout(res, 0));
    }
  } catch { q.todo.length = 0; } finally { r?.dispose(); q.running = false; }
}

/** Tiles (transition id -> JPEG data URL) for `manifests` between the pictures of `from` (null: the stock picture) and `to`. */
export function useTransitionTiles(from: Pick<MediaRef, "hash" | "uri"> | null, to: Pick<MediaRef, "hash" | "uri"> | null, manifests: readonly EffectManifest[]): ReadonlyMap<string, string> {
  const [, tick] = useState(0);
  const [pics, setPics] = useState<{ key: string; a: Pic; b: Pic } | null>(null);
  const fa = from ? fingerprint(from) : "stock", fb = to ? fingerprint(to) : "stock";
  const refs = useRef({ from, to });
  refs.current = { from, to };
  useEffect(() => {
    let live = true;
    void Promise.all([clipPicture(refs.current.from), clipPicture(refs.current.to)]).then(([a, b]) => { if (live) setPics({ key: `${fa}>${fb}`, a, b }); }).catch(() => undefined);
    return () => { live = false; };
  }, [fa, fb]);
  const ids = manifests.map((m) => m.id).join("|");
  useEffect(() => {
    if (!pics || manifests.length === 0) return;
    const done = tTiles.get(pics.key) ?? new Map<string, string>();
    tTiles.set(pics.key, done);
    const q = tQueues.get(pics.key) ?? { todo: [], running: false };
    tQueues.set(pics.key, q);
    for (const m of manifests) if (!done.has(m.id) && !q.todo.some((x) => x.id === m.id)) q.todo.push(m);
    void pumpTransitions(pics.key, pics.a, pics.b);
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, [pics, ids]);
  return (pics && tTiles.get(pics.key)) || EMPTY;
}
