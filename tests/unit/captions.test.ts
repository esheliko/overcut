import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Project } from "../../packages/engine-client/src/model.generated";
import { PROJECT_SCHEMA_VERSION } from "../../packages/engine-client/src/project";
import { alignmentHeads, runSpeech, SpeechError, type CaptionCue, type SpeechRuntime, type SpeechSteps } from "../../packages/engine-client/src/speech";
import { createSpeechApi, type SpeechWorkerLike } from "../../packages/engine-client/src/speech-api";
import type { SpeechWorkerIn, SpeechWorkerOut } from "../../packages/engine-client/src/speech-worker";
import { scoreTranscript, wordErrorRate } from "../../packages/engine-client/src/speech-score";
import { defaultSpeechModel, MODEL_REGISTRY, modelBytes, modelById, modelStore, setModelStore, type ModelStore } from "../../packages/engine-client/src/models/store";
import { dirModelStore } from "../../packages/engine-client/src/models/dir-store";
import { urlModelStore } from "../../packages/engine-client/src/models/url-store";
import { captionTrackOps, speechMedia } from "../../apps/web/src/captions/captionOps";

const MS = 705_600;

/** A scripted step machine: encode, two decodes, then done. */
function fakeJob(log: string[]): SpeechSteps {
  const script = [
    { kind: "encode" },
    { kind: "decode", tokens: [1], fresh: true, attention: false },
    { kind: "decode", tokens: [2, 3, 4], fresh: true, attention: true },
    { kind: "done" },
  ];
  let i = 0;
  return {
    request: () => JSON.stringify(script[i]),
    mel: () => new Float32Array(80 * 3000),
    encoded: () => { log.push("encoded"); i++; },
    decoded: (l, a) => { log.push(`decoded ${l.length} ${a.length}`); i++; },
    progress: () => (i >= 3 ? 1 : 0),
    result: () => JSON.stringify({ language: "he", cues: [{ start: 0, end: MS * 500, text: "שלום", words: [{ text: "שלום", start: 0, end: MS * 400 }] }] }),
  };
}
const fakeRuntime = (log: string[]): SpeechRuntime => ({
  encode: async (mel) => { log.push(`encode ${mel.length}`); },
  decode: async (tokens, fresh, attention) => { log.push(`decode ${tokens.join(",")} ${fresh} ${attention}`); return { logits: new Float32Array(5), attention: new Float32Array(attention ? 6 : 0) }; },
});

test("the driver runs the step machine over the runtime in order and reports progress once per change", async () => {
  const log: string[] = [];
  const seen: number[] = [];
  const r = await runSpeech(fakeJob(log), fakeRuntime(log), { onProgress: (p) => seen.push(p) });
  assert.deepEqual(log, ["encode 240000", "encoded", "decode 1 true false", "decoded 5 0", "decode 2,3,4 true true", "decoded 5 6"]);
  assert.deepEqual(seen, [0, 1]);
  assert.equal(r.language, "he");
  assert.equal(r.cues[0]!.text, "שלום");
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(runSpeech(fakeJob([]), fakeRuntime([]), { signal: ctl.signal }), (e: unknown) => e instanceof SpeechError && e.code === "cancelled");
});

test("the registry holds the two pinned Whisper models from ADR 0008 with their sizes and checksums", () => {
  assert.deepEqual(MODEL_REGISTRY.map((m) => m.id), ["whisper-tiny_timestamped", "whisper-base_timestamped"]);
  const tiny = modelById("whisper-tiny_timestamped")!;
  const enc = tiny.files.find((f) => f.name === "onnx/encoder_model.onnx")!;
  assert.equal(enc.bytes, 32_894_434);
  assert.equal(enc.sha256, "8944ec04111e040305cdb07ac97f50363024255bf0bdc67ab93ecb76645f31ae");
  assert.equal(enc.url, "https://huggingface.co/onnx-community/whisper-tiny_timestamped/resolve/517244293732ee2d58139af5814231b7e6830a0d/onnx/encoder_model.onnx");
  assert.ok(tiny.files.some((f) => f.name === "vocab.json") && tiny.files.some((f) => f.name === "generation_config.json"));
  assert.equal(modelById("whisper-base_timestamped")!.files.find((f) => f.name === "onnx/decoder_model_merged.onnx")!.sha256, "cec3e1ce94220497665b629710fb24f049025d4f88673563f38e475af6b8a06d");
  assert.equal(defaultSpeechModel("web").tier, "tiny");
  assert.equal(defaultSpeechModel("desktop").tier, "base");
  assert.equal(modelBytes(tiny), 32_894_434 + 118_664_208);
  assert.ok(MODEL_REGISTRY.every((m) => m.licence === "MIT" && m.word_timestamps));
});

