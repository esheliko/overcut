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

/** Room the hint takes at the canvas's foot when it sits in the touch notice row (css px from the canvas bottom, 0 otherwise): the drop zone ends above it
 *  (full UX pass: the one-row player gave a 360x640 phone the room for the row, and the zone ran under the hint). */
let foot = 0;
export const hintFoot = (): number => foot;
export function setHintFoot(px: number): void {
  if (px === foot) return;
  foot = px;
  for (const l of listeners) l();
}
