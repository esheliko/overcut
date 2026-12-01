/**
 * Desktop: native proxies for files opened by path (D-01, docs/features/proxies.md "Desktop: native proxies"). The job logic (plan, resume, steps) is
 * the same Rust code as the web; this is the disk and encoder side: the shell decodes the original with libav, scales and encodes each 4 s segment
 * with the platform H.264 encoder into `<app data>/proxies/<key>/<n>.mp4`, and keeps the manifest next to them (`m.json`). The preview Worker cannot
 * call `invoke`: it reaches this store through the UI thread (`apps/web/src/preview/proxy/native.ts`).
 */
import type { Invoke } from "./native-media";
import type { ProxyShape } from "./proxy";

/** The shell's proxy store and builder (`native_proxy_*` commands). Only in the desktop app built with `native-media`. */
export interface NativeProxyStore {
  /** Finished segment numbers of `key` (partial `<n>.tmp.mp4` files are deleted), the folder and its size in bytes. */
  files(key: string): Promise<{ dir: string; files: number[]; bytes: number }>;
  /** The stored manifest text, "" when there is none. */
  manifest(key: string): Promise<string>;
  /** Replaces the manifest atomically (written after each segment's file is complete: the resume rule). */
  saveManifest(key: string, manifest: string): Promise<void>;
  /** Deletes segment files (the resume rule's `drop`, or a segment that could not be read). */
  drop(key: string, segments: readonly number[]): Promise<void>;
  /** Builds segment `segment` of the original at `path` natively; resolves to the finished segment's path. */
  segment(path: string, key: string, segment: number, shape: ProxyShape): Promise<string>;
  /** The build of `path` is over: closes the native decoder `segment` opened for it. */
  release(path: string): Promise<void>;
  /** Keeps every proxy on this device under `capBytes`, least recently used first, never `key`. Resolves to the bytes left. */
  evict(key: string, capBytes: number): Promise<number>;
  /** "Clear lighter copies": deletes every native proxy. */
  clear(): Promise<void>;
  /** True when the shell has an H.264 encoder (hardware or OpenH264): no encoder = no proxy, never another codec. */
  canEncode(): Promise<boolean>;
}

export function createNativeProxyStore(invoke: Invoke): NativeProxyStore {
  /** One native decoder per original being built (opened on the first segment, closed by `release`). */
  const open = new Map<string, Promise<number>>();
  const mediaOf = (path: string): Promise<number> => {
    let p = open.get(path);
    if (!p) {
      p = invoke<string>("native_media_open", { path, audioRate: 48_000 }).then((r) => (JSON.parse(r) as { id: number }).id);
      p.catch(() => open.delete(path));
      open.set(path, p);
    }
    return p;
  };
  return {
    files: async (key) => JSON.parse(await invoke<string>("native_proxy_files", { key })) as { dir: string; files: number[]; bytes: number },
    manifest: (key) => invoke<string>("native_proxy_manifest", { key }),
    saveManifest: (key, manifest) => invoke<void>("native_proxy_save_manifest", { key, manifest }),
    drop: (key, segments) => invoke<void>("native_proxy_drop", { key, segments: [...segments] }),
    segment: async (path, key, segment, shape) => invoke<string>("native_proxy_segment", { args: { media: await mediaOf(path), key, segment, shape } }),
    release: async (path) => {
      const p = open.get(path);
      open.delete(path);
      const id = await p?.catch(() => undefined);
      if (id !== undefined) await invoke("native_media_close", { id }).catch(() => undefined);
    },
    evict: (key, capBytes) => invoke<number>("native_proxy_evict", { key, cap: Math.max(0, Math.floor(capBytes)) }),
    clear: () => invoke<void>("native_proxy_clear"),
    canEncode: async () => {
      try {
        return (JSON.parse(await invoke<string>("desktop_codecs")) as { h264?: string }).h264 !== "none";
      } catch {
        return false;
      }
    },
  };
}