test("until a manager installs one, no model is installed; a store can be set and cleared", async () => {
  assert.equal(await modelStore().status("whisper-tiny_timestamped"), "missing");
  const fake: ModelStore = { status: async () => "ready", files: async () => new Map() };
  setModelStore(fake);
  assert.equal(await modelStore().status("x"), "ready");
  setModelStore(null);
  assert.equal(await modelStore().status("whisper-tiny_timestamped"), "missing");
});

test("the directory store reads <root>/<id>/<file> and says missing, partial or ready", async () => {
  const root = await mkdtemp(join(tmpdir(), "models-"));
  try {
    const id = "whisper-tiny_timestamped";
    const store = dirModelStore(root);
    assert.equal(await store.status(id), "missing");
    await mkdir(join(root, id, "onnx"), { recursive: true });
    await writeFile(join(root, id, "vocab.json"), "{}");
    assert.equal(await store.status(id), "partial");
    for (const f of modelById(id)!.files) await writeFile(join(root, id, f.name), f.name);
    assert.equal(await store.status(id), "ready");
    const files = await store.files(id);
    assert.equal(new TextDecoder().decode(files.get("onnx/encoder_model.onnx") as Uint8Array), "onnx/encoder_model.onnx");
    assert.equal(await store.status("nope"), "missing");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the URL store reads big files in 32 MB ranges", async () => {
  const asked: string[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range ?? "";
    asked.push(`${init?.method ?? "GET"} ${url.split("/").pop()} ${range}`);
    return new Response(range ? "x" : "{}", { status: range ? 206 : 200 });
  }) as typeof fetch;
  const store = urlModelStore("/m/", fetcher);
  assert.equal(await store.status("whisper-tiny_timestamped"), "ready");
  const files = await store.files("whisper-tiny_timestamped");
  assert.equal(files.size, modelById("whisper-tiny_timestamped")!.files.length);
  const dec = asked.filter((a) => a.startsWith("GET decoder_model_merged.onnx"));
  assert.equal(dec.length, Math.ceil(118_664_208 / (32 * 1024 * 1024)));
  assert.equal(dec[0], "GET decoder_model_merged.onnx bytes=0-33554431");
  assert.ok(asked.includes("GET vocab.json "));
});

test("word error rate and word times against a reference", () => {
  assert.equal(wordErrorRate("And so, my fellow Americans", "and so my fellow americans"), 0);
  assert.equal(wordErrorRate("a b c d", "a x c"), 0.5);
  const cues: CaptionCue[] = [{ start: 300 * MS, end: 1000 * MS, text: "And so", words: [{ text: "And", start: 0, end: 300 * MS }, { text: " so", start: 300 * MS, end: 700 * MS }] }];
  const s = scoreTranscript(cues, { text: "and so", words: [["And", 0.33, 0.6], ["so", 0.6, 0.98]] });
  assert.equal(s.matched, 2);
  assert.ok(Math.abs(s.maxStartError - 0.03) < 1e-9 && Math.abs(s.maxEndError - 0.02) < 1e-9);
});

const project = (): Project => ({
  schema_version: PROJECT_SCHEMA_VERSION, id: "p", name: "t", media: [],
  sequences: [{ id: "s", name: "S", frame_rate: { num: 30, den: 1 }, resolution: { width: 1920, height: 1080 }, sample_rate: 48000,
    tracks: [
      { id: "v", kind: "video", name: "V1", muted: false, locked: false, clips: [{ id: "c1", media: "m1", start: 0, source_in: 0, duration: 10 * 705_600_000, speed: { num: 1, den: 1 } }] },
      { id: "t", kind: "text", name: "T1", muted: false, locked: false, clips: [{ id: "c2", media: "0".repeat(32), start: 0, source_in: 0, duration: 705_600_000, speed: { num: 1, den: 1 }, text: { text: "Title" } as never }] },
    ] }],
});

