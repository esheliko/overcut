// Builds the CAP check clips (docs/features/captions.md "CAP and FTU checks") from LibriSpeech test-clean (CC BY 4.0, openslr.org/12) with the
// S6 method (docs/m3/s6-stt.md): speakers in sorted order, round-robin, each speaker's utterances in sorted order, until the length is reached;
// utterances joined with 0.5 s of silence. Needs ffmpeg.
//
//   curl -L https://www.openslr.org/resources/12/test-clean.tar.gz | tar xz -C /somewhere
//   node tests/fixtures/speech/make-librispeech.mjs /somewhere/LibriSpeech/test-clean
//
// Writes librispeech-60s.wav (CI: 16 kHz mono s16) and librispeech-10min.m4a (the in-app check: AAC 48 kbit/s, 16 kHz mono), and prints the
// entries for apps/web/src/diagnostics/cap-clips.json (reference text, seconds, bytes, SHA-256).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAP = 0.5;
const root = process.argv[2];
if (!root) throw new Error("usage: make-librispeech.mjs <LibriSpeech/test-clean>");

function pick(seconds) {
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
  for (let round = 0; total < seconds && queues.some((q) => q[round]); round++) {
    for (const q of queues) {
      if (total >= seconds || !q[round]) continue;
      const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", q[round].flac, "-ar", "16000", "-ac", "1", "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
      const s = pcm.length / 2 / 16000;
      if (total + s > seconds + 1) continue;
      chosen.push({ ...q[round], seconds: s, pcm });
      total += s + GAP;
    }
  }
  const gap = Buffer.alloc(Math.round(GAP * 16000) * 2);
  return { chosen, pcm: Buffer.concat(chosen.flatMap((c) => [c.pcm, gap])) };
}

function write(name, seconds, args) {
  const { chosen, pcm } = pick(seconds);
  const out = path.join(HERE, name);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-bitexact", "-f", "s16le", "-ar", "16000", "-ac", "1", "-i", "-", ...args, out], { input: pcm });
  const bytes = fs.readFileSync(out);
  return {
    file: name,
    seconds: Math.round((pcm.length / 2 / 16000) * 10) / 10,
    utterances: chosen.length,
    speakers: new Set(chosen.map((c) => c.id.split("-")[0])).size,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    text: chosen.map((c) => c.text).join(" "),
  };
}

const clips = {
  ci: write("librispeech-60s.wav", 60, ["-c:a", "pcm_s16le"]),
  // AAC in MP4, not Opus in WebM: auto captions misread WebM/Opus sound today (proposed ledger row in the CAP PR).
  full: write("librispeech-10min.m4a", 600, ["-c:a", "aac", "-b:a", "48k", "-movflags", "+faststart", "-fflags", "+bitexact", "-flags:a", "+bitexact"]),
};
console.log(JSON.stringify(clips, null, 1));
