import { pickRecord, slotFor, type ExportJobRecord } from "./resume";

/** An append-only chunk log of one job (`resume.ts` format). Synchronous, like the OPFS sync access handle behind it (worker only). */
export interface JobLog {
  size(): number;
  append(bytes: Uint8Array): void;
  /** Makes everything appended so far durable. */
  flush(): void;
  read(at: number, len: number): Uint8Array;
  /** Cuts a log back to the last safe point (drops a segment the killed tab did not finish). */
  truncate(n: number): void;
  close(): void;
}

/** Persisted export jobs (ADR 0018): a record (two slots), the project snapshot and the chunk logs, one folder per job. */
export interface JobStore {
  /** Writes `rec` with the next `seq` into the slot that does not hold the newest record. Returns the written record. */
  writeRecord(rec: ExportJobRecord): Promise<ExportJobRecord>;
  readRecord(id: string): Promise<ExportJobRecord | null>;
  writeProject(id: string, json: string): Promise<void>;
  readProject(id: string): Promise<string | null>;
  openLog(id: string, name: "video" | "audio"): Promise<JobLog>;
  /** Every job with a readable record, newest first. */
  list(): Promise<ExportJobRecord[]>;
  /** Deletes the job's folder (record, snapshot, logs). The output file is the storage's (`ExportStorage.remove`). */
  remove(id: string): Promise<void>;
}

/** For tests and for a platform without OPFS: the same contract, in memory (nothing survives a reload). */
export function memoryJobStore(): JobStore & { files: Map<string, Uint8Array | string> } {
  const files = new Map<string, Uint8Array | string>();
  const store: JobStore & { files: typeof files } = {
    files,
    async writeRecord(rec) {
      const prev = await store.readRecord(rec.id);
      const next = { ...rec, seq: (prev?.seq ?? -1) + 1, updatedAt: Date.now() };
      files.set(`${rec.id}/record-${slotFor(next.seq)}.json`, JSON.stringify(next));
      return next;
    },
    async readRecord(id) {
      return pickRecord([files.get(`${id}/record-0.json`) as string, files.get(`${id}/record-1.json`) as string]);
    },
    async writeProject(id, json) { files.set(`${id}/project.json`, json); },
    async readProject(id) { return (files.get(`${id}/project.json`) as string | undefined) ?? null; },
    async openLog(id, name) {
      const key = `${id}/${name}.log`;
      let buf = (files.get(key) as Uint8Array | undefined) ?? new Uint8Array(0);
      let len = buf.byteLength;
      const save = () => files.set(key, buf.slice(0, len));
      return {
        size: () => len,
        append(b) {
          if (len + b.byteLength > buf.byteLength) { const n = new Uint8Array(Math.max(len + b.byteLength, buf.byteLength * 2)); n.set(buf.subarray(0, len)); buf = n; }
          buf.set(b, len);
          len += b.byteLength;
        },
        flush: save,
        read: (at, n) => buf.slice(at, Math.min(len, at + n)),
        truncate(n) { len = Math.min(len, n); save(); },
        close: save,
      };
    },
    async list() {
      const ids = new Set([...files.keys()].map((k) => k.split("/")[0]!));
      const out: ExportJobRecord[] = [];
      for (const id of ids) { const r = await store.readRecord(id); if (r) out.push(r); }
      return out.sort((a, b) => b.createdAt - a.createdAt);
    },
    async remove(id) { for (const k of [...files.keys()]) if (k.startsWith(`${id}/`)) files.delete(k); },
  };
  return store;
}

const ROOT = "overcut-exports";
const JOBS = "jobs";

interface SyncHandle {
  write(data: Uint8Array, opts: { at: number }): number;
  read(data: Uint8Array, opts: { at: number }): number;
  truncate(size: number): void;
  flush(): void;
  getSize(): number;
  close(): void;
}
type FileHandleWithSync = { createSyncAccessHandle?(): Promise<SyncHandle>; createWritable(): Promise<FileSystemWritableFileStream> };

async function jobsDir(create: boolean): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(ROOT, { create });
  return dir.getDirectoryHandle(JOBS, { create });
}

async function readText(dir: FileSystemDirectoryHandle, name: string): Promise<string | null> {
  try {
    return await (await (await dir.getFileHandle(name)).getFile()).text();
  } catch {
    return null;
  }
}

/** Writes a small file whole: through a sync handle in a worker (flushed before it returns), else a writable stream. */
async function writeText(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const fh = (await dir.getFileHandle(name, { create: true })) as unknown as FileHandleWithSync;
  const bytes = new TextEncoder().encode(text);
  if (typeof fh.createSyncAccessHandle === "function") {
    const h = await fh.createSyncAccessHandle();
    try {
      h.truncate(0);
      h.write(bytes, { at: 0 });
      h.flush();
    } finally {
      h.close();
    }
    return;
  }
  const w = await fh.createWritable();
  await w.write(bytes);
  await w.close();
}

/** OPFS: `overcut-exports/jobs/<id>/{record-0,record-1}.json, project.json, video.log, audio.log`. Logs need a worker (sync handles). */
export const opfsJobStore: JobStore = {
  async writeRecord(rec) {
    const dir = await (await jobsDir(true)).getDirectoryHandle(rec.id, { create: true });
    const prev = pickRecord([await readText(dir, "record-0.json"), await readText(dir, "record-1.json")]);
    const next = { ...rec, seq: Math.max(rec.seq, (prev?.seq ?? -1) + 1), updatedAt: Date.now() };
    await writeText(dir, `record-${slotFor(next.seq)}.json`, JSON.stringify(next));
    return next;
  },
  async readRecord(id) {
    try {
      const dir = await (await jobsDir(false)).getDirectoryHandle(id);
      return pickRecord([await readText(dir, "record-0.json"), await readText(dir, "record-1.json")]);
    } catch {
      return null;
    }
  },
  async writeProject(id, json) {
    const dir = await (await jobsDir(true)).getDirectoryHandle(id, { create: true });
    await writeText(dir, "project.json", json);
  },
  async readProject(id) {
    try {
      return await readText(await (await jobsDir(false)).getDirectoryHandle(id), "project.json");
    } catch {
      return null;
    }
  },
  async openLog(id, name) {
    const dir = await (await jobsDir(true)).getDirectoryHandle(id, { create: true });
    const fh = (await dir.getFileHandle(`${name}.log`, { create: true })) as unknown as FileHandleWithSync;
    if (typeof fh.createSyncAccessHandle !== "function") throw new Error("no sync access handles here");
    const h = await fh.createSyncAccessHandle();
    let len = h.getSize();
    let open = true;
    return {
      size: () => len,
      append(b) { len += h.write(b, { at: len }); },
      flush: () => h.flush(),
      read(at, n) { const out = new Uint8Array(Math.max(0, Math.min(n, len - at))); h.read(out, { at }); return out; },
      truncate(n) { len = Math.min(len, n); h.truncate(len); h.flush(); },
      close() { if (open) { open = false; h.close(); } },
    };
  },
  async list() {
    const out: ExportJobRecord[] = [];
    try {
      const jobs = await jobsDir(false);
      for await (const [name, handle] of (jobs as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (handle.kind !== "directory") continue;
        const dir = handle as FileSystemDirectoryHandle;
        const rec = pickRecord([await readText(dir, "record-0.json"), await readText(dir, "record-1.json")]);
        if (rec && rec.id === name) out.push(rec);
      }
    } catch { /* no OPFS or nothing stored */ }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  },
  async remove(id) {
    try {
      await (await jobsDir(false)).removeEntry(id, { recursive: true });
    } catch { /* already gone */ }
  },
};