test("cues become one new subtitle track whose cues keep their words (Hebrew untouched)", () => {
  let n = 0;
  const cues: CaptionCue[] = [
    { start: 100 * MS, end: 900 * MS, text: "שלום עולם", words: [{ text: "שלום", start: 0, end: 300 * MS }, { text: " עולם", start: 300 * MS, end: 800 * MS }] },
    { start: 800 * MS, end: 1500 * MS, text: "And so", words: [{ text: "And", start: 0, end: 200 * MS }, { text: " so", start: 200 * MS, end: 700 * MS }] },
  ];
  const { ops, first, count } = captionTrackOps(project(), cues, () => `id${n++}`, (k) => `Captions ${k}`);
  assert.equal(ops.length, 1);
  const op = ops[0]!;
  assert.ok(op.op === "add_track");
  if (op.op !== "add_track") return;
  assert.equal(op.track.name, "Captions 1");
  assert.equal(op.index, 2);
  assert.ok(op.track.subtitle_style && op.track.subtitle_style.text === "");
  assert.equal(count, 2);
  assert.equal(first, op.track.clips[0]!.id);
  const [a, b] = op.track.clips;
  assert.equal(a!.text!.text, "שלום עולם");
  assert.equal(a!.text!.words!.map((w) => w.text).join(""), a!.text!.text);
  // The first cue overlapped the second: it now ends where the next starts, and its words stay within it.
  assert.equal(a!.start + a!.duration, b!.start);
  assert.ok(a!.text!.words!.every((w) => w.end <= a!.duration));
  assert.deepEqual(speechMedia(project()), ["m1"]);
});

/** A fake captions Worker answering a start with progress then a result (or an error). */
function fakeWorker(sent: SpeechWorkerIn[], reply: (m: SpeechWorkerIn) => SpeechWorkerOut[]): () => SpeechWorkerLike {
  return () => {
    const w: SpeechWorkerLike = {
      onmessage: null,
      onerror: null,
      terminate: () => sent.push({ type: "cancel" }),
      postMessage: (m) => {
        sent.push(m);
        for (const out of reply(m)) queueMicrotask(() => w.onmessage?.({ data: out }));
      },
    };
    return w;
  };
}

test("Engine.speech refuses without an installed model and runs the Worker with one", async () => {
  const model = defaultSpeechModel("web");
  const missing: ModelStore = { status: async () => "partial", files: async () => new Map() };
  const sent: SpeechWorkerIn[] = [];
  const stats = { audioSeconds: 11, mixSeconds: 0.1, loadSeconds: 1, speechSeconds: 1.1, rtf: 0.1, backend: "onnxruntime-web" as const, threads: 4 };
  const api = createSpeechApi("web", fakeWorker(sent, (m) => (m.type === "start" ? [{ type: "progress", phase: "speech", value: 0.5 }, { type: "done", language: "en", cues: [], stats }] : [])));
  const input = { projectJson: "{}", sequence: "s", sources: {} };
  await assert.rejects(api.transcribe(input, model, missing), (e: unknown) => e instanceof SpeechError && e.code === "model_missing");
  assert.equal(sent.length, 0);
  const ready: ModelStore = { status: async () => "ready", files: async () => new Map([["vocab.json", new Uint8Array([1])]]) };
  const phases: string[] = [];
  const r = await api.transcribe(input, model, ready, { onProgress: (p, v) => phases.push(`${p} ${v}`) });
  assert.equal(r.language, "en");
  assert.deepEqual(phases, ["speech 0.5"]);
  const start = sent[0]!;
  assert.ok(start.type === "start" && start.files && "vocab.json" in start.files && !start.audioOnly);
  const failing = createSpeechApi("web", fakeWorker([], () => [{ type: "error", code: "no_audio", message: "There is no sound to caption." }]));
  await assert.rejects(failing.transcribe(input, model, ready), (e: unknown) => e instanceof SpeechError && e.code === "no_audio");
});

test("the desktop asks the Worker for audio only and recognises it natively", async () => {
  const sent: SpeechWorkerIn[] = [];
  const audio = new Float32Array(16_000 * 2);
  let native = "";
  const api = createSpeechApi("desktop", fakeWorker(sent, () => [{ type: "audio", audio, mixSeconds: 0.2 }]), async (a, m, lang) => {
    native = `${a.length} ${m.id} ${lang ?? "auto"}`;
    return JSON.stringify({ language: "en", cues: [], load_seconds: 1.5, threads: 4 });
  });
  const ready: ModelStore = { status: async () => "ready", files: async () => { throw new Error("the desktop reads its own folder"); } };
  const r = await api.transcribe({ projectJson: "{}", sequence: "s", sources: {} }, defaultSpeechModel("desktop"), ready);
  assert.equal(native, "32000 whisper-base_timestamped auto");
  assert.ok(sent[0]!.type === "start" && sent[0]!.audioOnly);
  assert.equal(r.stats.backend, "onnxruntime-native");
  assert.equal(r.stats.audioSeconds, 2);
  assert.equal(r.stats.loadSeconds, 1.5);
});

test("alignment heads come from generation_config.json", () => {
  assert.deepEqual(alignmentHeads('{"alignment_heads":[[2,2],[3,0]]}'), [[2, 2], [3, 0]]);
  assert.deepEqual(alignmentHeads("{}"), []);
});
