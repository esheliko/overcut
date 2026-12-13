/** The probed picture size of each media item (width x height), for UI that places a picture exactly (the corner buttons, audit 3 G1).
 *  The media bin knows it; App writes it here; readers fall back to the canvas's shape when a size is not known yet. */
const sizes = new Map<string, { width: number; height: number }>();
export function setPictureSizes(items: readonly { id: string; width?: number | null; height?: number | null }[]): void {
  sizes.clear();
  for (const m of items) if (m.width && m.height) sizes.set(m.id, { width: m.width, height: m.height });
}
export const pictureSize = (id: string): { width: number; height: number } | undefined => sizes.get(id);
