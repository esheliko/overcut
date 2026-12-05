import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Sha256, sha256Hex } from "../../apps/web/src/models/sha256";
import type { ModelError} from "../../apps/web/src/models/download";
import { downloadModel, modelDir, type DiskState, type ModelDisk } from "../../apps/web/src/models/download";
import type { ModelEntry } from "@app/engine-client";

const hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

test("sha256: matches node's digest for empty, short, block-edge and chunked input", () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 70_001]) {
    const b = new Uint8Array(randomBytes(n));
    assert.equal(sha256Hex(b), hex(b), `length ${n}`);
    const h = new Sha256();
    for (let i = 0; i < n; i += 37) h.update(b.subarray(i, i + 37));
    assert.equal(h.hex(), hex(b), `chunked ${n}`);
  }
  assert.equal(sha256Hex(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

/** In-memory disk; `quotaAt` makes a write fail once a file would pass that many bytes. */
function memDisk(quotaAt = Infinity) {
  const files = new Map<string, Uint8Array>();
  const states = new Map<string, DiskState>();
  const disk: ModelDisk = {
    size: async (d, n) => files.get(`${d}/${n}`)?.length ?? 0,
    async *read(d, n) {
      const b = files.get(`${d}/${n}`) ?? new Uint8Array();
      for (let i = 0; i < b.length; i += 7) yield b.subarray(i, i + 7);
    },
    async writer(d, n, at) {
      const key = `${d}/${n}`;
      let cur = (files.get(key) ?? new Uint8Array()).slice(0, at);
      files.set(key, cur);
      return {
        async write(c) {
          if (cur.length + c.length > quotaAt) throw new DOMException("full", "QuotaExceededError");
          const next = new Uint8Array(cur.length + c.length);
          next.set(cur);
          next.set(c, cur.length);
          cur = next;
          files.set(key, cur);
        },
        async close() {},
      };
    },
    remove: async (d, n) => void files.delete(`${d}/${n}`),
    state: async (d) => states.get(d) ?? null,
    setState: async (d, s) => void states.set(d, structuredClone(s)),
  };
  return { disk, files, states };
}

type Call = { url: string; range: string | null };
/** A server for `data` that honours `Range` (unless `ignoreRange`), sends chunks of 10 bytes, and can stop after `cutAfter` bytes. */
function fakeFetch(data: Map<string, Uint8Array>, opts: { ignoreRange?: boolean; cutAfter?: number; status?: number } = {}) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
    calls.push({ url: u, range });
    const signal = init?.signal;
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    if (opts.status) return new Response("no", { status: opts.status });
    const body = data.get(u);
    if (!body) return new Response("missing", { status: 404 });
    const start = range && !opts.ignoreRange ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
    if (start > body.length) return new Response(null, { status: 416 });
    const part = body.subarray(start);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (signal?.aborted) return c.error(new DOMException("aborted", "AbortError"));
        if (opts.cutAfter !== undefined && sent >= opts.cutAfter) return c.error(new TypeError("network error"));
        if (sent >= part.length) return c.close();
        const n = Math.min(10, part.length - sent);
        c.enqueue(part.slice(sent, sent + n));
        sent += n;
      },
    });
    return start > 0 ? new Response(stream, { status: 206, headers: { "content-range": `bytes ${start}-${body.length - 1}/${body.length}` } }) : new Response(stream, { status: 200 });
  }) as typeof fetch;
  return { fn, calls };
}

const A = new Uint8Array(randomBytes(95));
const B = new Uint8Array(randomBytes(40));
const entry: ModelEntry = {
  id: "tiny-test", task: "stt", tier: "tiny", version: "1", format: "onnx", name: "Tiny test", licence: "MIT", languages: "multilingual",
  runtime_bytes: 0, peak_ram_bytes: 0, word_timestamps: true, default_on: ["web"],
  files: [
    { name: "a.bin", url: "https://models.test/a.bin", sha256: hex(A), bytes: A.length },
    { name: "b.bin", url: "https://models.test/b.bin", sha256: hex(B), bytes: B.length },
  ],
};
const server = () => new Map([["https://models.test/a.bin", A], ["https://models.test/b.bin", B]]);
const dir = modelDir(entry);

