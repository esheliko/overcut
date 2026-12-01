/** What the media bin knows that the project does not (T2-03): whether a video has sound, and which card is picked. The bin writes it, the
 *  timeline's Insert / Overwrite / Replace commands read it when no media id comes with the command (the palette, the keys). */
export interface BinEntry { id: string; ready: boolean; hasAudio: boolean }

let entries: readonly BinEntry[] = [];
let picked: string | null = null;

export function setBinState(list: readonly BinEntry[], pick: string | null): void { entries = list; picked = pick; }
/** Whether the bin says this video has sound; undefined when the bin does not know it. */
export const binHasAudio = (id: string): boolean | undefined => entries.find((e) => e.id === id)?.hasAudio;
/** The media a command without a media id uses: the picked bin card, else the newest ready card (the bin's display order, newest first). */
export function binChoice(): string | null {
  const ready = entries.filter((e) => e.ready);
  return ready.find((e) => e.id === picked)?.id ?? ready[0]?.id ?? null;
}
