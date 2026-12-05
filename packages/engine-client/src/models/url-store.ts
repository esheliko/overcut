/**
 * Test-only `ModelStore` that reads a model's files from `<base>/<model id>/<file name>` (the smoke test serves a local cache there and
 * hands this store to the app through its debug hook). It is not the model manager: no checksum, no OPFS, no progress. Files whose size
 * the registry knows are read in 32 MB byte ranges (a test server such as Playwright's `route` cannot answer with 100 MB at once).
 */
import { modelById, type ModelStatus, type ModelStore } from "./store";

const PART = 32 * 1024 * 1024;

export function urlModelStore(base: string, fetcher: typeof fetch = (...a) => fetch(...a)): ModelStore {
  const url = (id: string, name: string) => `${base.replace(/\/$/, "")}/${id}/${name}`;
  return {
    async status(id): Promise<ModelStatus> {
      const m = modelById(id);
      if (!m) return "missing";
      const ok = await Promise.all(m.files.map((f) => fetcher(url(id, f.name), { method: "HEAD" }).then((r) => r.ok, () => false)));
      return ok.every(Boolean) ? "ready" : ok.some(Boolean) ? "partial" : "missing";
    },
    async files(id) {
      const m = modelById(id);
      if (!m) throw new Error(`unknown model ${id}`);
      const out = new Map<string, Uint8Array | Blob>();
      for (const f of m.files) {
        const parts: Blob[] = [];
        for (let at = 0; at < Math.max(f.bytes, 1); at += PART) {
          const range = f.bytes > PART ? { headers: { Range: `bytes=${at}-${Math.min(at + PART, f.bytes) - 1}` } } : {};
          const r = await fetcher(url(id, f.name), range);
          if (!r.ok) throw new Error(`${f.name}: HTTP ${r.status}`);
          parts.push(await r.blob());
          if (f.bytes <= PART) break;
        }
        out.set(f.name, parts.length === 1 ? parts[0]! : new Blob(parts));
      }
      return out;
    },
  };
}
