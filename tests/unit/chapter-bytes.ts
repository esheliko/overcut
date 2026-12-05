/**
 * Reads chapter marks back out of exported bytes (M3 T2-06), for the unit test and the smoke test: the MP4 `moov/udta/chpl` box and the Matroska / WebM
 * `Chapters` element before the first cluster. Small on purpose: it only walks what those two need. Times in microseconds.
 */
export interface ReadChapter { startUs: number; title: string }

const text = new TextDecoder();

function u32(b: Uint8Array, at: number): number {
  return ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!;
}

/** Children of an ISO BMFF container in `[from, to)`: type and payload range. */
function* boxes(b: Uint8Array, from: number, to: number): Generator<{ type: string; start: number; end: number }> {
  for (let at = from; at + 8 <= to;) {
    let size = u32(b, at), head = 8;
    if (size === 1) { size = u32(b, at + 8) * 2 ** 32 + u32(b, at + 12); head = 16; } else if (size === 0) size = to - at;
    if (size < head) return;
    yield { type: text.decode(b.subarray(at + 4, at + 8)), start: at + head, end: Math.min(to, at + size) };
    at += size;
  }
}

/** The `chpl` chapters of an MP4, or null when it has none. */
export function mp4Chapters(b: Uint8Array): ReadChapter[] | null {
  const moov = [...boxes(b, 0, b.length)].find((x) => x.type === "moov");
  const udta = moov && [...boxes(b, moov.start, moov.end)].find((x) => x.type === "udta");
  const chpl = udta && [...boxes(b, udta.start, udta.end)].find((x) => x.type === "chpl");
  if (!chpl) return null;
  let at = chpl.start;
  const version = b[at]!;
  at += 4 + (version ? 4 : 0);
  const n = b[at++]!;
  const out: ReadChapter[] = [];
  for (let i = 0; i < n; i++) {
    const t100ns = u32(b, at) * 2 ** 32 + u32(b, at + 4);
    const len = b[at + 8]!;
    out.push({ startUs: Math.round(t100ns / 10), title: text.decode(b.subarray(at + 9, at + 9 + len)) });
    at += 9 + len;
  }
  return out;
}

function vint(b: Uint8Array, at: number, keepMarker: boolean): { value: number; len: number } {
  const first = b[at]!;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  let value = keepMarker ? first : first & (0xff >> len);
  for (let i = 1; i < len; i++) value = value * 256 + b[at + i]!;
  const unknown = !keepMarker && value === 2 ** (7 * len) - 1;
  return { value: unknown ? Infinity : value, len };
}

function* elements(b: Uint8Array, from: number, to: number): Generator<{ id: number; start: number; end: number }> {
  for (let at = from; at < to;) {
    const id = vint(b, at, true), size = vint(b, at + id.len, false);
    const start = at + id.len + size.len, end = Math.min(to, start + size.value);
    yield { id: id.value, start, end };
    at = end;
  }
}

const uint = (b: Uint8Array, s: number, e: number): number => { let v = 0; for (let i = s; i < e; i++) v = v * 256 + b[i]!; return v; };

/** The `Chapters` of a Matroska / WebM file (looked for before the first cluster, where players read them), or null when it has none. */
export function matroskaChapters(b: Uint8Array): ReadChapter[] | null {
  const segment = [...elements(b, 0, b.length)].find((e) => e.id === 0x18538067);
  if (!segment) return null;
  for (const top of elements(b, segment.start, segment.end)) {
    if (top.id === 0x1f43b675) return null; // a cluster: no chapters in the header
    if (top.id !== 0x1043a770) continue;
    const out: ReadChapter[] = [];
    for (const edition of elements(b, top.start, top.end)) {
      if (edition.id !== 0x45b9) continue;
      for (const atom of elements(b, edition.start, edition.end)) {
        if (atom.id !== 0xb6) continue;
        let startUs = 0, title = "";
        for (const f of elements(b, atom.start, atom.end)) {
          if (f.id === 0x91) startUs = Math.round(uint(b, f.start, f.end) / 1000);
          if (f.id === 0x80) for (const d of elements(b, f.start, f.end)) if (d.id === 0x85) title = text.decode(b.subarray(d.start, d.end));
        }
        out.push({ startUs, title });
      }
    }
    return out;
  }
  return null;
}