test("download: fetches every file, verifies it, reports progress and each request, and marks the model ready", async () => {
  const { disk, files, states } = memDisk();
  const { fn, calls } = fakeFetch(server());
  const progress: number[] = [];
  const requests: { url: string; bytes: number }[] = [];
  await downloadModel(entry, { fetch: fn, disk, signal: new AbortController().signal, onProgress: (p) => progress.push(p.done), onRequest: (r) => requests.push(r) });
  assert.deepEqual(files.get(`${dir}/a.bin`), A);
  assert.deepEqual(files.get(`${dir}/b.bin`), B);
  assert.deepEqual(states.get(dir), { version: "1", verified: ["a.bin", "b.bin"], ready: true });
  assert.equal(progress.at(-1), A.length + B.length);
  assert.deepEqual(calls.map((c) => c.range), [null, null], "a cross-origin first request sends no Range (no CORS preflight)");
  assert.deepEqual(requests, [{ url: "https://models.test/a.bin", bytes: 95 }, { url: "https://models.test/b.bin", bytes: 40 }]);
});

test("download: a same-origin request always carries Range (so the service worker leaves it alone)", async () => {
  const { disk } = memDisk();
  const own = new Map([["https://app.test/m/a.bin", A], ["https://app.test/m/b.bin", B]]);
  const { fn, calls } = fakeFetch(own);
  const e = { ...entry, files: entry.files.map((f) => ({ ...f, url: f.url.replace("https://models.test/", "https://app.test/m/") })) };
  await downloadModel(e, { fetch: fn, disk, signal: new AbortController().signal, origin: "https://app.test" });
  assert.deepEqual(calls.map((c) => c.range), ["bytes=0-", "bytes=0-"]);
});

test("download: a lost connection keeps the bytes; the next try resumes from that byte offset with Range", async () => {
  const { disk, files, states } = memDisk();
  const cut = fakeFetch(server(), { cutAfter: 30 });
  await assert.rejects(downloadModel(entry, { fetch: cut.fn, disk, signal: new AbortController().signal }), (e: ModelError) => e.code === "offline");
  assert.equal(files.get(`${dir}/a.bin`)?.length, 30);
  assert.equal(states.get(dir)?.ready ?? false, false);
  const { fn, calls } = fakeFetch(server());
  await downloadModel(entry, { fetch: fn, disk, signal: new AbortController().signal });
  assert.equal(calls[0]!.range, "bytes=30-");
  assert.deepEqual(files.get(`${dir}/a.bin`), A);
  assert.equal(states.get(dir)?.ready, true);
});

test("download: a server that ignores Range (200) starts the file over and still verifies", async () => {
  const { disk, files } = memDisk();
  await assert.rejects(downloadModel(entry, { fetch: fakeFetch(server(), { cutAfter: 20 }).fn, disk, signal: new AbortController().signal }));
  const { fn, calls } = fakeFetch(server(), { ignoreRange: true });
  await downloadModel(entry, { fetch: fn, disk, signal: new AbortController().signal });
  assert.equal(calls[0]!.range, "bytes=20-");
  assert.deepEqual(files.get(`${dir}/a.bin`), A);
});

test("download: verified files are not fetched again", async () => {
  const { disk } = memDisk();
  await downloadModel(entry, { fetch: fakeFetch(server()).fn, disk, signal: new AbortController().signal });
  const { fn, calls } = fakeFetch(server());
  await downloadModel(entry, { fetch: fn, disk, signal: new AbortController().signal });
  assert.equal(calls.length, 0);
});

test("download: cancel stops with code cancelled, keeps the partial file, and resume finishes it", async () => {
  const { disk, files, states } = memDisk();
  const ac = new AbortController();
  await assert.rejects(
    downloadModel(entry, { fetch: fakeFetch(server()).fn, disk, signal: ac.signal, onProgress: (p) => { if (p.done >= 50) ac.abort(); } }),
    (e: ModelError) => e.code === "cancelled",
  );
  const kept = files.get(`${dir}/a.bin`)?.length ?? 0;
  assert.ok(kept >= 50 && kept < A.length, `kept ${kept}`);
  assert.equal(states.get(dir)?.ready ?? false, false);
  const { fn, calls } = fakeFetch(server());
  await downloadModel(entry, { fetch: fn, disk, signal: new AbortController().signal });
  assert.equal(calls[0]!.range, `bytes=${kept}-`);
  assert.equal(states.get(dir)?.ready, true);
});

