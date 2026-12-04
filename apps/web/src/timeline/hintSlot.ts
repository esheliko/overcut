/** Room the first-run trim hint takes under the last lane (css px, 0 when it is not there): the "Drop media here" zone is drawn below it, never under it (M2.1-UX-34 b). */
let below = 0;
const listeners = new Set<() => void>();
export const hintBelow = (): number => below;
export function setHintBelow(px: number): void {
  if (px === below) return;
  below = px;
  for (const l of listeners) l();
}
export function onHintBelow(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l); }; }
