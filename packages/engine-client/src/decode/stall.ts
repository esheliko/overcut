import { codecName, MediaDecodeError } from "./errors";

/**
 * A decoder that makes no progress for this long is stalled. On Android a hardware decoder stops producing frames once every surface of its small
 * pool is held open, and a wait on it (`flush`, `dequeue`, the next frame) would then never end: scrub and play froze until the project was reopened
 * (Galaxy S24, device run 1). Long enough for any real decode step (one frame of 4K long-GOP software decode is far under a second).
 */
export const STALL_MS = 3000;

/** A decoder made no progress for `STALL_MS` (kind `io`, so every caller that copes with a failed decode copes with this). */
export class DecoderStallError extends MediaDecodeError {
  constructor(codec: string) {
    super("io", `${codecName(codec)} decoder stalled (no frame for ${STALL_MS / 1000} s)`);
  }
}

type StallHandler = (codec: string) => void;
let handler: StallHandler | undefined;

/** Who lets go of held frames when a decoder stalls (the preview Worker sheds its frame caches). One handler; `undefined` removes it. */
export function onDecoderStall(fn: StallHandler | undefined): void { handler = fn; }

/** The error a stalled wait rejects with, after telling the handler (so held frames are let go before the next try). */
export function decoderStalled(codec: string): DecoderStallError {
  try { handler?.(codec); } catch { /* the handler is an aid; the error still goes up */ }
  return new DecoderStallError(codec);
}

/**
 * Wait for `p`, but reject with `decoderStalled` when `progress()` (frames out, packets taken) has not changed for `STALL_MS`. `p` keeps running;
 * the caller resets or closes the decoder.
 */
export function guardStall<T>(p: Promise<T>, progress: () => number, codec: string, ms = STALL_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let last = progress();
    let since = Date.now();
    const tick = Math.max(50, Math.min(500, Math.floor(ms / 6)));
    const t = setInterval(() => {
      const now = progress();
      if (now !== last) { last = now; since = Date.now(); return; }
      if (Date.now() - since >= ms) { clearInterval(t); reject(decoderStalled(codec)); }
    }, tick);
    p.then((v) => { clearInterval(t); resolve(v); }, (e: unknown) => { clearInterval(t); reject(e); });
  });
}
