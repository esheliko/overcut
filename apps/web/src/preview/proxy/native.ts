/**
 * Desktop native proxies (D-01): the preview Worker cannot call Tauri's `invoke`, so its proxy manager reaches the shell's native proxy store
 * (`DesktopApi.proxies`, `@app/engine-client`) through the UI thread: the Worker posts a `NativeProxyOp` as a `proxy-native` request, the UI thread
 * answers it with `answerNativeProxy`, and `remoteNativeProxyStore` turns the replies back into the same `NativeProxyStore` interface.
 */
import type { DesktopApi, ProxyShape } from "@app/engine-client";

/** The shell's native proxy builder and store. */
export type NativeProxyStore = NonNullable<DesktopApi["proxies"]>;

/** One question from the preview Worker's native proxy backend to the UI thread. */
export type NativeProxyOp =
  | { op: "files"; key: string }
  | { op: "manifest"; key: string }
  | { op: "save-manifest"; key: string; manifest: string }
  | { op: "drop"; key: string; segments: number[] }
  | { op: "segment"; path: string; key: string; segment: number; shape: ProxyShape }
  | { op: "release"; path: string }
  | { op: "evict"; key: string; capBytes: number }
  | { op: "clear" }
  | { op: "can-encode" };

/** The answer, or `{ error }` (never a rejection: the reply crosses a `postMessage`). */
export type NativeProxyReply = { value: unknown } | { error: string };

/** UI-thread side: answers a Worker's `NativeProxyOp` from the shell's store. `store` undefined = not the desktop app (every op fails soft). */
export async function answerNativeProxy(store: NativeProxyStore | undefined, q: NativeProxyOp): Promise<NativeProxyReply> {
  if (!store) return { error: "no native proxy builder in this build" };
  try {
    switch (q.op) {
      case "files": return { value: await store.files(q.key) };
      case "manifest": return { value: await store.manifest(q.key) };
      case "save-manifest": return { value: await store.saveManifest(q.key, q.manifest) };
      case "drop": return { value: await store.drop(q.key, q.segments) };
      case "segment": return { value: await store.segment(q.path, q.key, q.segment, q.shape) };
      case "release": return { value: await store.release(q.path) };
      case "evict": return { value: await store.evict(q.key, q.capBytes) };
      case "clear": return { value: await store.clear() };
      case "can-encode": return { value: await store.canEncode() };
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Worker side: posts the question and resolves with the reply. */
export type NativeProxyCall = (q: NativeProxyOp) => Promise<NativeProxyReply>;

/** The Worker's view of the shell's store: the same `NativeProxyStore`, each call a round trip to the UI thread (rejects on `{ error }`). */
export function remoteNativeProxyStore(call: NativeProxyCall): NativeProxyStore {
  const ask = async <T>(q: NativeProxyOp): Promise<T> => {
    const r = await call(q);
    if ("error" in r) throw new Error(r.error);
    return r.value as T;
  };
  return {
    files: (key) => ask({ op: "files", key }),
    manifest: (key) => ask({ op: "manifest", key }),
    saveManifest: (key, manifest) => ask({ op: "save-manifest", key, manifest }),
    drop: (key, segments) => ask({ op: "drop", key, segments: [...segments] }),
    segment: (path, key, segment, shape) => ask({ op: "segment", path, key, segment, shape }),
    release: (path) => ask({ op: "release", path }),
    evict: (key, capBytes) => ask({ op: "evict", key, capBytes }),
    clear: () => ask({ op: "clear" }),
    canEncode: () => ask<boolean>({ op: "can-encode" }).catch(() => false),
  };
}
