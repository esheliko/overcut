/**
 * Desktop auto captions on the shell's ONNX Runtime (`speech-native.ts`, M3 T1-02b): the command contract over a fake `invoke`/`listen`,
 * the model pick (base, tiny when only tiny is installed), and the shell's failures as `SpeechError` codes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SpeechError } from "../../packages/engine-client/src/speech";
import { createNativeSpeech, parseSpeechFailure, pickDesktopModel } from "../../packages/engine-client/src/speech-native";
import { modelById, type ModelStore } from "../../packages/engine-client/src/models/store";
import type { Invoke } from "../../packages/engine-client/src/native-media";
import type { Listen } from "../../packages/engine-client/src/desktop";

const BASE = modelById("whisper-base_timestamped")!;
const TINY = modelById("whisper-tiny_timestamped")!;

interface Call {
  cmd: string;
  args?: Record<string, unknown> | Uint8Array;
  headers?: Record<string, string>;
}

function fakeShell(answer: (c: Call, emit: (p: [string, number]) => void) => unknown): { invoke: Invoke; listen: Listen; calls: Call[]; listeners: () => number } {
  const calls: Call[] = [];
  const handlers = new Set<(e: { payload: [string, number] }) => void>();
  const emit = (p: [string, number]) => handlers.forEach((h) => h({ payload: p }));
  const invoke = (async (cmd: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }) => {
    const c = { cmd, args, headers: options?.headers };
    calls.push(c);
    return answer(c, emit);
  }) as Invoke;
  const listen = (async (_event: string, handler: (e: { payload: [string, number] }) => void) => {
    handlers.add(handler);
    return () => handlers.delete(handler);
  }) as unknown as Listen;
  return { invoke, listen, calls, listeners: () => handlers.size };
}

test("without an ONNX Runtime in the shell there is no native runner", async () => {
  const none = fakeShell(() => JSON.stringify({ available: false, reason: "no ONNX Runtime library was found" }));
  assert.equal(await createNativeSpeech(none.invoke, none.listen), null);
  const old = fakeShell(() => { throw new Error("command speech_native_info not found"); });
  assert.equal(await createNativeSpeech(old.invoke, old.listen), null);
});

test("the audio goes as a binary body with the model and language, progress comes back by job", async () => {
  const shell = fakeShell((c, emit) => {
    if (c.cmd === "speech_native_info") return JSON.stringify({ available: true, version: "1.31.1", threads: 4 });
    if (c.cmd === "speech_transcribe") {
      emit(["another-job", 0.9]);
      emit([c.headers!["x-job"]!, 0.5]);
      return JSON.stringify({ language: "en", cues: [] });
    }
    return undefined;
  });
  const native = await createNativeSpeech(shell.invoke, shell.listen);
  assert.ok(native);
  const audio = new Float32Array([0.25, -0.5, 1]);
  const progress: number[] = [];
  const out = await native(audio, BASE, "he", { onProgress: (f) => progress.push(f) });
  assert.equal(JSON.parse(out).language, "en");
  const call = shell.calls.find((c) => c.cmd === "speech_transcribe")!;
  assert.ok(call.args instanceof Uint8Array && call.args.byteLength === 12);
  assert.deepEqual(Array.from(new Float32Array((call.args as Uint8Array).slice().buffer)), [0.25, -0.5, 1]);
  assert.equal(call.headers!["x-model"], BASE.id);
  assert.equal(call.headers!["x-version"], BASE.version);
  assert.equal(call.headers!["x-language"], "he");
  assert.deepEqual(progress, [0.5], "only this job's progress");
  assert.equal(shell.listeners(), 0, "the progress listener is removed");
  await native(audio, BASE, undefined);
  assert.equal(shell.calls.filter((c) => c.cmd === "speech_transcribe")[1]!.headers!["x-language"], "", "no language: detect");
});

test("abort asks the shell to cancel and the rejection keeps its code", async () => {
  const ctl = new AbortController();
  const shell = fakeShell((c) => {
    if (c.cmd === "speech_native_info") return JSON.stringify({ available: true });
    if (c.cmd === "speech_transcribe") {
      ctl.abort();
      throw JSON.stringify({ code: "cancelled", message: "Captions were cancelled." });
    }
    return undefined;
  });
  const native = (await createNativeSpeech(shell.invoke, shell.listen))!;
  await assert.rejects(native(new Float32Array(4), BASE, undefined, { signal: ctl.signal }), (e: unknown) => e instanceof SpeechError && e.code === "cancelled");
  assert.deepEqual(shell.calls.find((c) => c.cmd === "speech_cancel")?.args, { job: shell.calls.find((c) => c.cmd === "speech_transcribe")!.headers!["x-job"] });
  await assert.rejects(native(new Float32Array(4), BASE, undefined, { signal: ctl.signal }), (e: unknown) => e instanceof SpeechError && e.code === "cancelled", "already aborted");
});

test("the shell's failures become SpeechError codes", () => {
  assert.equal(parseSpeechFailure(JSON.stringify({ code: "model_missing", message: "not installed" })).code, "model_missing");
  assert.equal(parseSpeechFailure(JSON.stringify({ code: "weird", message: "x" })).code, "failed");
  const plain = parseSpeechFailure(new Error("boom"));
  assert.equal(plain.code, "failed");
  assert.equal(plain.message, "boom");
});

test("the desktop runs base, tiny when only tiny is installed, and asks for base when neither is", async () => {
  const store = (ready: string[]): ModelStore => ({ status: async (id) => (ready.includes(id) ? "ready" : "missing"), files: async () => new Map() });
  assert.equal((await pickDesktopModel(store([BASE.id, TINY.id]))).id, BASE.id);
  assert.equal((await pickDesktopModel(store([TINY.id]))).id, TINY.id);
  assert.equal((await pickDesktopModel(store([]))).id, BASE.id);
  const broken: ModelStore = { status: async () => { throw new Error("io"); }, files: async () => new Map() };
  assert.equal((await pickDesktopModel(broken)).id, BASE.id);
});
