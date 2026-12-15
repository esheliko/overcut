/** Random-access bytes over a `Blob`/`File`: range reads via `Blob.slice`, so a large file is never loaded whole. Mirrors `JsSource` in crates/wasm. */
export interface ByteSource {
  readonly length: number;
  read(offset: number, len: number): Promise<Uint8Array>;
}

export function blobSource(blob: Blob): ByteSource {
  return {
    length: blob.size,
    read: async (offset, len) => {
      const end = Math.min(blob.size, offset + len);
      if (offset < 0 || offset > blob.size) return new Uint8Array(0);
      try {
        return new Uint8Array(await blob.slice(offset, end).arrayBuffer());
      } catch (e) {
        // The browser's own message ("The requested file could not be read...", "Array buffer allocation failed") never says where; a device report must.
        const inner = e instanceof Error ? e : new Error(String(e));
        const err = new Error(`reading bytes ${offset}..${end} of ${blob.size}: ${inner.name}: ${inner.message}`);
        err.name = inner.name; // NotReadableError stays recognisable (the file went away) for the export's "reconnect it" decision
        throw err;
      }
    },
  };
}

/** One packet as the engine sends it (`packets_json` in crates/wasm/src/media.rs). */
export interface PacketJson {
  offset: number;
  size: number;
  key: boolean;
  /** Presentation time, microseconds. */
  ts: number;
  dur: number;
  /** Ranges `[at, at + len)` of the packet's bytes that are not its own (the Ogg page headers inside a packet split across pages), in order, in the range's own coordinates. Absent: none. */
  skip?: [number, number][];
}

/** Largest single read when packets are fetched as one contiguous range (bigger spans fall back to per-packet reads). */
const MAX_SPAN = 32 * 1024 * 1024;

/**
 * Bytes of `packets` in order. Neighbouring packets (a GOP is contiguous in MP4/WebM) are read with one `Blob.slice`;
 * a span larger than 32 MiB or with big gaps is read packet by packet. `isStale` aborts between reads (cancelled seek).
 */
/** `bytes` with `[at, at + len)` taken out (a packet split across Ogg pages, joined again). */
export function withoutGap(bytes: Uint8Array, at: number, len: number): Uint8Array {
  const a = Math.max(0, Math.min(at, bytes.length));
  const b = Math.max(a, Math.min(at + len, bytes.length));
  const out = new Uint8Array(bytes.length - (b - a));
  out.set(bytes.subarray(0, a), 0);
  out.set(bytes.subarray(b), a);
  return out;
}

/** `bytes` with every `[at, len]` gap (original coordinates, in order) taken out. */
export function withoutGaps(bytes: Uint8Array, gaps: readonly [number, number][]): Uint8Array {
  let out = bytes;
  for (let i = gaps.length - 1; i >= 0; i--) out = withoutGap(out, gaps[i]![0], gaps[i]![1]); // last first: earlier positions stay valid
  return out;
}

export async function readPackets(src: ByteSource, packets: readonly PacketJson[], isStale: () => boolean): Promise<Uint8Array[]> {
  const out: Uint8Array[] = new Array<Uint8Array>(packets.length);
  let i = 0;
  while (i < packets.length) {
    if (isStale()) throw new DOMException("stale", "AbortError");
    const first = packets[i]!;
    let j = i;
    let end = first.offset + first.size;
    let used = first.size;
    while (j + 1 < packets.length) {
      const n = packets[j + 1]!;
      const nEnd = Math.max(end, n.offset + n.size);
      const start = Math.min(first.offset, n.offset);
      if (nEnd - start > MAX_SPAN || nEnd - start > 2 * (used + n.size) + 4096) break;
      end = nEnd;
      used += n.size;
      j++;
    }
    const span = packets.slice(i, j + 1);
    const start = Math.min(...span.map((p) => p.offset));
    const bytes = await src.read(start, end - start);
    for (let k = 0; k < span.length; k++) {
      const p = span[k]!;
      const slice = bytes.subarray(p.offset - start, p.offset - start + p.size);
      if (slice.length !== p.size) throw new Error("the file ended in the middle of a packet");
      out[i + k] = p.skip && p.skip.length ? withoutGaps(slice, p.skip) : slice;
    }
    i = j + 1;
  }
  return out;
}
