/**
 * Pure rules of "Collect media" (M2-052, `docs/features/collect.md`): which files are copied, under which names, and the edit that points the
 * project at the copies. No I/O here; `collect.ts` runs the plan.
 */
import type { MediaRef, Op, Project } from "@app/engine-client";

/** One media item as the plan sees it. `size` is null when the file cannot be read right now (offline: it must be chosen again first). */
export interface CollectSource { id: string; name: string; uri: string; hash: string | null; size: number | null }

/** One file to write: the copy of `ids` (several media with the same content share one copy). */
export interface CollectItem { ids: string[]; name: string; size: number }

export interface CollectPlan {
  items: CollectItem[];
  /** Bytes to copy. */
  total: number;
  /** Names of used media that cannot be read now: collecting waits until they are chosen again (the relink flow). */
  offline: string[];
  /** How many media are in the project but on no clip: they stay where they are. */
  unused: number;
}

/** Ids of the media the project shows: what at least one clip uses, and a sequence's image background (T3-02), in any sequence. */
export function usedMediaIds(project: Pick<Project, "sequences">): Set<string> {
  const used = new Set<string>();
  for (const s of project.sequences) {
    for (const t of s.tracks) for (const c of t.clips) used.add(c.media);
    if (s.background?.mode === "image" && s.background.image) used.add(s.background.image);
  }
  return used;
}

/** A name every file system accepts: no path separators or reserved characters, no leading dots or trailing spaces/dots, never empty. */
export function safeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const s = name.replace(/[\u0000-\u001f/\\:*?"<>|]/g, "_").replace(/^\.+/, "").replace(/[. ]+$/, "").trim();
  return s.length > 0 ? s.slice(0, 200) : "media";
}

/** `name` or, when it is taken (case-insensitively, as on Windows and macOS), `stem (2).ext`, `stem (3).ext`... Adds the chosen name to `taken`. */
export function uniqueName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let out = name;
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${stem} (${n})${ext}`;
  taken.add(out.toLowerCase());
  return out;
}

/**
 * The copy plan. Only media a clip uses are copied (`used`); two media with the same content fingerprint share one copy (without a fingerprint:
 * the same locator); names already in the target folder (`existing`) or used earlier in the plan get a `(2)` suffix. Order follows `sources`.
 */
export function planCollect(sources: readonly CollectSource[], used: ReadonlySet<string>, existing: Iterable<string> = []): CollectPlan {
  const taken = new Set([...existing].map((n) => n.toLowerCase()));
  const byContent = new Map<string, CollectItem>();
  const items: CollectItem[] = [];
  const offline: string[] = [];
  let unused = 0;
  for (const s of sources) {
    if (!used.has(s.id)) { unused++; continue; }
    if (s.size === null) { offline.push(s.name); continue; }
    const key = s.hash ? `h:${s.hash}` : `u:${s.uri}`;
    const same = byContent.get(key);
    if (same) { same.ids.push(s.id); continue; }
    const item: CollectItem = { ids: [s.id], name: uniqueName(safeName(s.name), taken), size: s.size };
    byContent.set(key, item);
    items.push(item);
  }
  return { items, total: items.reduce((a, i) => a + i.size, 0), offline, unused };
}

/** Free space verdict: `ok`, `short` (the copies do not fit), or `unknown` (the platform does not say how much room the folder has). */
export const spaceCheck = (total: number, free: number | null): "ok" | "short" | "unknown" => (free === null || !Number.isFinite(free) ? "unknown" : total <= free ? "ok" : "short");

/** The locator of a collected copy on the web: a handle key, new for every collect so Undo puts the old locator (and its handle) back. */
export const collectedUri = (stamp: string, id: string): string => `fs:collect:${stamp}:${id}`;

/**
 * The edit that points the project at the copies: one `set_media` per media (the fingerprint is kept: it is the same content), applied as one
 * op array, so it is ONE undo step. `uris` maps each media id to its new locator; media missing from it are left alone.
 */
export function collectOps(media: readonly MediaRef[], uris: ReadonlyMap<string, string>): Op[] {
  const ops: Op[] = [];
  for (const m of media) {
    const uri = uris.get(m.id);
    if (uri && uri !== m.uri) ops.push({ op: "set_media", media: m.id, uri, hash: m.hash ?? null });
  }
  return ops;
}

/** Whole percent of the copy, never 100 before the last byte is written. */
export const collectPercent = (done: number, total: number): number => (total <= 0 ? 0 : Math.min(done >= total ? 100 : 99, Math.floor((done * 100) / total)));

/** "1.2 GB", "350 MB", "12 KB": sizes for the dialog. */
export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}\u00a0GB`; // M5P-45: no-break spaces, a number never wraps away from its unit
  if (n >= 1e6) return `${Math.round(n / 1e6)}\u00a0MB`;
  return n <= 0 ? "0\u00a0KB" : `${Math.max(1, Math.round(n / 1e3))}\u00a0KB`;
}
