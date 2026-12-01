/**
 * Proxies on the UI thread (docs/features/proxies.md): the latest status the preview Worker reported, the per-item switch ("Make a lighter copy
 * for editing": auto / on / off, kept on this device only), the storage cap shared with kept copies (ADR 0021), and "Clear lighter copies".
 * A tiny store (subscribe + snapshot) so the media bin and the preview panel read the same numbers without prop threading.
 */
import { useSyncExternalStore } from "react";
import type { ProxyItemStatus, ProxyStatus } from "../preview/proxy/status";
import { keptUse } from "./kept";
import { KEEP_QUOTA_SHARE } from "./keep-plan";

export type ProxyMode = "auto" | "on" | "off";

const MODES_KEY = "overcut.proxyModes";
export const PROXY_CONFIG_EVENT = "overcut:proxy-config";
export const PROXY_CLEAR_EVENT = "overcut:proxy-clear";
export const PROXY_RETRY_EVENT = "overcut:proxy-retry";
/** ADR 0016: at most 2 GB of proxies on a device. */
export const PROXY_CAP_BYTES = 2 * 1024 * 1024 * 1024;

let status: ProxyStatus | null = null;
const listeners = new Set<() => void>();

export function setProxyStatus(s: ProxyStatus | null): void {
  status = s;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export const getProxyStatus = (): ProxyStatus | null => status;
export const useProxyStatus = (): ProxyStatus | null => useSyncExternalStore(subscribe, getProxyStatus, getProxyStatus);
export const proxyItem = (s: ProxyStatus | null, id: string): ProxyItemStatus | undefined => s?.items.find((i) => i.id === id);

export function loadProxyModes(): Record<string, ProxyMode> {
  try {
    const raw = JSON.parse(localStorage.getItem(MODES_KEY) ?? "{}") as Record<string, unknown>;
    const out: Record<string, ProxyMode> = {};
    for (const [k, v] of Object.entries(raw)) if (v === "on" || v === "off") out[k] = v;
    return out;
  } catch { return {}; }
}

/** The user's switch for one item; `auto` forgets the choice (the policy decides again). */
export function setProxyMode(id: string, mode: ProxyMode): void {
  const all = loadProxyModes();
  if (mode === "auto") delete all[id];
  else all[id] = mode;
  try { localStorage.setItem(MODES_KEY, JSON.stringify(all)); } catch { /* not persisted: still applies this session */ }
  pendingModes = all;
  try { window.dispatchEvent(new Event(PROXY_CONFIG_EVENT)); } catch { /* no window */ }
}
let pendingModes: Record<string, ProxyMode> | null = null;
export const currentProxyModes = (): Record<string, ProxyMode> => pendingModes ?? loadProxyModes();

/**
 * Bytes proxies may use: 2 GB, and never so much that proxies plus kept copies pass the share of the browser's quota that kept copies may use
 * (half). Unknown quota = 2 GB. Never rejects.
 */
export async function proxyCapBytes(): Promise<number> {
  try {
    const est = await navigator.storage?.estimate?.();
    const quota = est?.quota ?? 0;
    if (!quota) return PROXY_CAP_BYTES;
    const kept = await keptUse().then((u) => u.used, () => 0);
    return Math.max(0, Math.min(PROXY_CAP_BYTES, Math.floor(quota * KEEP_QUOTA_SHARE) - kept));
  } catch { return PROXY_CAP_BYTES; }
}

/** The card's "Retry" after a lighter copy stopped (W3-1): the preview Worker queues it again, keeping its finished segments. */
export function retryProxy(id: string): void {
  try { window.dispatchEvent(new CustomEvent(PROXY_RETRY_EVENT, { detail: id })); } catch { /* no window */ }
}

/** "Clear lighter copies": the preview Worker stops every build and deletes every proxy on this device. */
export function clearProxies(): void {
  try { window.dispatchEvent(new Event(PROXY_CLEAR_EVENT)); } catch { /* no window */ }
}
