import { MediaDecodeError, fingerprintFile, fingerprintSize, newProject, type Editing, type Engine, type MediaKind, type Op, type Project } from "@app/engine-client";
import { usageWait } from "../usage/capture";
import { markFirstImport } from "./importBatch";
import { useCallback, useEffect, useRef, useState } from "react";
import { probeFile } from "./probe";
import { FormatRefusal, looksDamaged, type FormatNote } from "./formats";
import { TICKS, classify, landingStart, pictureEnd, sentence, clipCount, extOf, importOps, insertOps, sequenceIsUnset, dropInsertOps, mediaRef, newId, type Probed } from "./plan";
import { allowAll, handleState, loadHandle, pathOf, saveHandle, type Source } from "./sources";
import { askPersistent, canKeep, keepCopy, keptSupported } from "./kept";
import { loadPoster, savePoster } from "./posterCache";
import { useProjectStore, useStore } from "../store/projectStore";
import { noteImportFailure } from "../errorScreen/crash";

export type BinStatus = "probing" | "ready" | "unsupported" | "offline";

/** A card the reopen loop may still settle: offline, or still being opened (W1-6). */
const isWaiting = (i: BinItem): boolean => i.status === "offline" || (i.status === "probing" && !!i.opening);

/** One card in the bin. `id` is the project's media id for ready/offline items. */
export interface BinItem {
  id: string;
  name: string;
  kind: MediaKind;
  size: number;
  status: BinStatus;
  /** Why it could not be imported (status `unsupported`), already fit to show. */
  message?: string;
  durationTicks?: number | null;
  width?: number;
  height?: number;
  codec?: string;
  poster?: string;
  hasAudio?: boolean;
  uri?: string;
  /** Offline, but the browser still holds the file's handle: it only needs the person's permission ("Allow access"), the file is not missing. */
  needsPermission?: boolean;
  /** While a copy of the file is being saved on this device (0..1, only shown for big files); undefined otherwise. */
  keeping?: number;
  /** For an `unsupported` card: the engine's own sentence, behind "Details" (the card itself keeps two short lines). */
  details?: string;
  /** A reopened project's card (status `probing`, "Reading…") whose file is still being looked for (W1-6): never "File not found" before that fails. */
  opening?: boolean;
}

/** Strings the hook needs (the UI passes `t`-built text so this file stays free of i18n). */
export interface BinText {
  notMedia: (name: string) => string;
  /** Codec or container the device cannot decode. `detail` is the engine's own sentence. */
  unsupported: (name: string, ext: string, detail: string) => string;
  /** A file in a container every platform opens that still failed (FF-2): damaged or incomplete, with the next step. Falls back to `unsupported` / `failed`. */
  damaged?: (name: string) => string;
  failed: (name: string, ext: string) => string;
  /** A file the support matrix refuses (formats.ts): the codec or format named in plain words, and the next step. Falls back to `unsupported`. */
  refusal?: (r: FormatRefusal) => string;
  /** A file that imported, but not as the person may expect (an animated GIF comes in as a still). */
  note?: (n: FormatNote) => void;
  imported: (count: number) => string;
  /** What Undo / Redo call the import step of this file ("import of clip.mp4"). */
  importLabel: (name: string) => string;
  announce: (message: string) => void;
  /** A file that was refused, shown where the person can see it (the Media sheet may have closed on a phone). */
  refused?: (message: string) => void;
  /** An import finished: what came in, and whether it was put on the timeline (else it is only in the bin and the person is told how to add it). */
  result?: (r: { ids: string[]; names: string[]; placed: boolean; /** The imported items that are only in the bin (a video imported into a project that already has clips). */ binOnly: string[] }) => void;
}

/** Where an import goes. `place`: onto the timeline as well (a drop on the timeline); otherwise it lands there only when the timeline is empty. */
/** FU-30: the project's first song starts at 0:00 (a playhead left somewhere by the person's looking around made it begin late); later songs go at the playhead. A clip of a sound-only file on any track counts as music. */
function hasMusic(p: Project): boolean {
  const audio = new Set(p.media.filter((m) => m.kind === "audio").map((m) => m.id));
  return p.sequences.some((q) => q.tracks.some((t) => t.clips.some((c) => audio.has(c.media))));
}

