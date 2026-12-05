/**
 * Downloaded models on the web: the origin-private file system, `models/<id>/<version>/<file>` plus `state.json` (docs/features/models.md).
 * Writing needs `createSyncAccessHandle`, which only Workers have in every browser, so `opfsDisk` runs in `worker.ts`; the page only reads
 * (`readState`, `modelFiles`, `storedBytes`) and deletes (`removeStored`).
 */
import type { DiskState, FileWriter, ModelDisk } from "./download";

interface SyncHandle { write(b: Uint8Array, o: { at: number }): number; truncate(n: number): void; flush(): void; close(): void }

const STATE = "state.json";

async function modelsRoot(): Promise<FileSystemDirectoryHandle> {
  return (await navigator.storage.getDirectory()).getDirectoryHandle("models", { create: true });
}

/** The directory `models/<a>/<b>...`; null when it does not exist and `create` is false. */
async function dirAt(path: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  let d = await modelsRoot();
  for (const part of path.split("/")) {
    try {
      d = await d.getDirectoryHandle(part, { create });
    } catch {
      return null;
    }
  }
  return d;
}

/** Registry names can have folders (`onnx/encoder_model.onnx`): stored flat, one encoded name per file. */
const onDisk = (name: string): string => encodeURIComponent(name);

async function fileAt(dir: string, name: string): Promise<File | null> {
  try {
    const d = await dirAt(dir, false);
    return d ? await (await d.getFileHandle(onDisk(name))).getFile() : null;
  } catch {
    return null;
  }
}

export async function readState(dir: string): Promise<DiskState | null> {
  try {
    const f = await fileAt(dir, STATE);
    return f ? (JSON.parse(await f.text()) as DiskState) : null;
  } catch {
    return null;
  }
}

/** The files of a ready model, as Blobs (read lazily by whoever uses them). */
export async function modelFiles(dir: string, names: string[]): Promise<Map<string, Blob>> {
  const out = new Map<string, Blob>();
  for (const n of names) {
    const f = await fileAt(dir, n);
    if (!f) throw new Error(`model file missing: ${n}`);
    out.set(n, f);
  }
  return out;
}

/** Bytes stored for model `id`, every version (what Delete frees). */
export async function storedBytes(id: string): Promise<number> {
  const d = await dirAt(id, false);
  return d ? sizeOf(d) : 0;
}

async function sizeOf(d: FileSystemDirectoryHandle): Promise<number> {
  let n = 0;
  for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (h.kind === "file") n += (await (h as FileSystemFileHandle).getFile()).size;
    else n += await sizeOf(h as FileSystemDirectoryHandle);
  }
  return n;
}

/** Deletes every stored version of model `id`. */
export async function removeStored(id: string): Promise<void> {
  try {
    await (await modelsRoot()).removeEntry(id, { recursive: true });
  } catch (e) {
    if ((e as Error).name !== "NotFoundError") throw e;
  }
}

async function syncHandle(dir: string, name: string): Promise<SyncHandle> {
  const d = await dirAt(dir, true);
  if (!d) throw new Error("cannot create the model folder");
  const fh = await d.getFileHandle(onDisk(name), { create: true });
  return (fh as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle();
}

/** The disk the download state machine writes to (Worker only). */
export const opfsDisk: ModelDisk = {
  size: async (dir, name) => (await fileAt(dir, name))?.size ?? 0,
  async *read(dir, name) {
    const f = await fileAt(dir, name);
    if (!f) return;
    const r = f.stream().getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) return;
      yield value;
    }
  },
  async writer(dir, name, at): Promise<FileWriter> {
    const h = await syncHandle(dir, name);
    let pos = at;
    let since = 0;
    try {
      h.truncate(at);
    } catch (e) {
      h.close();
      throw e;
    }
    return {
      async write(c) {
        h.write(c, { at: pos });
        pos += c.length;
        since += c.length;
        if (since >= 8 << 20) { h.flush(); since = 0; } // what is flushed survives a closed tab, for a resume
      },
      async close() {
        try { h.flush(); } finally { h.close(); }
      },
    };
  },
  async remove(dir, name) {
    try {
      await (await dirAt(dir, false))?.removeEntry(onDisk(name));
    } catch { /* already gone */ }
  },
  state: readState,
  async setState(dir, s) {
    const h = await syncHandle(dir, STATE);
    try {
      const b = new TextEncoder().encode(JSON.stringify(s));
      h.truncate(0);
      h.write(b, { at: 0 });
      h.flush();
    } finally {
      h.close();
    }
  },
};
