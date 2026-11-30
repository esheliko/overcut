/// <reference lib="webworker" />
/** Copies a picked file into the origin-private file system, off the UI thread (`docs/adr/0021-media-copies.md`). Works in every browser that has OPFS:
 *  `createSyncAccessHandle` exists in workers everywhere, while `createWritable` on the main thread does not (Safari).
 *  The copy is resumable (M2.1 R-01): after every flushed chunk `<key>.part` records the committed length, so a copy cut short (reload, tab closed)
 *  goes on from there the next time the same file is offered. The sidecar `<key>.json` is written last, so an unfinished copy is never read. */
import { parsePart, recordDue, resumeAt, type KeptMeta, type KeptPart } from "./keep-plan";

interface SyncHandle { write(b: Uint8Array, o: { at: number }): number; read(b: Uint8Array, o: { at: number }): number; getSize(): number; truncate(n: number): void; flush(): void; close(): void }
/** `slow`: test hook (ms to wait after each chunk), so a smoke test can reload in the middle of a copy on any machine. */
type Req = { id: number; key: string; file: File; meta: string; slow?: number };
type Res = { id: number; progress?: number; from?: number; ok?: true; err?: string };

const post = (m: Res) => (self as unknown as Worker).postMessage(m);
const enc = new TextEncoder();

async function sync(dir: FileSystemDirectoryHandle, name: string): Promise<SyncHandle> {
  const fh = await dir.getFileHandle(name, { create: true });
  return (fh as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle();
}

/** Replaces a small file's content in one go (records and sidecars). */
function rewrite(h: SyncHandle, text: string) {
  const b = enc.encode(text);
  h.truncate(0);
  h.write(b, { at: 0 });
  h.flush();
}

async function readPart(dir: FileSystemDirectoryHandle, key: string): Promise<KeptPart | null> {
  try { return parsePart(await (await (await dir.getFileHandle(`${key}.part`)).getFile()).text()); } catch { return null; }
}

/** Same first bytes in the copy and the file: the bytes already on disk really are this file's (a name and size match alone could be another file). */
async function sameHead(h: SyncHandle, file: File, upTo: number): Promise<boolean> {
  const n = Math.min(64 * 1024, upTo);
  if (n === 0) return true;
  const mine = new Uint8Array(n);
  h.read(mine, { at: 0 });
  const theirs = new Uint8Array(await file.slice(0, n).arrayBuffer());
  for (let i = 0; i < n; i++) if (mine[i] !== theirs[i]) return false;
  return true;
}

/** Keys being copied by this worker: a second request for the same key (a resume racing the import) waits for the first instead of writing twice. */
const busy = new Map<string, Promise<void>>();

async function copy(id: number, key: string, file: File, metaText: string, slow: number) {
  const meta = JSON.parse(metaText) as KeptMeta;
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle("overcut-media", { create: true });
  if (await dir.getFileHandle(`${key}.json`).then(() => true, () => false)) {
    // Already finished (by an earlier attempt that this one raced): nothing to do.
    post({ id, ok: true });
    return;
  }
  const data = await sync(dir, key);
  let rec: SyncHandle | null = null;
  try {
    rec = await sync(dir, `${key}.part`);
    const part = await readPart(dir, key);
    let at = resumeAt(part, data.getSize(), file);
    if (at > 0 && !(await sameHead(data, file, at))) at = 0;
    data.truncate(at);
    const record = (n: number) => { data.flush(); rewrite(rec!, JSON.stringify({ name: file.name, size: file.size, owner: part?.owner || meta.owner, committed: n } satisfies KeptPart)); };
    record(at);
    let recorded = at;
    post({ id, progress: at / Math.max(1, file.size), from: at });
    const reader = file.slice(at).stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let off = 0;
      while (off < value.length) {
        const n = data.write(value.subarray(off), { at: at + off });
        if (n <= 0) throw new DOMException("disk full", "QuotaExceededError");
        off += n;
      }
      at += value.length;
      if (recordDue(at, recorded, file.size)) {
        record(at);
        recorded = at;
        post({ id, progress: at / Math.max(1, file.size) });
        if (slow > 0) await new Promise((r) => setTimeout(r, slow));
      }
    }
    if (at !== file.size) throw new DOMException("the file changed while it was copied", "NotReadableError");
    data.flush();
    data.close();
    rec.close();
    rec = null;
    const side = await sync(dir, `${key}.json`);
    try { rewrite(side, JSON.stringify({ ...meta, owner: part?.owner || meta.owner })); } finally { side.close(); }
    await dir.removeEntry(`${key}.part`).catch(() => undefined);
    post({ id, ok: true });
  } finally {
    try { data.close(); } catch { /* closed */ }
    try { rec?.close(); } catch { /* closed */ }
  }
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, key, file, meta, slow = 0 } = e.data;
  const before = busy.get(key) ?? Promise.resolve();
  const run = before.then(() => copy(id, key, file, meta, slow));
  const tail = run.catch(() => undefined);
  busy.set(key, tail);
  try {
    await run;
  } catch (err) {
    // A copy that cannot be finished (disk full, file unreadable) is removed whole: the caller puts the "choose the file again" locator back.
    try {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
      for (const n of [key, `${key}.part`, `${key}.json`]) await dir.removeEntry(n).catch(() => undefined);
    } catch { /* nothing to clean */ }
    post({ id, err: err instanceof Error ? err.name : String(err) });
  } finally {
    if (busy.get(key) === tail) busy.delete(key);
  }
};
