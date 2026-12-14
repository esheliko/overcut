/**
 * Copies of imported files kept on the device (OPFS), for browsers that cannot keep a file handle (Safari, Firefox, phones): a reload finds the media
 * again with no relink. `docs/adr/0015-media-copies.md`. Everything fails soft: where OPFS or a Worker is missing, or the budget is spent, the file is
 * simply not kept and today's relink flow applies. Nothing here touches the network.
 */
import { KEEP_CHUNK_BYTES, fitsBudget, keepLimit, keptKey, unfinishedList, unusedKeys, type KeptEntry, type KeptMeta, type OtherUse, type Unfinished } from "./keep-plan";

const DIR = "overcut-media";

let owner = "";
/** The open project's id: written next to each new copy, so "Remove unused media copies" knows whose it is. */
export const setKeptOwner = (id: string | null): void => { owner = id ?? ""; };
export const getKeptOwner = (): string | null => owner || null;

export const keptSupported = (): boolean =>
  typeof navigator !== "undefined" && !!navigator.storage && typeof navigator.storage.getDirectory === "function" && typeof Worker !== "undefined";

async function dir(create = false): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create });
  } catch { return null; }
}

/** Every complete copy: its file and its sidecar agree on the size. A copy cut short has no sidecar and is not listed. */
export async function listKept(): Promise<KeptEntry[]> {
  const d = (await dir()) as (FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }) | null;
  if (!d) return [];
  const out: KeptEntry[] = [];
  try {
    for await (const h of d.values()) {
      if (h.kind !== "file" || h.name.endsWith(".json") || h.name.endsWith(".part")) continue;
      try {
        const size = (await (h as FileSystemFileHandle).getFile()).size;
        const meta = JSON.parse(await (await (await d.getFileHandle(`${h.name}.json`)).getFile()).text()) as KeptMeta;
        if (meta.size === size) out.push({ key: h.name, size, meta });
      } catch { /* incomplete: skipped (and removed by the next "free space") */ }
    }
  } catch { /* unreadable: nothing is listed */ }
  return out;
}

export interface KeptUse { used: number; limit: number; count: number; persisted: boolean }
export async function keptUse(): Promise<KeptUse> {
  const entries = await listKept();
  let quota: number | null = null;
  let persisted = false;
  try { quota = (await navigator.storage.estimate()).quota ?? null; persisted = (await navigator.storage.persisted?.()) ?? false; } catch { /* unknown */ }
  return { used: entries.reduce((n, e) => n + e.size, 0), limit: keepLimit(quota), count: entries.length, persisted };
}

/** Would a file of this size be kept now? (Room in the budget and a place to put it.) */
export async function canKeep(size: number): Promise<boolean> {
  if (!keptSupported()) return false;
  try {
    const u = await keptUse();
    const est = await navigator.storage.estimate();
    const quota = est.quota ?? null;
    return fitsBudget(size, { used: u.used, quota, free: quota !== null && est.usage !== undefined ? quota - est.usage : null });
  } catch { return false; }
}

/**
 * The kept file for a `kept:` uri, renamed to the media's name. A copy cut short (a reload while it was being saved) comes back from the picked file
 * the browser remembered for it, and the copy goes on in the background from where it stopped. `null` when neither is there.
 */
export async function loadKept(uri: string, name?: string): Promise<File | null> {
  const key = keptKey(uri);
  if (!key) return null;
  const d = await dir();
  if (!d) return null;
  try {
    const f = await (await d.getFileHandle(key)).getFile();
    const meta = JSON.parse(await (await (await d.getFileHandle(`${key}.json`)).getFile()).text()) as KeptMeta;
    if (meta.size !== f.size) return null;
    return new File([f], name ?? meta.name, { type: f.type, lastModified: f.lastModified });
  } catch { /* not finished: try the remembered source */ }
  const src = await recallSource(key);
  if (!src) return null;
  if (!running.has(key)) void keepCopy(src.file, key, undefined, src.meta);
  return new File([src.file], name ?? src.meta.name, { type: src.file.type, lastModified: src.file.lastModified });
}

