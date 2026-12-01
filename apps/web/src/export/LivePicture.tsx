/** The picture while exporting (T2-06): the frame the running export is on, about once a second, drawn into a small canvas. Fails soft: no
 *  picture (a backend without one, or before the first arrives) shows nothing and the caller's fallback stays. */
import { useEffect, useRef, useSyncExternalStore } from "react";

let current: ImageBitmap | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

/** The running job's latest picture: replaces (and frees) the one before; `null` clears it when the job ends. */
export function setLivePicture(b: ImageBitmap | null): void {
  if (current === b) return;
  current?.close();
  current = b;
  emit();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
export const useLivePicture = (): ImageBitmap | null => useSyncExternalStore(subscribe, () => current, () => null);

export function LivePicture({ className, testid = "export-live" }: { className?: string; testid?: string }) {
  const bitmap = useLivePicture();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !bitmap) return;
    try {
      if (c.width !== bitmap.width || c.height !== bitmap.height) { c.width = bitmap.width; c.height = bitmap.height; }
      c.getContext("2d")?.drawImage(bitmap, 0, 0);
    } catch { /* closed meanwhile: the next one comes in a second */ }
  }, [bitmap]);
  if (!bitmap) return null;
  return <canvas ref={canvas} className={className} data-testid={testid} aria-hidden="true" />;
}
