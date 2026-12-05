import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chapterClock, chaptersFitVideoSites, chaptersText, chaptersVtt, chplPayload, exportChapters, firstChapterStretch, matroskaChapters as matroskaElement, MAX_CHAPTERS, utf8Prefix, type ExportChapter } from "../../packages/engine-client/src/export/chapters";
import { createMuxer } from "../../packages/engine-client/src/export/mux";
import type { Marker } from "../../packages/engine-client/src/model.generated";
import { matroskaChapters, mp4Chapters } from "./chapter-bytes";

// M3 T2-06: chapter markers -> the export's chapter list -> MP4 `chpl` / WebM `Chapters` / WebVTT / video-site text (docs/features/markers.md).
const TPS = 705_600_000;
const id = (n: number) => n.toString(16).padStart(32, "0");
const mark = (n: number, sec: number, name: string, kind: Marker["kind"] = "chapter"): Marker => ({ id: id(n), time: Math.round(sec * TPS), name, kind });
const plan = (markers: Marker[], startFrame = 0, totalFrames = 30 * 60) => ({ sequence: { markers }, fpsNum: 30, fpsDen: 1, startFrame, totalFrames });

test("chapters come from chapter markers inside the range, in order, relative to the export start", () => {
  const m = [mark(3, 40, "Third"), mark(1, 12, "First"), mark(9, 20, "plain", "marker"), mark(2, 25, ""), mark(4, 70, "After the end"), mark(5, 5, "Before the range")];
  const got = exportChapters(plan(m, 10 * 30, 50 * 30)); // frames 300..1800 = 10 s .. 60 s
  assert.deepEqual(got.map((c) => [c.title, c.markedUs, c.startUs, c.endUs]), [
    ["First", 2_000_000, 0, 15_000_000], // first at zero: it covers the 2 s before its marker
    ["Chapter 2", 15_000_000, 15_000_000, 30_000_000], // unnamed -> "Chapter N"
    ["Third", 30_000_000, 30_000_000, 50_000_000], // the last ends with the file
  ]);
  assert.equal(firstChapterStretch(got), 2_000_000);
});

test("two chapters at one time keep the first by id; none without chapter markers; at most 255", () => {
  assert.deepEqual(exportChapters(plan([mark(2, 5, "B"), mark(1, 5, "A")])).map((c) => c.title), ["A"]);
  assert.deepEqual(exportChapters(plan([mark(1, 5, "x", "marker")])), []);
  assert.deepEqual(exportChapters({ sequence: {}, fpsNum: 30, fpsDen: 1, startFrame: 0, totalFrames: 30 }), []);
  const many = Array.from({ length: 300 }, (_, i) => mark(i + 1, i * 0.1, `c${i}`));
  assert.equal(exportChapters(plan(many)).length, MAX_CHAPTERS);
  assert.equal(firstChapterStretch(exportChapters(plan([mark(1, 0, "Start")]))), 0);
});

test("chapter times read MM:SS under an hour and H:MM:SS after", () => {
  assert.equal(chapterClock(0), "00:00");
  assert.equal(chapterClock(59_999_999), "00:59");
  assert.equal(chapterClock(61_500_000), "01:01");
  assert.equal(chapterClock(3_600_000_000), "1:00:00");
  assert.equal(chapterClock(36_061_000_000), "10:01:01");
});

const three: ExportChapter[] = [
  { startUs: 0, endUs: 12_000_000, title: "Intro", markedUs: 3_000_000 },
  { startUs: 12_000_000, endUs: 75_250_000, title: "The --> middle\npart", markedUs: 12_000_000 },
  { startUs: 75_250_000, endUs: 90_000_000, title: "Fin é", markedUs: 75_250_000 },
];

test("video-site text starts at 00:00; WebVTT chapters are numbered cues", () => {
  assert.equal(chaptersText(three), "00:00 Intro\n00:12 The --> middle part\n01:15 Fin é\n");
  assert.equal(chaptersText([]), "");
  assert.equal(chaptersVtt(three), "WEBVTT\n\n1\n00:00:00.000 --> 00:00:12.000\nIntro\n\n2\n00:00:12.000 --> 00:01:15.250\nThe -> middle part\n\n3\n00:01:15.250 --> 00:01:30.000\nFin é\n");
  assert.equal(chaptersVtt([]), "WEBVTT\n");
});

test("video sites show chapters only with three or more, each at least 10 s", () => {
  assert.equal(chaptersFitVideoSites(three), true);
  assert.equal(chaptersFitVideoSites(three.slice(0, 2)), false);
  assert.equal(chaptersFitVideoSites([...three.slice(0, 2), { startUs: 75_250_000, endUs: 80_000_000, title: "short", markedUs: 75_250_000 }]), false);
});

