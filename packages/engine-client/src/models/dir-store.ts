/** Test-only `ModelStore` over a local directory (`<root>/<model id>/<file name>`), for unit tests and scripts in Node. Never shipped. */
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { modelById, type ModelStatus, type ModelStore } from "./store";

export function dirModelStore(root: string): ModelStore {
  const present = async (id: string): Promise<boolean[]> => {
    const m = modelById(id);
    if (!m) return [];
    return Promise.all(m.files.map((f) => stat(join(root, id, f.name)).then((s) => s.isFile(), () => false)));
  };
  return {
    async status(id): Promise<ModelStatus> {
      const p = await present(id);
      return p.length > 0 && p.every(Boolean) ? "ready" : p.some(Boolean) ? "partial" : "missing";
    },
    async files(id) {
      const m = modelById(id);
      if (!m) throw new Error(`unknown model ${id}`);
      const out = new Map<string, Uint8Array | Blob>();
      for (const f of m.files) out.set(f.name, new Uint8Array(await readFile(join(root, id, f.name))));
      return out;
    },
  };
}