// ---- the picked file behind a copy that is still running (IndexedDB) ---------------------------------------------------------------
// Chromium stores a picked File in IndexedDB as a reference to the file on disk (milliseconds, no bytes copied), so after a reload the copy can go on
// from its committed length. Browsers that would copy the bytes instead (the write takes longer than SOURCE_WAIT_MS) are cancelled: there the leave
// warning is the protection, and a copy cut short needs the file picked again. Removed as soon as the copy is finished.

const SOURCE_DB = "overcut-keep";
const SOURCE_STORE = "sources";
const SOURCE_WAIT_MS = 400;
interface SourceRow { file: File; meta: KeptMeta }

function sourceDb(): Promise<IDBDatabase> {
  return new Promise((ok, bad) => {
    const r = indexedDB.open(SOURCE_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(SOURCE_STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
}

async function rememberSource(key: string, row: SourceRow): Promise<boolean> {
  try {
    const d = await sourceDb();
    try {
      return await new Promise<boolean>((ok) => {
        const tx = d.transaction(SOURCE_STORE, "readwrite");
        const late = setTimeout(() => { try { tx.abort(); } catch { /* already done */ } }, SOURCE_WAIT_MS);
        tx.objectStore(SOURCE_STORE).put(row, key);
        tx.oncomplete = () => { clearTimeout(late); ok(true); };
        tx.onabort = tx.onerror = () => { clearTimeout(late); ok(false); };
      });
    } finally { d.close(); }
  } catch { return false; }
}

async function recallSource(key: string): Promise<SourceRow | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const d = await sourceDb();
    const row = await new Promise<SourceRow | undefined>((ok, bad) => {
      const r = d.transaction(SOURCE_STORE).objectStore(SOURCE_STORE).get(key);
      r.onsuccess = () => ok(r.result as SourceRow | undefined);
      r.onerror = () => bad(r.error);
    });
    d.close();
    if (!row || !(row.file instanceof Blob)) return null;
    await row.file.slice(0, 1).arrayBuffer(); // still readable (the file was not moved or deleted)
    return row;
  } catch { return null; }
}

async function forgetSource(key: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const d = await sourceDb();
    await new Promise<void>((ok) => {
      const tx = d.transaction(SOURCE_STORE, "readwrite");
      tx.objectStore(SOURCE_STORE).delete(key);
      tx.oncomplete = tx.onerror = tx.onabort = () => ok();
    });
    d.close();
  } catch { /* nothing remembered */ }
}

// ---- copies still running: the "copy not finished" note and the leave warning ------------------------------------------------------

const running = new Map<string, { name: string; size: number; done: number }>();
const listeners = new Set<(u: Unfinished[]) => void>();
const warnLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };

function changed() {
  if (typeof window !== "undefined") {
    if (running.size > 0) addEventListener("beforeunload", warnLeave);
    else removeEventListener("beforeunload", warnLeave);
  }
  const now = unfinishedList(running);
  for (const l of listeners) l(now);
}