test("download: a checksum mismatch deletes the file and fails with code checksum", async () => {
  const { disk, files, states } = memDisk();
  const bad = { ...entry, files: [{ ...entry.files[0]!, sha256: "0".repeat(64) }] };
  await assert.rejects(downloadModel(bad, { fetch: fakeFetch(server()).fn, disk, signal: new AbortController().signal }), (e: ModelError) => e.code === "checksum");
  assert.equal(files.has(`${dir}/a.bin`), false);
  assert.equal(states.get(dir)?.ready ?? false, false);
});

test("download: a server sending more bytes than expected fails as checksum and leaves nothing", async () => {
  const { disk, files } = memDisk();
  const small = { ...entry, files: [{ ...entry.files[0]!, bytes: 50 }] };
  await assert.rejects(downloadModel(small, { fetch: fakeFetch(server()).fn, disk, signal: new AbortController().signal }), (e: ModelError) => e.code === "checksum");
  assert.equal(files.has(`${dir}/a.bin`), false);
});

test("download: a full disk fails with code quota (during the write, and up front when the browser reports too little space)", async () => {
  const { disk, files } = memDisk(60);
  await assert.rejects(downloadModel(entry, { fetch: fakeFetch(server()).fn, disk, signal: new AbortController().signal }), (e: ModelError) => e.code === "quota");
  assert.ok((files.get(`${dir}/a.bin`)?.length ?? 0) <= 60, "what was written stays for a resume once space is freed");
  const { fn, calls } = fakeFetch(server());
  await assert.rejects(downloadModel(entry, { fetch: fn, disk: memDisk().disk, signal: new AbortController().signal, free: async () => 100 }), (e: ModelError) => e.code === "quota");
  assert.equal(calls.length, 0, "nothing is fetched when it cannot fit");
});

test("download: HTTP errors and no connection map to their codes", async () => {
  await assert.rejects(downloadModel(entry, { fetch: fakeFetch(server(), { status: 503 }).fn, disk: memDisk().disk, signal: new AbortController().signal }), (e: ModelError) => e.code === "http" && /503/.test(e.message));
  const offline = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  const requests: string[] = [];
  await assert.rejects(downloadModel(entry, { fetch: offline, disk: memDisk().disk, signal: new AbortController().signal, onRequest: (r) => requests.push(r.url) }), (e: ModelError) => e.code === "offline");
  assert.deepEqual(requests, ["https://models.test/a.bin"], "a failed request is still listed in the network log");
});

test("download: a Range answer starting at the wrong byte is refused and the partial file dropped", async () => {
  const { disk, files } = memDisk();
  await assert.rejects(downloadModel(entry, { fetch: fakeFetch(server(), { cutAfter: 20 }).fn, disk, signal: new AbortController().signal }));
  const wrong = (async () => new Response(new Uint8Array(5), { status: 206, headers: { "content-range": "bytes 0-4/95" } })) as typeof fetch;
  await assert.rejects(downloadModel(entry, { fetch: wrong, disk, signal: new AbortController().signal }), (e: ModelError) => e.code === "http");
  assert.equal(files.has(`${dir}/a.bin`), false);
});

test("download: a file listed with bytes 0 and no checksum (not pinned yet) is fetched whole, again on each try, and accepted", async () => {
  const { disk, files, states } = memDisk();
  const e = { ...entry, files: [{ ...entry.files[1]!, bytes: 0, sha256: "" }, entry.files[0]!] };
  await assert.rejects(downloadModel(e, { fetch: fakeFetch(server(), { cutAfter: 20 }).fn, disk, signal: new AbortController().signal }));
  assert.equal(files.get(`${dir}/b.bin`)?.length, 20);
  const { fn, calls } = fakeFetch(server());
  const progress: number[] = [];
  await downloadModel(e, { fetch: fn, disk, signal: new AbortController().signal, onProgress: (p) => progress.push(p.done) });
  assert.deepEqual(files.get(`${dir}/b.bin`), B);
  assert.equal(states.get(dir)?.ready, true);
  assert.ok(progress.every((n) => n <= A.length), "an unsized file never pushes progress past the known total");
  assert.ok(calls.every((c) => c.range === null), "nothing to resume for an unsized file");
});
