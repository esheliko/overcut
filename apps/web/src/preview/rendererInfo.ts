/** M5A-27: which graphics path the preview really runs on ("webgpu" or "webgl2"), recorded when the preview Worker reports ready and shown in Diagnostics.
 *  Kept in sessionStorage (this device, this tab only; nothing leaves it) so the Diagnostics page can read it whichever page opened it. */
const KEY = "overcut.renderer";
export type ActiveRenderer = { backend: string; adapter: string };

export function recordRenderer(info: { backend: string; adapter?: string }): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ backend: info.backend, adapter: info.adapter ?? "" })); } catch { /* storage refused: the row just says "not started" */ }
}

export function activeRenderer(): ActiveRenderer | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as ActiveRenderer | null;
    return v && typeof v.backend === "string" ? v : null;
  } catch { return null; }
}
