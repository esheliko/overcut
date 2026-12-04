#!/usr/bin/env node
// Spike S6 (M3 T1-01): on-device speech to text bench. Not wired into CI. Method and numbers: docs/m3/s6-stt.md.
//
//   node tests/perf/s6-stt.mjs prepare <LibriSpeech/test-clean dir>   fixed ~10 min clip + reference text
//   node tests/perf/s6-stt.mjs candle <tiny|base|small> [--wasm]      candle (tests/perf/s6-candle), native or wasm32-wasip1 under Node WASI
//   node tests/perf/s6-stt.mjs ort <tiny|base|small> <dtype>          transformers.js + onnxruntime-node (native CPU, the desktop ONNX path)
//   node tests/perf/s6-stt.mjs web <tiny|base|small> <dtype> [--word] transformers.js + onnxruntime-web WASM in headless Chromium
//   node tests/perf/s6-stt.mjs report                                 markdown table of every result
//
// S6_DIR holds data/, models/, results/ (several GB: point it outside the repo; default ./.s6).
// S6_DEPS is a folder with node_modules holding @huggingface/transformers@3.8.1 (install it with
// `npm i --prefix $S6_DEPS --ignore-scripts @huggingface/transformers@3.8.1`); the repo does not depend on it.
// Models come from huggingface.co here; in the product they would come from this repo's release assets (ADR 0008).
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(process.env.S6_DIR ?? ".s6");
const DEPS = path.resolve(process.env.S6_DEPS ?? path.join(DIR, "deps"));
const CLIP_SECONDS = 600;
const GAP_SECONDS = 0.5;
const [cmd, ...args] = process.argv.slice(2);
const flag = (f) => args.includes(f);
const pos = args.filter((a) => !a.startsWith("--"));
const res = (...p) => path.join(DIR, ...p);
fs.mkdirSync(res("results"), { recursive: true });

// ---------- data ----------
function prepare(root) {
  // Round-robin over speakers (sorted), each speaker's utterances in sorted order, until the clip reaches 600 s.
  const speakers = fs.readdirSync(root).filter((s) => /^\d+$/.test(s)).sort();
  const queues = speakers.map((spk) => {
    const out = [];
    for (const ch of fs.readdirSync(path.join(root, spk)).sort()) {
      const d = path.join(root, spk, ch);
      for (const line of fs.readFileSync(path.join(d, `${spk}-${ch}.trans.txt`), "utf8").trim().split("\n")) {
        const [id, ...words] = line.split(" ");
        out.push({ id, text: words.join(" "), flac: path.join(d, `${id}.flac`) });
      }
    }
    return out;
  });
  const chosen = [];
  let total = 0;
  for (let round = 0; total < CLIP_SECONDS; round++) {
    for (const q of queues) {
      if (total >= CLIP_SECONDS || !q[round]) continue;
      const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", q[round].flac, "-ar", "16000", "-ac", "1", "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
      const seconds = pcm.length / 4 / 16000;
      if (total + seconds > CLIP_SECONDS + 1) continue;
      chosen.push({ ...q[round], seconds, pcm });
      total += seconds + GAP_SECONDS;
    }
  }
  const gap = Buffer.alloc(Math.round(GAP_SECONDS * 16000) * 4);
  const pcm = Buffer.concat(chosen.flatMap((c) => [c.pcm, gap]));
  fs.mkdirSync(res("data"), { recursive: true });
  fs.writeFileSync(res("data", "clip.f32"), pcm);
  fs.writeFileSync(res("data", "ref.txt"), chosen.map((c) => c.text).join(" ") + "\n");
  fs.writeFileSync(res("data", "manifest.json"), JSON.stringify({ seconds: pcm.length / 4 / 16000, utterances: chosen.map(({ id, seconds }) => ({ id, seconds })) }, null, 1));
  console.log(`clip: ${chosen.length} utterances from ${new Set(chosen.map((c) => c.id.split("-")[0])).size} speakers, ${(pcm.length / 4 / 16000).toFixed(1)} s`);
}

