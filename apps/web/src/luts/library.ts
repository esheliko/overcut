/**
 * The device's LUT library (M4 T1-08, `docs/features/effects.md`): imported `.cube` / `.3dl` files kept in IndexedDB, found by a hash of their
 * bytes. The project stores only the hash and the file's name (`EffectInstance.lut`), like media by path, so nothing is uploaded anywhere and a
 * project opened on a device without the file shows the LUT as missing and draws the picture without it. Used by the page and by the preview
 * Worker (which loads a LUT the compositor does not hold yet).
 */

export interface LutEntry {
  key: string;
  name: string;
  /** The file's text (what `GpuRenderer.setLut({ cube })` reads: `.cube` or `.3dl`). */
  text: string;
  dims: 1 | 3;
  size: number;
  added: number;
}

/** What the list needs; the text stays in the database until a LUT is used. */
export type LutListing = Omit<LutEntry, "text">;

/** Largest file accepted: a 65-point cube as text is about 6 MB. */
export const MAX_LUT_BYTES = 12 * 1024 * 1024;

const DB = "overcut-luts";
const STORE = "luts";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const r = run(db.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error("IndexedDB failed"));
    });
  } finally {
    db.close();
  }
}

/** `lut-` and 16 hex digits of the SHA-256 of the file's text: the library key and `EffectInstance.lut.key`. */
export async function lutKeyOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return `lut-${[...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function putLut(entry: LutEntry): Promise<void> {
  await tx("readwrite", (s) => s.put(entry));
}

/** The text for the compositor, or null when this device does not have it. Never throws: a broken database is "missing". */
export async function loadLutText(key: string): Promise<string | null> {
  try {
    const e = await tx<LutEntry | undefined>("readonly", (s) => s.get(key));
    return e?.text ?? null;
  } catch {
    return null;
  }
}

export async function listLuts(): Promise<LutListing[]> {
  try {
    const all = await tx<LutEntry[]>("readonly", (s) => s.getAll());
    return all
      .map(({ key, name, dims, size, added }) => ({ key, name, dims, size, added }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  } catch {
    return [];
  }
}

export async function deleteLut(key: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(key));
}
