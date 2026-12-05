/// <reference lib="webworker" />
// Voice-over recording (M3 T2-05): the Worker that collects the microphone's samples from the AudioWorklet (over a MessagePort, so they never pass
// through the UI thread) and writes the WAV file when the take ends.
import { encodeWav } from "./wav";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (e: MessageEvent<{ port: MessagePort; sampleRate: number }>) => {
  const { port, sampleRate } = e.data;
  let chunks: Float32Array[] = [];
  port.onmessage = (m: MessageEvent<Float32Array | { end: true; frames: number }>) => {
    const d = m.data;
    if (d instanceof Float32Array) { chunks.push(d); return; }
    if (d && "end" in d) {
      const wav = encodeWav(chunks, sampleRate);
      chunks = [];
      self.postMessage({ wav, frames: d.frames }, [wav]);
    }
  };
};
