import assert from "node:assert/strict";
import { test } from "node:test";
import { KEEP_CHUNK_BYTES, copyPercent, parsePart, recordDue, resumeAt, unfinishedList, type KeptPart } from "../../apps/web/src/media/keep-plan";

const MB = 1024 * 1024;
const file = { name: "clip.mp4", size: 511 * MB };
const part = (committed: number, over: Partial<KeptPart> = {}): KeptPart => ({ name: "clip.mp4", size: 511 * MB, owner: "p1", committed, ...over });

test("a copy cut short goes on from its committed length", () => {
  assert.equal(resumeAt(part(280 * MB), 284 * MB, file), 280 * MB); // bytes past the record were never confirmed: written again
  assert.equal(resumeAt(part(0), 0, file), 0);
});

test("never past what is really on disk, nor past the end of the file", () => {
  assert.equal(resumeAt(part(280 * MB), 100 * MB, file), 100 * MB); // the data file is shorter than the record says (storage trimmed it)
  assert.equal(resumeAt(part(600 * MB, { size: 511 * MB }), 600 * MB, file), 511 * MB);
});

test("no record, or a record of another file under the same key, starts over", () => {
  assert.equal(resumeAt(null, 300 * MB, file), 0);
  assert.equal(resumeAt(part(280 * MB, { name: "other.mp4" }), 300 * MB, file), 0);
  assert.equal(resumeAt(part(280 * MB, { size: 512 * MB }), 300 * MB, file), 0);
});

test("a torn or foreign record reads as no record", () => {
  assert.deepEqual(parsePart(JSON.stringify(part(4 * MB))), part(4 * MB));
  assert.equal(parsePart(""), null);
  assert.equal(parsePart('{"name":"clip.mp4","size":10,"owner":"p1","comm'), null); // cut off mid-write
  assert.equal(parsePart(JSON.stringify({ ...part(1), committed: -1 })), null);
  assert.equal(parsePart(JSON.stringify({ ...part(1), committed: 1.5 })), null);
  assert.equal(parsePart(JSON.stringify({ ...part(1), size: "10" })), null);
  assert.equal(parsePart("[]"), null);
});

test("a committed-length record is written every chunk and at the end", () => {
  assert.equal(recordDue(KEEP_CHUNK_BYTES - 1, 0, 100 * MB), false);
  assert.equal(recordDue(KEEP_CHUNK_BYTES, 0, 100 * MB), true);
  assert.equal(recordDue(9 * MB, 8 * MB, 100 * MB), false);
  assert.equal(recordDue(100 * MB, 99 * MB, 100 * MB), true); // the last bytes are always recorded
  assert.equal(recordDue(3000, 0, 3000), true); // a file smaller than a chunk
});

test("the percent never says 100 before the copy is finished", () => {
  assert.equal(copyPercent(0, file.size), 0);
  assert.equal(copyPercent(Math.round(0.55 * file.size), file.size), 55);
  assert.equal(copyPercent(file.size - 1, file.size), 99);
  assert.equal(copyPercent(file.size, file.size), 99);
  assert.equal(copyPercent(5, 0), 0);
});

test("the running copies list says each file and how far it is", () => {
  const running = new Map([
    ["a", { name: "clip.mp4", size: 200, done: 110 }],
    ["b", { name: "song.mp3", size: 100, done: 0 }],
  ]);
  assert.deepEqual(unfinishedList(running), [{ key: "a", name: "clip.mp4", percent: 55 }, { key: "b", name: "song.mp3", percent: 0 }]);
  assert.deepEqual(unfinishedList(new Map()), []);
});

test("a chunked copy interrupted at any point resumes to an identical file", async () => {
  // The worker's loop, on memory: write chunks, record after each, stop at a random point, then resume from the record.
  const src = new Uint8Array(3 * KEEP_CHUNK_BYTES + 12345).map((_, i) => (i * 31 + 7) & 255);
  for (const stopAfter of [1, 2, 3]) {
    const disk = new Uint8Array(src.length);
    let onDisk = 0;
    let rec: KeptPart | null = null;
    const run = (from: number, chunksAllowed: number) => {
      let at = from;
      let recorded = from;
      let chunks = 0;
      while (at < src.length) {
        const n = Math.min(64 * 1024, src.length - at);
        disk.set(src.subarray(at, at + n), at);
        at += n;
        onDisk = Math.max(onDisk, at);
        if (recordDue(at, recorded, src.length)) {
          rec = { name: "f", size: src.length, owner: "p", committed: at };
          recorded = at;
          if (++chunks >= chunksAllowed) return; // the tab goes away right after a record
        }
      }
    };
    run(0, stopAfter);
    // Bytes after the record that were half written are garbage: the resume overwrites them.
    disk.fill(0, rec!.committed, Math.min(src.length, rec!.committed + 1000));
    const from = resumeAt(parsePart(JSON.stringify(rec)), onDisk, { name: "f", size: src.length });
    assert.equal(from, stopAfter * KEEP_CHUNK_BYTES);
    run(from, Infinity);
    assert.deepEqual(disk, src);
  }
});