// ---------- WER ----------
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function numWords(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + numWords(n % 100) : "");
  if (n >= 1100 && n < 2000 && n % 100 !== 0) return numWords(Math.floor(n / 100)) + " " + numWords(n % 100); // years: 1850 -> eighteen fifty
  if (n < 1e6) return numWords(Math.floor(n / 1000)) + " thousand" + (n % 1000 ? " " + numWords(n % 1000) : "");
  return String(n);
}
export function normalize(s) {
  return s
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/\d+/g, (d) => " " + numWords(Number(d)) + " ")
    .replace(/[-‐–—]/g, " ")
    .replace(/[^a-z' ]/g, " ")
    .replace(/\b(mr|mrs|dr|st)\b/g, (m) => ({ mr: "mister", mrs: "missus", dr: "doctor", st: "saint" })[m])
    .replace(/'(?!s\b|t\b|d\b|ll\b|re\b|ve\b|m\b)/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}
export function wer(ref, hyp) {
  const r = normalize(ref);
  const h = normalize(hyp);
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = cur;
  }
  return { wer: prev[h.length] / r.length, refWords: r.length };
}

// ---------- process helpers ----------
// Peak resident memory of a process tree: VmHWM of every live descendant, sampled every 100 ms (Linux only).
function treePeakSampler(rootPid) {
  const peaks = new Map();
  const kids = (pid) => {
    try {
      return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number);
    } catch {
      return [];
    }
  };
  const sample = () => {
    const stack = [rootPid];
    while (stack.length) {
      const pid = stack.pop();
      try {
        const m = /VmHWM:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"));
        if (m) peaks.set(pid, Math.max(peaks.get(pid) ?? 0, Number(m[1])));
      } catch {
        /* exited */
      }
      stack.push(...kids(pid));
    }
  };
  const timer = setInterval(sample, 100);
  return {
    sample,
    stop() {
      clearInterval(timer);
      return { maxProcMB: Math.max(0, ...peaks.values()) / 1024, sumMB: [...peaks.values()].reduce((a, b) => a + b, 0) / 1024 };
    },
  };
}
function run(bin, argv, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, argv, { stdio: ["ignore", "inherit", "inherit"], ...opts });
    const s = treePeakSampler(p.pid);
    p.on("exit", (code, signal) => {
      const mem = s.stop();
      if (code === 0) resolve(mem);
      else reject(new Error(`${bin} exited ${code ?? signal}`));
    });
  });
}
const dirSizeMB = (files) => files.reduce((a, f) => a + fs.statSync(f).size, 0) / 1e6;
function save(name, out) {
  const ref = fs.readFileSync(res("data", "ref.txt"), "utf8");
  Object.assign(out, wer(ref, out.text));
  fs.writeFileSync(res("results", `${name}.json`), JSON.stringify(out, null, 1));
  console.log(name, JSON.stringify({ rtf: out.rtf?.toFixed(3), total_s: out.total_s?.toFixed(1), wer: (out.wer * 100).toFixed(2) + "%", peakMB: out.peakMB?.toFixed(0), downloadMB: out.downloadMB?.toFixed(1) }));
}

// Cut clip.f32 at the silent gaps between utterances into parts of about `seconds` each; returns the part files.
function splitClip(seconds) {
  const { utterances } = JSON.parse(fs.readFileSync(res("data", "manifest.json"), "utf8"));
  const pcm = fs.readFileSync(res("data", "clip.f32"));
  const files = [];
  let start = 0;
  let t = 0;
  utterances.forEach((u, i) => {
    t += u.seconds + GAP_SECONDS;
    const end = Math.round(t * 16000) * 4;
    if (t - start / 4 / 16000 >= seconds || i === utterances.length - 1) {
      const f = res("data", `clip.part${files.length}.f32`);
      fs.writeFileSync(f, pcm.subarray(start, Math.min(end, pcm.length)));
      files.push(f);
      start = end;
    }
  });
  return files;
}