test("chpl titles are cut to 255 bytes on a character boundary", () => {
  assert.equal(utf8Prefix("é".repeat(200), 255).length, 254);
  const bytes = chplPayload([{ startUs: 1_500_000, endUs: 2_000_000, title: "a".repeat(300), markedUs: 1_500_000 }]);
  assert.deepEqual([...bytes.subarray(0, 9)], [1, 0, 0, 0, 0, 0, 0, 0, 1]); // version 1, flags, reserved, count
  assert.equal(new DataView(bytes.buffer).getBigUint64(9), 15_000_000n); // 100 ns units
  assert.equal(bytes[17], 255);
});

// ---- the real muxer, in Node: fake WebCodecs chunks (the muxer copies their bytes), positioned writes into memory ----
class Chunk {
  readonly byteLength: number;
  constructor(readonly o: { type: "key" | "delta"; timestamp: number; duration: number; data: Uint8Array }) { this.byteLength = o.data.length; }
  get type() { return this.o.type; }
  get timestamp() { return this.o.timestamp; }
  get duration() { return this.o.duration; }
  copyTo(dst: Uint8Array) { dst.set(this.o.data); }
}
const g = globalThis as Record<string, unknown>;
g.EncodedVideoChunk ??= class extends Chunk {};
g.EncodedAudioChunk ??= class extends Chunk {};

async function mux(container: "mp4" | "webm", chapters: ExportChapter[]): Promise<Uint8Array> {
  let buf = new Uint8Array(1 << 16), size = 0;
  const target = new WritableStream<{ type: "write"; data: Uint8Array; position: number }>({
    write(c) {
      const end = c.position + c.data.length;
      if (end > buf.length) { const n = new Uint8Array(end * 2); n.set(buf); buf = n; }
      buf.set(c.data, c.position);
      size = Math.max(size, end);
    },
  });
  const m = await createMuxer({ container, videoCodec: container === "mp4" ? "avc" : "vp9", audioCodec: "opus", frameRate: 30, maxVideoPackets: 40, maxAudioPackets: 80, target, chapters });
  const V = g.EncodedVideoChunk as new (o: Chunk["o"]) => EncodedVideoChunk, A = g.EncodedAudioChunk as new (o: Chunk["o"]) => EncodedAudioChunk;
  const config = { codec: container === "mp4" ? "avc1.42001f" : "vp09.00.10.08", codedWidth: 64, codedHeight: 64, ...(container === "mp4" ? { description: new Uint8Array([1, 0x42, 0, 0x1f, 0xff, 0xe0, 0]) } : {}) };
  for (let i = 0; i < 30; i++) await m.addVideo(new V({ type: i ? "delta" : "key", timestamp: Math.round((i * 1e6) / 30), duration: 33_333, data: new Uint8Array([0x82, 0x49, 0x83, 0x42, 0, i]) }), i ? undefined : { decoderConfig: config });
  for (let i = 0; i < 50; i++) await m.addAudio(new A({ type: "key", timestamp: i * 20_000, duration: 20_000, data: new Uint8Array([0xfc, 0xff, 0xfe]) }), i ? undefined : { decoderConfig: { codec: "opus", sampleRate: 48_000, numberOfChannels: 2 } });
  await m.finalize();
  return buf.slice(0, size);
}

const inFile: ExportChapter[] = [
  { startUs: 0, endUs: 400_000, title: "Intro", markedUs: 100_000 },
  { startUs: 400_000, endUs: 700_000, title: "Middle part", markedUs: 400_000 },
  { startUs: 700_000, endUs: 1_000_000, title: "Fin é", markedUs: 700_000 },
];
const want = inFile.map(({ startUs, title }) => ({ startUs, title }));
const hasFfprobe = spawnSync("ffprobe", ["-version"]).status === 0;

/** What FFmpeg reads (when it is installed): the reference reader for both containers. */
function ffprobeChapters(bytes: Uint8Array, ext: string): { startUs: number; title: string }[] {
  const dir = mkdtempSync(join(tmpdir(), "overcut-chapters-"));
  try {
    const file = join(dir, `x.${ext}`);
    writeFileSync(file, bytes);
    const r = spawnSync("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_chapters", file], { encoding: "utf8" });
    return (JSON.parse(r.stdout) as { chapters: { start_time: string; tags?: { title?: string } }[] }).chapters.map((c) => ({ startUs: Math.round(Number(c.start_time) * 1e6), title: c.tags?.title ?? "" }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const container of ["mp4", "webm"] as const) {
  test(`a ${container} export carries its chapters (read back from the bytes${hasFfprobe ? " and by ffprobe" : ""})`, async () => {
    const bytes = await mux(container, inFile);
    assert.deepEqual(container === "mp4" ? mp4Chapters(bytes) : matroskaChapters(bytes), want);
    if (hasFfprobe) assert.deepEqual(ffprobeChapters(bytes, container), want);
    const plain = await mux(container, []); // no chapters: no box / element, and the MP4 keeps its default metadata layout
    assert.equal(container === "mp4" ? mp4Chapters(plain) : matroskaChapters(plain), null);
  });
}

test("the Matroska Chapters element is empty for no chapters", () => {
  assert.equal(matroskaElement([]).length, 0);
});
