/**
 * "Split into scenes" / "Remove silent parts" (`docs/features/scenes-silence.md`): what the sheet found, shown as light marks on the clip in the
 * timeline before anything is applied (scene changes as thin lines, quiet parts as a hatched wash). Set by `SmartCutDialog` while it shows a
 * result, cleared when the sheet closes (Apply, Cancel, Esc). Seconds on the sequence's time line. Drawn by `draw.ts` (`Overlay.smart`).
 */
export interface SmartMarks {
  /** The analysed clip and its linked partners (picture and sound of one import): the rows that carry the marks. */
  clips: string[];
  /** Scene changes (seconds). */
  cuts: number[];
  /** Quiet parts (seconds). */
  quiet: { start: number; end: number }[];
}

let marks: SmartMarks | null = null;
const subs = new Set<() => void>();

export const smartMarksStore = {
  get: (): SmartMarks | null => marks,
  subscribe: (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
  set(next: SmartMarks | null): void {
    if (next === marks) return;
    marks = next;
    subs.forEach((f) => f());
  },
};
