/** Pure rules for the on-device copies of imported media (`docs/adr/0015-media-copies.md`): what fits, and what "Remove unused media copies" may remove. */

/** At most this much is kept as copies, whatever the device offers. */
export const KEEP_BUDGET_BYTES = 2 * 1024 * 1024 * 1024;
/** And never more than this share of what the browser says it may store, so projects, posters and the autosave log keep room. */
export const KEEP_QUOTA_SHARE = 0.5;

/** `free`: what the browser says is still free for this site (quota minus usage), when it says (M5 lane AM: a nearly full phone). */
export interface KeepRoom { used: number; quota: number | null; free?: number | null }

/** Room a copy must leave free for the project file, its autosave log and posters: a copy never takes the last of it. */
export const KEEP_SPARE_BYTES = 8 * 1024 * 1024;

/** The most copies may take on this device. */
export const keepLimit = (quota: number | null): number => (quota && quota > 0 ? Math.min(KEEP_BUDGET_BYTES, Math.floor(quota * KEEP_QUOTA_SHARE)) : KEEP_BUDGET_BYTES);

/** True when a file of `size` bytes fits next to the `used` bytes of copies already kept. */
export const fitsBudget = (size: number, room: KeepRoom): boolean =>
  size > 0 && room.used + size <= keepLimit(room.quota) && (room.free == null || size + KEEP_SPARE_BYTES <= room.free);

/** What is stored next to each copy: who imported it and how big it must be to count as complete. */
export interface KeptMeta { name: string; size: number; owner: string }

export interface KeptEntry { key: string; size: number; meta: KeptMeta }

/** What the other projects on this device use: the union of their copy keys, and whether any of them is unknown (its list entry predates the `kept` field). */
export interface OtherUse { keys: ReadonlySet<string>; unknown: boolean }

/**
 * Copies nobody needs: those whose project is gone, and those the open project no longer lists, but never a copy another existing project still uses
 * (a duplicate or an imported `.overcut` shares its source's copies). `inUse` holds the keys the open project references. When another project's use
 * is unknown nothing is freed: a copy it might need is worth more than the space.
 */
export function unusedKeys(entries: readonly KeptEntry[], inUse: ReadonlySet<string>, projects: ReadonlySet<string>, current: string | null, others: OtherUse = { keys: new Set(), unknown: false }): string[] {
  if (others.unknown) return [];
  return entries
    .filter((e) => !inUse.has(e.key) && !others.keys.has(e.key) && (!projects.has(e.meta.owner) || e.meta.owner === current))
    .map((e) => e.key);
}

/** The key inside a `kept:` uri, or null for any other kind of uri. */
export const keptKey = (uri: string): string | null => (uri.startsWith("kept:") ? uri.slice(5) : null);

// ---- resumable copies (M2.1 R-01) --------------------------------------------------------------------------------------------------
// A copy is written in chunks. After each chunk is flushed, `<key>.part` records how many bytes are safely on disk ("committed"). A copy cut short
// (reload, tab closed) keeps its bytes and its record, and goes on from `committed` the next time the same file is offered. The sidecar `<key>.json`
// is still written last: only a finished copy is ever read or counted.

/** Bytes written between two committed-length records. Small enough that a reload loses little, big enough that the record costs nothing. */
export const KEEP_CHUNK_BYTES = 4 * 1024 * 1024;

/** The committed-length record of an unfinished copy (`<key>.part`). */
export interface KeptPart { name: string; size: number; owner: string; committed: number }

/** A `.part` record read from disk, or null when it is unreadable or not one (a torn write reads as "no record": the copy starts over). */
export function parsePart(text: string): KeptPart | null {
  try {
    const p = JSON.parse(text) as Partial<KeptPart>;
    if (typeof p.name !== "string" || typeof p.owner !== "string") return null;
    if (!Number.isSafeInteger(p.size) || !Number.isSafeInteger(p.committed)) return null;
    if ((p.size as number) < 0 || (p.committed as number) < 0) return null;
    return { name: p.name, size: p.size as number, owner: p.owner, committed: p.committed as number };
  } catch { return null; }
}

/**
 * Where a copy of `file` goes on from: the committed length of an earlier attempt at the same file (same name and size), never past what is really on
 * disk (`onDisk`) nor past the file's end. 0 (start over) without a record, or for a different file under the same key.
 */
export function resumeAt(part: KeptPart | null, onDisk: number, file: { name: string; size: number }): number {
  if (!part || part.name !== file.name || part.size !== file.size) return 0;
  return Math.max(0, Math.min(part.committed, onDisk, file.size));
}

/** True when a new committed-length record is due after writing up to `at` (the last one said `recorded`). The end of the file always is. */
export const recordDue = (at: number, recorded: number, size: number): boolean => at >= size || at - recorded >= KEEP_CHUNK_BYTES;

/** Whole percent of a copy, for "Saving a copy… n%": never 100 before the copy is really finished. */
export const copyPercent = (committed: number, size: number): number => (size <= 0 ? 0 : Math.min(99, Math.floor((committed * 100) / size)));

/** A copy that is still running, as the page shows it ("Saving a copy of clip.mp4… 55%"). */
export interface Unfinished { key: string; name: string; percent: number }

/** The copies still running, oldest first, from their progress (0..1) by key. Feeds the "copy not finished" note and the leave warning. */
export const unfinishedList = (running: ReadonlyMap<string, { name: string; size: number; done: number }>): Unfinished[] =>
  [...running].map(([key, r]) => ({ key, name: r.name, percent: copyPercent(r.done, r.size) }));