// ---------- candle ----------
async function candle(tier, wasm) {
  const model = res("models", `openai-${tier}`);
  const out = res("results", `candle-${wasm ? "wasm" : "native"}-${tier}.raw.json`);
  const target = res("target");
  const env = { ...process.env, CARGO_TARGET_DIR: target };
  const manifest = path.join(HERE, "s6-candle", "Cargo.toml");
  let mem;
  let runtimeMB;
  if (wasm) {
    // SIMD128 is in every current browser; candle has wasm SIMD kernels behind it. WASI preview 1 has no threads, so this is single-threaded.
    const wenv = { ...env, CARGO_TARGET_DIR: res("target-simd"), RUSTFLAGS: "-C target-feature=+simd128" };
    execFileSync("cargo", ["build", "--release", "--target", "wasm32-wasip1", "--manifest-path", manifest], { env: wenv, stdio: "inherit" });
    const wasmFile = path.join(res("target-simd"), "wasm32-wasip1", "release", "s6-candle.wasm");
    const runner = res("wasi-run.mjs");
    fs.writeFileSync(
      runner,
      `import { WASI } from "node:wasi"; import fs from "node:fs";
const [wasmFile, ...a] = process.argv.slice(2);
const wasi = new WASI({ version: "preview1", args: ["s6-candle", ...a], preopens: { "/": "/" } });
const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasmFile), wasi.getImportObject());
wasi.start(instance);`,
    );
    // In this container a single Node process running the WASI build for ~6.5 min is killed by a signal (cause unknown, a
    // 10 s clip runs fine), so the clip is cut at utterance gaps into ~2 min parts, each its own process; times are summed.
    const parts = splitClip(120);
    const raws = [];
    mem = { maxProcMB: 0 };
    for (const [i, part] of parts.entries()) {
      const partOut = `${out}.${i}`;
      const m = await run(process.execPath, ["--no-warnings", runner, wasmFile, model, part, partOut]);
      mem.maxProcMB = Math.max(mem.maxProcMB, m.maxProcMB);
      raws.push(JSON.parse(fs.readFileSync(partOut, "utf8")));
    }
    const sum = (k) => raws.reduce((a, r) => a + r[k], 0);
    const load = raws[0].load_s;
    const merged = { runtime: raws[0].runtime, audio_s: sum("audio_s"), load_s: load, encode_s: sum("encode_s"), decode_s: sum("decode_s"), total_s: load + sum("total_s") - sum("load_s"), text: raws.map((r) => r.text).join(" "), segments: raws.flatMap((r) => r.segments), parts: parts.length };
    merged.rtf = (merged.total_s - load) / merged.audio_s;
    fs.writeFileSync(out, JSON.stringify(merged));
    runtimeMB = fs.statSync(wasmFile).size / 1e6;
  } else {
    execFileSync("cargo", ["build", "--release", "--manifest-path", manifest], { env, stdio: "inherit" });
    mem = await run(path.join(target, "release", "s6-candle"), [model, res("data", "clip.f32"), out]);
  }
  const r = JSON.parse(fs.readFileSync(out, "utf8"));
  save(`candle-${wasm ? "wasm" : "native"}-${tier}-fp32`, {
    runtime: r.runtime, tier, dtype: "fp32", audio_s: r.audio_s, load_s: r.load_s, total_s: r.total_s, rtf: r.rtf,
    encode_s: r.encode_s, decode_s: r.decode_s, peakMB: mem.maxProcMB, runtimeMB,
    downloadMB: dirSizeMB(["model.safetensors", "tokenizer.json", "config.json"].map((f) => path.join(model, f))),
    text: r.text, segments: r.segments.length,
  });
}

// ---------- transformers.js ----------
const tjsDtype = (dtype) => (dtype.includes("/") ? { encoder_model: dtype.split("/")[0], decoder_model_merged: dtype.split("/")[1] } : dtype);
function tjsFiles(repo, dtype) {
  const suffix = { fp32: "", fp16: "_fp16", q8: "_quantized", int8: "_int8", uint8: "_uint8", q4: "_q4", q4f16: "_q4f16", bnb4: "_bnb4" };
  const d = tjsDtype(dtype);
  const enc = typeof d === "string" ? d : d.encoder_model;
  const dec = typeof d === "string" ? d : d.decoder_model_merged;
  const base = res("models", "hf", repo);
  return [`onnx/encoder_model${suffix[enc]}.onnx`, `onnx/decoder_model_merged${suffix[dec]}.onnx`, "tokenizer.json", "config.json", "generation_config.json", "preprocessor_config.json"]
    .map((f) => path.join(base, f))
    .filter((f) => fs.existsSync(f));
}
const tjs = () => createRequire(path.join(DEPS, "x.js"))("@huggingface/transformers");
const repoOf = (tier, word) => `onnx-community/whisper-${tier}${word ? "_timestamped" : ""}`;

