/**
 * Which GPU backend the preview asks for. `auto` tries WebGPU first. Once WebGPU failed mid-session on this device (a wgpu panic, a GPU error that
 * left the engine trapping), the preview restarts on WebGL2 and stays there: for this page, and on later loads (localStorage), so a device whose
 * WebGPU breaks after the self-test does not break again on every start. The diagnostics page can still ask for WebGPU explicitly.
 */
export const WEBGPU_FAILED_KEY = "overcut.webgpuFailed";

let failedThisSession = false;

export function previewBackend(): "auto" | "webgl2" {
  if (failedThisSession) return "webgl2";
  try { if (localStorage.getItem(WEBGPU_FAILED_KEY)) return "webgl2"; } catch { /* storage blocked: decide per session */ }
  return "auto";
}

/** WebGPU (or the backend in use) failed mid-session: the next preview starts on WebGL2. `reason` is kept for the device report. */
export function markWebgpuFailed(reason: string): void {
  failedThisSession = true;
  try { localStorage.setItem(WEBGPU_FAILED_KEY, JSON.stringify({ at: new Date().toISOString(), reason: reason.slice(0, 200) })); } catch { /* storage blocked or full */ }
}

/** An error that means the engine's WebAssembly instance (or its GPU device) is gone: every later call would fail too. */
export function isFatalGpuError(e: unknown): boolean {
  if (typeof WebAssembly !== "undefined" && e instanceof WebAssembly.RuntimeError) return true;
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return /RuntimeError|unreachable|device (was |is )?lost/i.test(msg);
}
