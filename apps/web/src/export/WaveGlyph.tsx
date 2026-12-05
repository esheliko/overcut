/** The "picture" of a sound file (T2-07): the export dialog's hero for sound-only exports and the sound-only preview. Decorative. */
import { useMemo } from "react";

/** A small static waveform: the "picture" of a sound file (the dialog's hero and the sound-only preview). */
export function WaveGlyph({ bars = 24, className }: { bars?: number; className?: string }) {
  const heights = useMemo(() => Array.from({ length: bars }, (_, i) => 0.25 + 0.75 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45))), [bars]);
  return (
    <svg className={className ?? "ex-wave"} viewBox={`0 0 ${bars * 4} 40`} preserveAspectRatio="none" aria-hidden="true">
      {heights.map((h, i) => <rect key={i} x={i * 4 + 0.75} y={20 - h * 18} width={2.5} height={h * 36} rx={1.25} />)}
    </svg>
  );
}