async function ortChild(tier, dtype) {
  // Runs in a child process so maxRSS is this run's alone.
  const { pipeline, env } = tjs();
  env.cacheDir = res("models", "hf");
  const t0 = performance.now();
  const asr = await pipeline("automatic-speech-recognition", repoOf(tier), { dtype: tjsDtype(dtype), device: "cpu" });
  const load_s = (performance.now() - t0) / 1000;
  const audio = new Float32Array(fs.readFileSync(res("data", "clip.f32")).buffer.slice(0));
  const t1 = performance.now();
  const r = await asr(audio, { chunk_length_s: 30, stride_length_s: 5, language: "english", task: "transcribe", return_timestamps: true });
  const run_s = (performance.now() - t1) / 1000;
  const audio_s = audio.length / 16000;
  fs.writeFileSync(res("results", `ort-${tier}-${dtype.replace("/", "+")}.raw.json`), JSON.stringify({ load_s, run_s, audio_s, text: r.text, chunks: r.chunks?.length, maxRSSMB: process.resourceUsage().maxRSS / 1024 }));
}
async function ort(tier, dtype) {
  await run(process.execPath, [fileURLToPath(import.meta.url), "_ort-child", tier, dtype], { env: process.env });
  const r = JSON.parse(fs.readFileSync(res("results", `ort-${tier}-${dtype.replace("/", "+")}.raw.json`), "utf8"));
  save(`ort-native-${tier}-${dtype.replace("/", "+")}`, {
    runtime: "onnxruntime-node (transformers.js 3.8.1)", tier, dtype, audio_s: r.audio_s, load_s: r.load_s, total_s: r.load_s + r.run_s, rtf: r.run_s / r.audio_s,
    peakMB: r.maxRSSMB, downloadMB: dirSizeMB(tjsFiles(repoOf(tier), dtype)), text: r.text, segments: r.chunks,
  });
}

