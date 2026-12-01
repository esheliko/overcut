/**
 * Runs "Collect media" (M2-052, `docs/features/collect.md`): picks the folder, writes the copies with progress and cancel, and hands back the new
 * locators. Chromium: File System Access (`showDirectoryPicker`, streamed `createWritable`, a handle stored per media). Desktop app: the native
 * folder dialog and a native copy (`desktop_collect_copy`). Elsewhere collecting is not offered (the dialog says so). The project is changed by
 * the caller, only after every file is copied (`collectOps`).
 */
import { collectedUri, type CollectItem } from "./collect-plan";
import { getDesktop, saveHandle } from "./sources";

type DirPicker = (o?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
type WritableDir = FileSystemDirectoryHandle & { values?(): AsyncIterable<FileSystemHandle> };

export type CollectTarget = { kind: "fsa"; dir: FileSystemDirectoryHandle; name: string } | { kind: "desktop"; dir: string; name: string };

/** How this platform collects: `fsa` (Chromium), `desktop` (the desktop app), or `none` (Safari, Firefox, phones: no folder a page may write into). */
export function collectSupport(): "fsa" | "desktop" | "none" {
  if (getDesktop()?.collectCopy) return "desktop";
  return typeof (window as Window & { showDirectoryPicker?: DirPicker }).showDirectoryPicker === "function" ? "fsa" : "none";
}

const aborted = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** The folder picker. `null` when the person cancelled. */
export async function pickTarget(): Promise<CollectTarget | null> {
  const desktop = getDesktop();
  if (desktop?.pickFolder) {
    const dir = await desktop.pickFolder();
    return dir ? { kind: "desktop", dir, name: dir.slice(Math.max(dir.lastIndexOf("/"), dir.lastIndexOf("\\")) + 1) || dir } : null;
  }
  try {
    const dir = await (window as Window & { showDirectoryPicker?: DirPicker }).showDirectoryPicker!({ mode: "readwrite", id: "overcut-collect" });
    return { kind: "fsa", dir, name: dir.name };
  } catch (e) {
    if (aborted(e)) return null;
    throw e;
  }
}

/** Names already in the folder (web), so the plan can avoid them. The desktop shell picks free names itself, race-free. */
export async function namesIn(target: CollectTarget): Promise<string[]> {
  if (target.kind !== "fsa") return [];
  const out: string[] = [];
  const it = (target.dir as WritableDir).values?.();
  if (it) for await (const h of it) out.push(h.name);
  return out;
}

/** Where the bytes of one media come from: a `File` (web) or a path on disk (desktop). */
export type SourceOf = (id: string) => Promise<File | string | null>;

export type CollectResult =
  | { ok: true; uris: Map<string, string> }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; file: string; reason: string };

export class CollectCancelled extends Error { constructor() { super("cancelled"); this.name = "AbortError"; } }

const CHUNK = 4 * 1024 * 1024;

/**
 * Copies every item into `target`, in order. `onProgress(bytesDone, currentName)` after each chunk (web) or each file (desktop). Cancelling
 * (`signal`) or any failure removes the copies this run wrote (web) and leaves the project as it was; on success, every media id maps to its new
 * locator (web: a handle key whose handle is stored; desktop: `path:`).
 */
export async function runCollect(items: readonly CollectItem[], sourceOf: SourceOf, target: CollectTarget, signal: AbortSignal, onProgress: (done: number, name: string) => void): Promise<CollectResult> {
  const stamp = Date.now().toString(36);
  const uris = new Map<string, string>();
  const written: string[] = [];
  let done = 0;
  let current = "";
  try {
    for (const item of items) {
      current = item.name;
      if (signal.aborted) throw new CollectCancelled();
      const src = await sourceOf(item.ids[0]!);
      if (src === null) throw new Error("not readable");
      if (target.kind === "desktop") {
        if (typeof src !== "string") throw new Error("not a file on disk");
        const path = await getDesktop()!.collectCopy!(src, target.dir, item.name);
        written.push(path);
        for (const id of item.ids) uris.set(id, `path:${path}`);
        done += item.size;
        onProgress(done, item.name);
        continue;
      }
      if (typeof src === "string") throw new Error("not readable");
      const handle = await target.dir.getFileHandle(item.name, { create: true });
      written.push(item.name);
      const out = await handle.createWritable();
      try {
        const reader = src.stream().getReader();
        let since = 0;
        for (;;) {
          if (signal.aborted) { await reader.cancel().catch(() => undefined); throw new CollectCancelled(); }
          const { value, done: end } = await reader.read();
          if (end) break;
          await out.write(value as BufferSource);
          done += value.byteLength;
          since += value.byteLength;
          if (since >= CHUNK) { since = 0; onProgress(done, item.name); }
        }
        await out.close();
      } catch (e) {
        await out.abort().catch(() => undefined);
        throw e;
      }
      onProgress(done, item.name);
      for (const id of item.ids) {
        const uri = collectedUri(stamp, id);
        await saveHandle(uri, handle);
        uris.set(id, uri);
      }
    }
    return { ok: true, uris };
  } catch (e) {
    if (target.kind === "fsa") for (const name of written) await target.dir.removeEntry(name).catch(() => undefined);
    if (e instanceof CollectCancelled || aborted(e)) return { ok: false, cancelled: true };
    return { ok: false, cancelled: false, file: current, reason: reasonOf(e) };
  }
}

/** A short reason in plain words for the failure message. */
function reasonOf(e: unknown): string {
  if (e instanceof DOMException) {
    if (e.name === "QuotaExceededError") return "the disk is full";
    if (e.name === "NotAllowedError" || e.name === "SecurityError") return "the folder does not allow writing";
    if (e.name === "NotFoundError" || e.name === "NotReadableError") return "the file could not be read";
  }
  const m = e instanceof Error ? e.message : String(e);
  return /space|full/i.test(m) ? "the disk is full" : /not readable|could not be read|No such file/i.test(m) ? "the file could not be read" : m || "unknown error";
}