/** Copies not finished yet, now. */
export const unfinishedCopies = (): Unfinished[] => unfinishedList(running);
/** Calls `cb` whenever a copy starts, moves on or ends. Returns the unsubscribe. */
export function onUnfinished(cb: (u: Unfinished[]) => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Test hook: where each copy of this page started (0 = from the beginning, more = resumed), by key. A few numbers per session. */
const testStarts = new Map<string, number>();
if (typeof window !== "undefined") (window as unknown as { __overcutKeepStarts?: Map<string, number> }).__overcutKeepStarts = testStarts;

/** Test hook: ms the worker waits after each chunk (`localStorage["overcut:keep-slow"]`), so a smoke test can reload in the middle of a copy. */
const slowMs = (): number => { try { return Number(localStorage.getItem("overcut:keep-slow")) || 0; } catch { return 0; } };

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { done(ok: boolean): void; progress?(p: number): void; from?(at: number): void }>();
function pool(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./keep-worker.ts", import.meta.url), { type: "module", name: "keep-media" });
  w.onmessage = (e: MessageEvent<{ id: number; progress?: number; from?: number; ok?: true; err?: string }>) => {
    const p = waiting.get(e.data.id);
    if (!p) return;
    if (e.data.from !== undefined) p.from?.(e.data.from);
    if (e.data.progress !== undefined) return p.progress?.(e.data.progress);
    waiting.delete(e.data.id);
    p.done(e.data.ok === true);
  };
  w.onerror = () => { for (const p of waiting.values()) p.done(false); waiting.clear(); worker = null; };
  return (worker = w);
}

/**
 * Copies `file` into storage under `key` (streamed in a Worker, in chunks with a committed-length record). Resolves to whether the copy is complete.
 * `onProgress` gets 0..1 for big files. While it runs the page asks before it is left; if it is left anyway, the next open goes on from where it stopped.
 */
export function keepCopy(file: File, key: string, onProgress?: (p: number) => void, known?: KeptMeta): Promise<boolean> {
  if (!keptSupported()) return Promise.resolve(false);
  const meta: KeptMeta = known ?? { name: file.name, size: file.size, owner };
  running.set(key, { name: meta.name, size: file.size, done: 0 });
  changed();
  const progress = (p: number) => {
    const r = running.get(key);
    if (r) { r.done = Math.round(p * r.size); changed(); }
    onProgress?.(p);
  };
  // Only a big copy is worth remembering the file for: a small one is finished long before anyone could reload.
  const remembered = known ? Promise.resolve(true) : file.size >= 2 * KEEP_CHUNK_BYTES ? rememberSource(key, { file, meta }) : Promise.resolve(false);
  return new Promise<boolean>((done) => {
    const id = next++;
    waiting.set(id, { done, progress, from: (at) => testStarts.set(key, at) });
    try { pool().postMessage({ id, key, file, meta: JSON.stringify(meta), slow: slowMs() }); } catch { waiting.delete(id); done(false); }
  }).then(async (ok) => {
    running.delete(key);
    changed();
    if (await remembered) await forgetSource(key);
    return ok;
  });
}

/** Asks the browser not to evict the site's storage (the copies and the projects). Best effort; the answer is shown in the bin. */
export const askPersistent = (): Promise<boolean> => navigator.storage?.persist?.().catch(() => false) ?? Promise.resolve(false);

/** Keys of copies that were cut short (a `.part` record and no sidecar yet). */
async function partKeys(): Promise<string[]> {
  const d = (await dir()) as (FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }) | null;
  const out: string[] = [];
  try { if (d) for await (const n of d.keys()) if (n.endsWith(".part")) out.push(n.slice(0, -5)); } catch { /* unreadable */ }
  return out;
}

export async function removeKept(keys: readonly string[]): Promise<void> {
  const d = await dir();
  if (!d) return;
  for (const k of keys) {
    await d.removeEntry(k).catch(() => undefined);
    await d.removeEntry(`${k}.json`).catch(() => undefined);
    await d.removeEntry(`${k}.part`).catch(() => undefined);
    await forgetSource(k);
  }
}

/** "Remove unused media copies": copies the open project does not use (and copies of deleted projects), never one another project uses. Returns how many bytes were freed. */
export async function freeUnused(inUse: ReadonlySet<string>, projectIds: ReadonlySet<string>, current: string | null, others?: OtherUse): Promise<number> {
  const entries = await listKept();
  const gone = new Set(unusedKeys(entries, inUse, projectIds, current, others));
  // Unfinished copies nobody will finish: not running now and not used by the open project (nor, when that is known, by another one).
  if (!others?.unknown) for (const k of await partKeys()) if (!running.has(k) && !inUse.has(k) && !others?.keys.has(k)) gone.add(k);
  await removeKept([...gone]);
  return entries.filter((e) => gone.has(e.key)).reduce((n, e) => n + e.size, 0);
}
