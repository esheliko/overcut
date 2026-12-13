/** Preview of a transparent export (M4 T2-06): while the Export sheet's "Transparent background" is on, the preview shows a checkerboard where the layers leave the canvas uncovered. A page-level switch (the sheet sets it, the preview host forwards it to its Worker). */
export const TRANSPARENT_PREVIEW_EVENT = "overcut:transparent-preview";

let on = false;

export function transparentPreviewOn(): boolean {
  return on;
}

export function setTransparentPreview(next: boolean): void {
  if (next === on) return;
  on = next;
  try { window.dispatchEvent(new Event(TRANSPARENT_PREVIEW_EVENT)); } catch { /* no window */ }
}
