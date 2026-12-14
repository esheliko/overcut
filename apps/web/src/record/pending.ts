/**
 * Voice-over safety net (M5 lane AM, "life happens"): a take is written to the device as it is recorded, so a take cut short by a crash, a
 * killed tab, a phone call or a flat battery is not lost. The WAV Worker appends the samples (raw 32-bit float, mono) to
 * `voiceover-pending/<id>.pcm` in the origin private file system; the page writes `<id>.json` (project, start, sample rate) when recording
 * starts. A take that ends normally deletes both. The next time that project opens, a leftover pair is landed like any take (one undo step)
 * and the person is told. No OPFS (an old browser): no safety net, recording works as before.
 */
import { encodeWav, MIN_TAKE_SECONDS } from "./wav";

export const PENDING_DIR = "voiceover-pending";

export interface PendingMeta {
  projectId: string;
  /** Ticks where the take starts on the timeline. */
  at: number;
  sampleRate: number;
}

async function dir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage?.getDirectory?.();
    return root ? await root.getDirectoryHandle(PENDING_DIR, { create }) : null;
  } catch { return null; }
}

/** A fresh id for a take's pending files. */
export const pendingId = (): string => `take-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Says where a take that is being recorded belongs (written when recording starts). Best effort. */
export async function writePendingMeta(id: string, meta: PendingMeta): Promise<void> {
  try {
    const d = await dir(true);
    if (!d) return;
    const w = await (await d.getFileHandle(`${id}.json`, { create: true })).createWritable();
    await w.write(JSON.stringify(meta));
    await w.close();
  } catch { /* no safety net for this take */ }
}

/** Forgets a take's pending files (it ended normally, or was too short, or was cancelled). Best effort. */
export async function dropPending(id: string): Promise<void> {
  const d = await dir(false);
  if (!d) return;
  for (const name of [`${id}.json`, `${id}.pcm`]) await d.removeEntry(name).catch(() => undefined);
}

/** The samples of a pending `.pcm` file (whole floats only: a write cut short mid-sample is dropped). */
export function pcmSamples(bytes: ArrayBuffer): Float32Array {
  return new Float32Array(bytes, 0, Math.floor(bytes.byteLength / 4));
}

export interface RecoveredTake { file: File; at: number; seconds: number }
/** Lands a take; resolves false when the project already has it (the take was landing when the page went away), so it is only forgotten. */
type Land = (t: RecoveredTake) => Promise<boolean>;

/**
 * Takes of `projectId` that were cut short, as WAV files ready to land, oldest first. `name(i)` names the i-th one. Each pair is deleted once
 * `land` resolves (true: added; false: the project already had it); a take `land` refuses stays for the next open. Takes of other projects are left alone; a file another window still writes
 * (it is still recording) cannot be read and is skipped.
 */
export function recoverTakes(projectId: string, name: (i: number) => string, land: Land): Promise<RecoveredTake[]> {
  // One at a time: a second call (the editor re-rendered) waits, and then finds the files the first one landed already gone.
  const run = queue.then(() => recoverNow(projectId, name, land));
  queue = run.catch(() => undefined);
  return run;
}
let queue: Promise<unknown> = Promise.resolve();

async function recoverNow(projectId: string, name: (i: number) => string, land: Land): Promise<RecoveredTake[]> {
  const d = await dir(false);
  if (!d) return [];
  const metas: { id: string; meta: PendingMeta }[] = [];
  try {
    for await (const [entry, handle] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      if (!entry.endsWith(".json") || handle.kind !== "file") continue;
      try {
        const meta = JSON.parse(await (await (handle as FileSystemFileHandle).getFile()).text()) as PendingMeta;
        if (meta.projectId === projectId) metas.push({ id: entry.slice(0, -5), meta });
      } catch { /* unreadable: left alone */ }
    }
  } catch { return []; }
  metas.sort((a, b) => a.id.localeCompare(b.id));
  const out: RecoveredTake[] = [];
  for (const { id, meta } of metas) {
    let samples: Float32Array;
    try {
      samples = pcmSamples(await (await (await d.getFileHandle(`${id}.pcm`)).getFile()).arrayBuffer());
    } catch (e) {
      if ((e as DOMException)?.name === "NotFoundError") await dropPending(id); // nothing was recorded (cut short during the count-in)
      continue; // still being written by another window: not ours to take
    }
    const seconds = samples.length / meta.sampleRate;
    if (seconds < MIN_TAKE_SECONDS) { await dropPending(id); continue; }
    const take = { file: new File([encodeWav([samples], meta.sampleRate)], name(out.length), { type: "audio/wav" }), at: meta.at, seconds };
    let added: boolean;
    try {
      added = await land(take);
    } catch { continue; } // kept for the next open
    await dropPending(id);
    if (added) out.push(take);
  }
  return out;
}
