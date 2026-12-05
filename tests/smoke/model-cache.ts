/**
 * Pinned speech-model files for the captions tests (`docs/features/captions.md`, test plan): downloaded once from the registry's URLs
 * (Hugging Face at the pinned revision), SHA-256 checked where the registry pins one, cached in `OVERCUT_MODEL_CACHE` (default
 * `~/.cache/overcut/models`) as `<cache>/<model id>/<file name>`. Returns null only when the network is unreachable, so the caller can
 * skip with a message; any other problem (a wrong checksum, an HTTP error) throws.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { modelById } from "../../packages/engine-client/src/models/store";

export const MODEL_CACHE = process.env.OVERCUT_MODEL_CACHE ?? join(homedir(), ".cache", "overcut", "models");

const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

export async function ensureModel(id: string): Promise<string | null> {
  const m = modelById(id);
  if (!m) throw new Error(`unknown model ${id}`);
  const dir = join(MODEL_CACHE, id);
  for (const f of m.files) {
    const path = join(dir, f.name);
    const have = await stat(path).then((s) => s.isFile() && (f.bytes === 0 || s.size === f.bytes), () => false);
    if (have) continue;
    let body: Uint8Array;
    try {
      const r = await fetch(f.url);
      if (!r.ok) throw new Error(`${f.url}: HTTP ${r.status}`);
      body = new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (e instanceof TypeError) return null; // fetch failed: no network
      throw e;
    }
    if (f.sha256 && sha256(body) !== f.sha256) throw new Error(`${f.name}: SHA-256 does not match the registry`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.part`, body);
    await rename(`${path}.part`, path);
  }
  for (const f of m.files) if (f.sha256 && sha256(await readFile(join(dir, f.name))) !== f.sha256) throw new Error(`${f.name}: cached copy does not match the registry`);
  return dir;
}
