/** What the preview Worker reports about proxies (docs/features/proxies.md). Plain data: it crosses the Worker boundary. */
export type ProxyItemState = "none" | "queued" | "building" | "waiting" | "ready" | "failed" | "unsupported";

export interface ProxyItemStatus {
  id: string;
  state: ProxyItemState;
  /** Frames done / frames, 0..1. */
  progress: number;
  /** The plan's reason (`resolution`, `decode-cost`, `forced`, `off`, `fast-enough`, `none`). */
  reason: string;
  mode: "auto" | "on" | "off";
  /** Where the preview's pictures of this item come from now. */
  source: "proxy" | "original";
  /** A failed build will be tried again by itself shortly (W3-1). */
  retrying?: boolean;
}

export interface ProxyStatus {
  items: ProxyItemStatus[];
  /** Bytes of proxies on this device and the cap. */
  bytes: number;
  capBytes: number;
}

/** Overall progress of the work that is running or queued (0..1), or null when nothing is being made. */
export function activeProgress(s: ProxyStatus | null, ids?: ReadonlySet<string>): number | null {
  if (!s) return null;
  const active = s.items.filter((i) => (i.state === "building" || i.state === "queued" || i.state === "waiting") && (!ids || ids.has(i.id)));
  if (active.length === 0) return null;
  return active.reduce((n, i) => n + i.progress, 0) / active.length;
}

/** "34%": whole percent, never 100 while work runs. */
export const percent = (p: number): string => `${Math.min(99, Math.max(0, Math.floor(p * 100)))}%`;