async function web(tier, dtype, word) {
  const repo = repoOf(tier, word);
  if (!fs.existsSync(path.join(res("models", "hf", repo), "config.json"))) {
    // Fetch the files once through Node so the browser can load them from the local server only.
    const { AutoProcessor, AutoTokenizer, WhisperForConditionalGeneration, env } = tjs();
    env.cacheDir = res("models", "hf");
    await AutoProcessor.from_pretrained(repo);
    await AutoTokenizer.from_pretrained(repo);
    await WhisperForConditionalGeneration.from_pretrained(repo, { dtype: tjsDtype(dtype), device: "cpu" });
  }
  const dist = path.join(DEPS, "node_modules", "@huggingface", "transformers", "dist");
  const page = `<!doctype html><meta charset=utf-8><script type=module>
import { pipeline, env } from "/tjs/transformers.js";
env.allowLocalModels = true; env.allowRemoteModels = false; env.localModelPath = "/models/"; env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = "/tjs/"; env.backends.onnx.wasm.numThreads = navigator.hardwareConcurrency;
try {
  const t0 = performance.now();
  const asr = await pipeline("automatic-speech-recognition", ${JSON.stringify(repo)}, { dtype: ${JSON.stringify(tjsDtype(dtype))}, device: "wasm" });
  const load_s = (performance.now() - t0) / 1000;
  const audio = new Float32Array(await (await fetch("/clip.f32")).arrayBuffer());
  const t1 = performance.now();
  const r = await asr(audio, { chunk_length_s: 30, stride_length_s: 5, language: "english", task: "transcribe", return_timestamps: ${word ? '"word"' : "true"} });
  window.__result = { load_s, run_s: (performance.now() - t1) / 1000, audio_s: audio.length / 16000, text: r.text, chunks: r.chunks?.length, firstWords: r.chunks?.slice(0, 8), threads: env.backends.onnx.wasm.numThreads, coi: crossOriginIsolated };
} catch (e) { window.__result = { error: String(e && e.stack || e) }; }
</script>`;
  const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" };
  const server = createServer((rq, rs) => {
    const u = decodeURIComponent(new URL(rq.url, "http://x").pathname);
    const file = u === "/" ? null : u === "/clip.f32" ? res("data", "clip.f32") : u.startsWith("/tjs/") ? path.join(dist, u.slice(5)) : u.startsWith("/models/") ? res("models", "hf", u.slice(8)) : "";
    rs.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    rs.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    if (file === null) return rs.end(page);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return rs.writeHead(404).end();
    rs.setHeader("Content-Type", types[path.extname(file)] ?? "application/octet-stream");
    fs.createReadStream(file).pipe(rs);
  }).listen(0);
  const port = server.address().port;
  const { chromium } = createRequire(import.meta.url)("playwright"); // preinstalled globally (NODE_PATH)
  const browser = await chromium.launch();
  const sampler = treePeakSampler(process.pid); // Chromium is our child; the WASM heap lives in its renderer, the largest process
  const pg = await browser.newPage();
  await pg.goto(`http://127.0.0.1:${port}/`);
  await pg.waitForFunction(() => globalThis.__result, null, { timeout: 0, polling: 1000 });
  const r = await pg.evaluate(() => globalThis.__result);
  const mem = sampler.stop();
  await browser.close();
  server.close();
  if (r.error) throw new Error(r.error);
  save(`web-wasm-${tier}${word ? "-word" : ""}-${dtype.replace("/", "+")}`, {
    runtime: `onnxruntime-web WASM in Chromium (${r.threads} threads, crossOriginIsolated=${r.coi})`, tier, dtype, word: !!word,
    audio_s: r.audio_s, load_s: r.load_s, total_s: r.load_s + r.run_s, rtf: r.run_s / r.audio_s,
    peakMB: mem.maxProcMB, runtimeMB: fs.statSync(path.join(dist, "ort-wasm-simd-threaded.jsep.wasm")).size / 1e6,
    downloadMB: dirSizeMB(tjsFiles(repo, dtype)), text: r.text, segments: r.chunks, firstWords: r.firstWords,
  });
}

function report() {
  const rows = fs.readdirSync(res("results")).filter((f) => f.endsWith(".json") && !f.endsWith(".raw.json")).map((f) => JSON.parse(fs.readFileSync(res("results", f), "utf8")));
  rows.sort((a, b) => a.runtime.localeCompare(b.runtime) || ["tiny", "base", "small"].indexOf(a.tier) - ["tiny", "base", "small"].indexOf(b.tier));
  console.log("| runtime | tier | weights | download MB | peak RSS MB | load s | 10 min clip s | RTF | WER % |\n|---|---|---|---|---|---|---|---|---|");
  for (const r of rows)
    console.log(`| ${r.runtime} | ${r.tier}${r.word ? " (word ts)" : ""} | ${r.dtype} | ${r.downloadMB.toFixed(0)} | ${r.peakMB?.toFixed(0) ?? "?"} | ${r.load_s.toFixed(1)} | ${(r.total_s - r.load_s).toFixed(0)} | ${r.rtf.toFixed(3)} | ${(r.wer * 100).toFixed(2)} |`);
}

const cmds = {
  prepare: () => prepare(pos[0]),
  candle: () => candle(pos[0], flag("--wasm")),
  ort: () => ort(pos[0], pos[1] ?? "fp32"),
  "_ort-child": () => ortChild(pos[0], pos[1]),
  web: () => web(pos[0], pos[1] ?? "fp32", flag("--word")),
  report,
};
if (cmds[cmd]) await cmds[cmd]();
else if (cmd) {
  console.error(`unknown command ${cmd}`);
  process.exit(2);
}
