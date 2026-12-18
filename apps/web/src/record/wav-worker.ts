/// <reference lib="webworker" />
// Voice-over recording (M3 T2-05): the Worker that collects the microphone's samples from the AudioWorklet (over a MessagePort, so they never pass
// through the UI thread) and writes the WAV file when the take ends. M5 lane AM: it also appends every block to `voiceover-pending/<id>.pcm` on the
// device as it arrives (`pending.ts`), so a take cut short by a crash or a killed tab can be landed on the next open.
import { PENDING_DIR } from "./pending";
import { encodeWav } from "./wav";

declare const self: DedicatedWorkerGlobalScope;

/** The open `.pcm` file, or null (no OPFS, or it could not be opened: the take is only in memory, as before). */
interface Sink { write(chunk: Float32Array): void; close(): void }
type SyncHandle = { write(b: Uint8Array, o: { at: number }): number; flush(): void; close(): void };

async function openSink(id: string, sampleRate: number): Promise<Sink | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(PENDING_DIR, { create: true });
    const file = await dir.getFileHandle(`${id}.pcm`, { create: true });
    const h = await (file as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle();
    let at = 0;
    let unflushed = 0;
    const second = sampleRate * 2; // flush every half second of sound: a crash loses at most that
    return {
      write(chunk) {
        try {
          at += h.write(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), { at });
          unflushed += chunk.byteLength;
          if (unflushed >= second) { h.flush(); unflushed = 0; }
        } catch { /* disk full: the take is still kept in memory */ }
      },
      close() { try { h.flush(); h.close(); } catch { /* gone */ } },
    };
  } catch { return null; }
}

self.onmessage = (e: MessageEvent<{ port: MessagePort; sampleRate: number; pending?: string }>) => {
  const { port, sampleRate, pending } = e.data;
  let chunks: Float32Array[] = [];
  let sink: Sink | null = null;
  // Blocks that arrive before the file is open are written as soon as it is.
  const opening = pending ? openSink(pending, sampleRate).then((s) => { sink = s; for (const c of chunks) s?.write(c); return s; }) : Promise.resolve(null);
  port.onmessage = (m: MessageEvent<Float32Array | { end: true; frames: number }>) => {
    const d = m.data;
    if (d instanceof Float32Array) { chunks.push(d); sink?.write(d); return; }
    if (d && "end" in d) {
      void opening.then(() => {
        sink?.close();
        sink = null;
        const wav = encodeWav(chunks, sampleRate);
        chunks = [];
        self.postMessage({ wav, frames: d.frames }, [wav]);
      });
    }
  };
};