export interface ImportOptions { place?: boolean; /** Where sound-only files start (ticks) instead of the playhead: a voice-over take lands where recording began (M3 T2-05). */ at?: number }

interface Live { file: File; probed: Probed }

/** How picking a file again for one media ended. */
export type RelinkResult = "found" | "wrong-file" | "no-file";

/**
 * The project's media list and the import flow. The engine owns the project and the shared store (`store/projectStore.ts`) mirrors it: every
 * change is an edit op through the store, so undo, redo and crash recovery cover imports and every panel follows. This hook owns the files,
 * posters and bin state, and re-derives the bin's cards whenever the shared project changes (so undo of an import removes its card).
 * Changes are queued so concurrent drops cannot interleave.
 */
export function useMediaBin(engine: Engine | null, ed: Editing | null, opened: boolean, name: string, text: BinText) {
  const [items, setItems] = useState<BinItem[]>([]);
  const shownPosters = useRef(new Set<string>()); // ids whose card has its picture: not read from the poster cache again on every edit
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const live = useRef(new Map<string, Live>());
  /** Cards of media that left the project (undo of an import) kept so redo brings them back whole, poster included. */
  const cards = useRef(new Map<string, BinItem>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const posters = useRef(new Set<string>());
  /** Files dropped before the project is open (the editing session starts asynchronously): imported as soon as it is. */
  const pending = useRef<Source[]>([]);
  const importRef = useRef<(s: Source[], o?: ImportOptions) => Promise<void>>(() => Promise.resolve());
  /** Offline media the browser can reopen once the person allows it (see `allowAccess`). */
  const permission = useRef(new Set<string>());
  /** The reopen attempt failed: only now does the card say the file is missing. */
  const settleMissing = useCallback((id: string) => {
    setItems((all) => all.map((i) => (i.id === id && i.status === "probing" && i.opening ? { ...i, status: "offline", opening: undefined } : i)));
  }, []);
  const textRef = useRef(text);
  textRef.current = text;
  const nameRef = useRef(name);
  nameRef.current = name;

  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(job, job);
    queue.current = next.catch(() => undefined);
    return next;
  }, []);

  const adopt = useCallback(async (p: Project) => {
    const known = new Set(p.media.map((m) => m.id));
    setItems((all) => {
      for (const i of all) if (i.status === "ready" && !known.has(i.id)) cards.current.set(i.id, i);
      const kept = all.filter((i) => (i.status === "probing" && !i.opening) || i.status === "unsupported" || known.has(i.id));
      const have = new Set(kept.map((i) => i.id));
      const fresh = p.media.filter((m) => !have.has(m.id)).map<BinItem>((m) => cards.current.get(m.id) ?? ({
        id: m.id, name: m.name, kind: m.kind, size: fingerprintSize(m.hash ?? "") ?? 0, status: "probing", opening: true, durationTicks: m.duration, uri: m.uri, // W1-6: "Reading…" until the reopen below has failed
      }));
      return [...fresh, ...kept];
    });
    // Posters come back from the device's poster cache at once, before any file is read or any permission asked.
    for (const m of p.media) {
      if (shownPosters.current.has(m.id)) continue;
      void loadPoster(m).then((url) => {
        if (!url) return;
        posters.current.add(url);
        // Audit 2 R14: React may run this updater later (batched), so whether the URL was used is known only inside it. Revoking right after
        // `setItems` threw away URLs that the updater then put on the card: broken pictures after a reload.
        setItems((all) => {
          let used = false;
          const next = all.map((i) => { if (i.id !== m.id || i.poster) return i; used = true; return { ...i, poster: url }; });
          if (used) shownPosters.current.add(m.id);
          else queueMicrotask(() => { URL.revokeObjectURL(url); posters.current.delete(url); });
          return used ? next : all;
        });
      });
    }
    // A reopened project: files whose stored handle still has permission come back by themselves; the rest show "Relink".
    for (const m of p.media) {
      try {
        // Already loaded by the preview or the sound (fileOf) while this loop awaited earlier files: the card must say so too (M2.1 R-02, audit
        // PHONE-2: a reloaded MP3 stayed "Media missing" because the audio side read it first).
        const loaded = live.current.get(m.id);
        if (loaded) { setItems((all) => all.map((i) => (i.id === m.id && isWaiting(i) ? { ...i, status: "ready", opening: undefined, size: loaded.file.size } : i))); continue; }
        // Another project opened in this window: a file already open under the same name (and the size the fingerprint records) is the same file.
        const same = [...live.current.values()].find((l) => l.file.name === m.name && (!m.hash || fingerprintSize(m.hash) === l.file.size));
        if (same) {
          live.current.set(m.id, same);
          setItems((all) => all.map((i) => (i.id === m.id && isWaiting(i) ? { ...i, status: "ready", opening: undefined, size: same.file.size } : i)));
          continue;
        }
        const state = await handleState(m.uri);
        if (state === "prompt") { permission.current.add(m.id); setItems((all) => all.map((i) => (i.id === m.id && isWaiting(i) ? { ...i, status: "offline", opening: undefined, needsPermission: true } : i))); continue; }
        const file = state === "granted" ? await loadHandle(m.uri, false, m.name) : null;
        // A file found by its stored path must still be the same file (size from the fingerprint); otherwise it shows "Relink".
        const sameSize = !m.uri.startsWith("path:") || !m.hash || fingerprintSize(m.hash) === file?.size;
        if (file && sameSize) { setItems((all) => all.map((i) => (i.id === m.id && isWaiting(i) ? { ...i, status: "ready", opening: undefined, size: file.size } : i))); }
      } catch { /* fails soft: the card then says the file is missing */ } finally { settleMissing(m.id); } // no-op once the file was found
    }
  }, [settleMissing]);

  // Without a persistence session (storage unavailable) the bare engine needs a project to edit: open an empty one, then read it into the store.
  useEffect(() => {
    if (!ed || opened) return;
    let alive = true;
    void enqueue(async () => { if (alive) { await ed.open(newProject(nameRef.current)); await store.reload(); } }).catch(() => undefined);
    return () => { alive = false; };
  }, [ed, opened, store, enqueue]);

  // The shared project changed (import, undo, redo, recovery): the cards follow it. Files dropped before the project was there come in now.
  useEffect(() => {
    if (!project) return;
    let alive = true;
    void adopt(project).then(() => { const early = pending.current.splice(0); if (alive && early.length > 0) void importRef.current(early); });
    return () => { alive = false; };
  }, [project, adopt]);

  useEffect(() => { const urls = posters.current; return () => urls.forEach((u) => URL.revokeObjectURL(u)); }, []);

  const patch = useCallback((id: string, change: Partial<BinItem>) => setItems((all) => all.map((i) => (i.id === id ? { ...i, ...change } : i))), []);


  /** The file behind a media entry: the live one, else (reopened project) the stored handle, probed on first use. */
  const fileFor = useCallback(async (id: string, uri: string, kind: MediaKind, name?: string): Promise<Live | null> => {
    const have = live.current.get(id);
    if (have) return have;
    const file = await loadHandle(uri, false, name);
    if (!file || !engine) return null;
    const l = { file, probed: (await probeFile(engine, file, kind)).probed };
    live.current.set(id, l);
    return l;
  }, [engine]);

  /** The playhead in ticks (the store keeps frames). */
  const playheadTicks = useCallback((cur: Project): number => {
    const r = cur.sequences[0]?.frame_rate ?? { num: 30, den: 1 };
    return Math.round((store.getState().playhead * TICKS * r.den) / r.num);
  }, [store]);

  /** Ops for putting a media item on the timeline by the one landing rule (`landingStart`): a picture after the last picture on V1, sound at `start` or the playhead. */
  const timelineOps = useCallback(async (cur: Project, id: string, start?: number, track?: string): Promise<Op[] | null> => {
    const ref = cur.media.find((m) => m.id === id);
    const l = ref && (await fileFor(id, ref.uri, ref.kind, ref.name));
    if (!ref || !l) return null;
    return insertOps(cur, ref, l.probed, landingStart(cur, ref, { start, playhead: playheadTicks(cur), track }), undefined, track);
  }, [fileFor, playheadTicks]);

  const importSources = useCallback(async (sources: Source[], opts?: ImportOptions): Promise<void> => {
    if (sources.length === 0) return;
    if (!engine || !ed) {
      // Not ready yet: keep the files and try again shortly with the latest import (a caller may hold this one from before the engine was ready, so a
      // later project change is not a given: M5P-49, an early "Try the sample" waited for one forever).
      pending.current.push(...sources);
      window.setTimeout(() => { const early = pending.current.splice(0); if (early.length > 0) void importRef.current(early); }, 250);
      return;
    }
    const t = textRef.current;
    const t0 = performance.now(); // the usage log's "import" wait: from the pick to every file read and placed
    // Show every card at once, probe them one after another so the first import is deterministic.
    const rows = sources.map((s) => ({ s, kind: classify(s.file.name, s.file.type), id: newId() }));
    for (const r of rows) if (!r.kind) t.refused?.(t.notMedia(r.s.file.name));
    setItems((all) => [
      ...rows.map<BinItem>((r) => r.kind
        ? { id: r.id, name: r.s.file.name, kind: r.kind, size: r.s.file.size, status: "probing" }
        : { id: r.id, name: r.s.file.name, kind: "video", size: r.s.file.size, status: "unsupported", message: t.notMedia(r.s.file.name) }),
      ...all,
    ]);
    // One rule everywhere: a file always lands in the bin. Pictures also go on the timeline when it is empty or the person dropped them there; sound-only files
    // (music) go on the timeline too when the project already has clips ("add music" is the headline task, FIRST-1). Where: `landingStart`.
    const startProject = store.getState().project ?? (await ed.project());
    const emptyTimeline = clipCount(startProject) === 0;
    const place = !!opts?.place || emptyTimeline;
    // Pictures of a batch go one after another at the end of V1 (sound never moves that point); sound-only files start with the batch, under its pictures,
    // or at the playhead when the batch has no picture that goes on the timeline (UX r16).
    const batchStart = place && rows.some((r) => r.kind && r.kind !== "audio") ? pictureEnd(startProject) : opts?.at ?? (hasMusic(startProject) ? playheadTicks(startProject) : 0);
    // Which file sets the canvas: the batch's first video when it has one (a photo picked first must not make the project 4:3), else its first picture.
    const unset = sequenceIsUnset(startProject);
    const batchVideo = rows.some((r) => r.kind === "video");
    let adoptDone = false;
    const ids: string[] = [];
    const names: string[] = [];
    let placed = false;
    const binOnly: string[] = [];
    let imported = 0;
    let refused = rows.filter((r) => !r.kind).length;
    for (const r of rows) {
      if (!r.kind) continue;
      const { s, id, kind } = r;
      await enqueue(async () => {
        try {
          const res = await probeFile(engine, s.file, kind);
          if (res.poster) posters.current.add(res.poster);
          if (res.note) t.note?.(res.note);
          const cur = store.getState().project ?? (await ed.project());
          const path = pathOf(s.file); // desktop: the file stays where it is, the project remembers its path
          // No handle to keep (Safari, Firefox, phones): keep a copy on the device when there is room, so a reload finds the file without a relink.
          const keepable = !s.handle && !path && keptSupported();
          const keep = keepable && (await canKeep(s.file.size));
          // M5 lane AM (low storage): no room for the copy means the file has to be chosen again after a reload; say so now, not after the reload.
          const noRoom = () => t.note?.({ key: "keep.noRoom", values: { name: s.file.name } });
          if (keepable && !keep) noRoom();
          const uri = s.handle ? `fs:${id}` : path ? `path:${path}` : keep ? `kept:${id}` : `file:${s.file.name}:${s.file.size}`;
          if (s.handle) await saveHandle(uri, s.handle);
          const hash = await fingerprintFile(engine, s.file).catch(() => null); // 128 KiB read at most, however big the file
          const ref = mediaRef(id, s.file.name, uri, res.probed, hash);
          live.current.set(id, { file: s.file, probed: res.probed });
          if (res.posterBlob) void savePoster(ref, res.posterBlob);
          // Every file of a drop onto an empty timeline (or onto the timeline) goes there in order; one undo step per file.
          const mayAdopt = unset && !adoptDone && (batchVideo ? res.probed.kind === "video" : res.probed.kind !== "audio");
          if (mayAdopt) adoptDone = true;
          const ops = importOps(cur, ref, res.probed, mayAdopt);
          const here = place || ref.kind === "audio";
          if (here) {
            const withRef: Project = { ...cur, media: [...cur.media, ref] };
            const put = insertOps(withRef, ref, res.probed, ref.kind === "audio" ? batchStart : landingStart(withRef, ref, { playhead: batchStart }));
            if (put) { ops.push(...put); placed = true; }
            else binOnly.push(id);
          } else binOnly.push(id);
          patch(id, { status: "ready", kind: res.probed.kind, durationTicks: res.probed.durationTicks, width: res.probed.width, height: res.probed.height, codec: res.codec, poster: res.poster, hasAudio: res.probed.hasAudio, uri });
          if (emptyTimeline) markFirstImport(id); // sim8 D5: no "Trim to the video" offer about the first import's own sound
          await store.apply(ops, undefined, t.importLabel(s.file.name));
          if (keep) {
            void askPersistent();
            // Saved in a Worker while editing goes on; a copy that cannot be finished (disk full) puts the old "choose the file again" locator back.
            patch(id, { keeping: 0 });
            void keepCopy(s.file, id, (p) => patch(id, { keeping: p })).then((ok) => {
              patch(id, { keeping: undefined });
              if (!ok) noRoom();
              if (!ok) void enqueue(() => store.apply({ op: "set_media", media: id, uri: `file:${s.file.name}:${s.file.size}`, hash })).catch(() => undefined);
            });
          }
          imported++;
          ids.push(id);
          names.push(s.file.name);
        } catch (e) {
          const ext = extOf(s.file.name).toUpperCase();
          const unsupported = e instanceof MediaDecodeError && e.kind === "unsupported";
          const refusal = e instanceof FormatRefusal && t.refusal ? t.refusal(e) : undefined; // names the codec and the next step; the engine's words stay in Details
          // FF-2: an MP4/MOV/WebM... that does not open is damaged or cut short, not an unsupported format: say so and what to do.
          const message = refusal ?? (t.damaged && looksDamaged(ext) ? t.damaged(s.file.name) : unsupported ? t.unsupported(s.file.name, ext, sentence(e.message)) : t.failed(s.file.name, ext));
          patch(id, { status: "unsupported", message, details: e instanceof Error ? sentence(e instanceof FormatRefusal ? e.technical : e.message) : undefined });
          // For "Send report" on the card: the real error and what helps (never the file's name).
          noteImportFailure(id, e, { ext, type: s.file.type || "?", mb: Math.round(s.file.size / 1e5) / 10, guess: kind, error: e instanceof Error ? e.constructor.name : typeof e, ...(e instanceof FormatRefusal ? { technical: e.technical } : {}), ...(e instanceof MediaDecodeError ? { decode: e.kind } : {}) });
          refused++;
          t.announce(message);
          t.refused?.(message);
        }
      });
    }
    // Only what really came in, and never over the top of a refusal: a refused file announced why, and a count would replace that for a screen reader.
    if (imported > 0 && refused === 0) t.announce(t.imported(imported));
    if (imported > 0) t.result?.({ ids, names, placed, binOnly: binOnly.filter((x) => ids.includes(x)) });
    if (imported > 0) usageWait("import", performance.now() - t0);
  }, [engine, ed, store, enqueue, patch]);

  importRef.current = importSources;

  /** `insert` (a drop on the timeline, audit 2 R7): a picture going on the main track goes in where it was dropped, not at the end; when the engine
   *  refuses that (a sound would land on another clip) it goes at the end as before. */
  const addToTimeline = useCallback((id: string, start?: number, track?: string, insert = false): Promise<boolean> => {
    if (!ed) return Promise.resolve(false);
    return enqueue(async () => {
      const cur = store.getState().project ?? (await ed.project());
      const ops = await timelineOps(cur, id, start, track);
      if (!ops) return false;
      const into = insert && start !== undefined ? dropInsertOps(cur, ops, start) : null;
      if (into) {
        const out = await store.apply(into).catch(() => null);
        if (out?.changed) return true;
      }
      await store.apply(ops);
      return true;
    });
  }, [ed, store, enqueue, timelineOps]);

  /**
   * M5 lane AG: put a blank (a black picture the size of the canvas, `timeline/blank.ts`) on the timeline. `plan` gets the project with the blank's
   * media in it and that media's id, and returns the timeline ops (null = refused, nothing changes). The picture is made once per project and size,
   * saved like any import (a kept copy on the device), and reused by every later blank. The media entry and the edit are ONE undo step.
   */
  const addBlank = useCallback((plan: (cur: Project, media: string) => Op[] | null, label: string, picture: (w: number, h: number) => Promise<File>, fileName: string): Promise<boolean> => {
    if (!engine || !ed) return Promise.resolve(false);
    return enqueue(async () => {
      const cur = store.getState().project ?? (await ed.project());
      const seq = cur.sequences[0];
      const w = seq?.resolution.width || 1920, h = seq?.resolution.height || 1080;
      let have: string | null = null;
      for (const m of cur.media) {
        if (m.kind !== "image" || m.name !== fileName) continue;
        const l = await fileFor(m.id, m.uri, m.kind, m.name).catch(() => null);
        if (l && (!l.probed.width || !l.probed.height || l.probed.width * h === l.probed.height * w)) { have = m.id; break; }
      }
      if (have) {
        const ops = plan(cur, have);
        if (!ops || ops.length === 0) return false;
        await store.apply(ops, undefined, label);
        return true;
      }
      const file = await picture(w, h);
      const id = newId();
      const res = await probeFile(engine, file, "image");
      const keep = keptSupported() && (await canKeep(file.size));
      const uri = keep ? `kept:${id}` : `file:${file.name}:${file.size}`;
      const hash = await fingerprintFile(engine, file).catch(() => null);
      const ref = mediaRef(id, file.name, uri, res.probed, hash);
      const pre = importOps(cur, ref, res.probed, false);
      const ops = plan({ ...cur, media: [...cur.media, ref] }, id);
      if (!ops || ops.length === 0) { if (res.poster) URL.revokeObjectURL(res.poster); return false; }
      live.current.set(id, { file, probed: res.probed });
      if (res.poster) posters.current.add(res.poster);
      if (res.posterBlob) void savePoster(ref, res.posterBlob);
      setItems((all) => [{ id, name: file.name, kind: "image", size: file.size, status: "ready", durationTicks: null, width: res.probed.width, height: res.probed.height, codec: res.codec, poster: res.poster, hasAudio: false, uri }, ...all]);
      await store.apply([...pre, ...ops], undefined, label);
      if (keep) void keepCopy(file, id, () => undefined).then((ok) => { if (!ok) void enqueue(() => store.apply({ op: "set_media", media: id, uri: `file:${file.name}:${file.size}`, hash })).catch(() => undefined); });
      return true;
    });
  }, [engine, ed, store, enqueue, fileFor]);

  const remove = useCallback((id: string) => {
    setItems((all) => {
      const gone = all.find((i) => i.id === id);
      if (gone?.poster) { URL.revokeObjectURL(gone.poster); posters.current.delete(gone.poster); }
      shownPosters.current.delete(id);
      return all.filter((i) => i.id !== id);
    });
  }, []);

  /**
   * Reconnects a file whose bytes are not available (reopened project, revoked permission): the stored handle (asks for permission), or the
   * `source` the user picked. It must be the same file (fingerprint, else name). A moved file's new location is recorded with `set_media`.
   * Says how it ended: `found`, `wrong-file` (a different file was picked) or `no-file` (nothing to read).
   */
  const relinkWhy = useCallback(async (id: string, source?: Source): Promise<RelinkResult> => {
    const ref = store.getState().project?.media.find((m) => m.id === id);
    if (!ref || !engine || !ed) return "no-file";
    const file = source?.file ?? (await loadHandle(ref.uri, true));
    if (!file) return "no-file";
    const same = ref.hash ? (fingerprintSize(ref.hash) === file.size && (await fingerprintFile(engine, file)) === ref.hash) : file.name === ref.name;
    if (!same) return "wrong-file";
    const probed = (await probeFile(engine, file, ref.kind)).probed;
    live.current.set(id, { file, probed });
    if (source?.handle) {
      const uri = `fs:${id}`;
      await saveHandle(uri, source.handle);
      if (uri !== ref.uri) await enqueue(() => store.apply({ op: "set_media", media: id, uri, hash: ref.hash ?? null }));
    }
    permission.current.delete(id);
    patch(id, { status: "ready", opening: undefined, size: file.size, needsPermission: false });
    // Android audit (2026-12-31): a file picked again with no handle (phones, Safari, Firefox) was only held in memory, so the project was missing it
    // again after every reload. Now it is kept on the device like a fresh import, when there is room.
    if (source && !source.handle && !pathOf(file) && keptSupported() && (await canKeep(file.size))) {
      const uri = `kept:${id}`;
      if (uri !== ref.uri) await enqueue(() => store.apply({ op: "set_media", media: id, uri, hash: ref.hash ?? null })).catch(() => undefined);
      void askPersistent();
      patch(id, { keeping: 0, uri });
      void keepCopy(file, id, (p) => patch(id, { keeping: p })).then((ok) => {
        patch(id, { keeping: undefined });
        if (!ok) void enqueue(() => store.apply({ op: "set_media", media: id, uri: `file:${file.name}:${file.size}`, hash: ref.hash ?? null })).catch(() => undefined);
      });
    }
    return "found";
  }, [engine, ed, store, enqueue, patch]);
  const relink = useCallback((id: string, source?: Source): Promise<boolean> => relinkWhy(id, source).then((r) => r === "found"), [relinkWhy]);

  /**
   * "Allow access": the browser kept every file's handle but asks again after a reload. One click asks for all of them at once (every prompt starts
   * inside this click, before any await), then the granted files come back ready. Resolves to how many came back and how many were waiting.
   */
  const allowAccess = useCallback((): Promise<{ done: number; total: number }> => {
    const refs = (store.getState().project?.media ?? []).filter((m) => permission.current.has(m.id));
    const asked = allowAll(refs.map((m) => m.uri));
    return asked.then(async (granted) => {
      let done = 0;
      for (const m of refs) {
        if (!granted.includes(m.uri)) continue;
        const file = await loadHandle(m.uri);
        if (!file) continue;
        permission.current.delete(m.id);
        patch(m.id, { status: "ready", opening: undefined, size: file.size, needsPermission: false });
        done++;
      }
      return { done, total: refs.length };
    });
  }, [store, patch]);

  /**
   * A reopened project's offline media, matched to the files the person picked: by name (and size, from the fingerprint), else by size alone, since a
   * phone's picker can hand the same video back under another name (Android audit 2026-12-31). Each match is verified like a single relink (fingerprint).
   * Returns how many came back.
   */
  const relinkMany = useCallback(async (sources: Source[]): Promise<number> => {
    let n = 0;
    const used = new Set<Source>();
    for (const ref of store.getState().project?.media ?? []) {
      if (live.current.has(ref.id)) continue;
      const size = fingerprintSize(ref.hash ?? "");
      const free = sources.filter((s) => !used.has(s));
      const byName = free.filter((s) => s.file.name.toLowerCase() === ref.name.toLowerCase() && (size === null || size === s.file.size));
      const bySize = ref.hash && size !== null ? free.filter((s) => s.file.size === size && !byName.includes(s)) : [];
      for (const match of [...byName, ...bySize]) {
        if ((await relinkWhy(ref.id, match).catch(() => "no-file" as const)) !== "found") continue;
        used.add(match);
        n += 1;
        break;
      }
    }
    return n;
  }, [store, relinkWhy]);

  /** The file behind a media item (for the preview's decoders), or null while it is offline. */
  const fileOf = useCallback(async (id: string): Promise<File | null> => {
    const ref = store.getState().project?.media.find((m) => m.id === id);
    return ref ? (await fileFor(id, ref.uri, ref.kind, ref.name))?.file ?? null : null;
  }, [store, fileFor]);

  /** Ids of the media whose file is readable now (ready cards), as a stable string: consumers re-request derived data when it changes. */
  const readyIds = items.filter((i) => i.status === "ready").map((i) => i.id).sort().join(",");
  return { items, readyIds, importSources, addToTimeline, addBlank, remove, relink, relinkWhy, relinkMany, allowAccess, fileOf };
}
