/**
 * Choosing a CapCut project to import (ADR 0024, `docs/features/capcut-import.md`): its folder (desktop browsers) or one file (a .zip of the
 * folder, or the draft_content.json / draft_info.json inside it). Only the folder's small JSON files are read, never its media or caches. The
 * engine (`Engine.importCapcut`) does the rest. A plain `<input type=file>` everywhere, the desktop app's webview included.
 */

/** The files of a project folder the engine reads (lower case). The same list as `WANTED` in `crates/interchange/src/capcut/source.rs`. */
export const CAPCUT_FILES = ["draft_content.json", "draft_info.json", "template-2.tmp", "draft_meta_info.json", "project.json"];
/** Largest file read from a folder (the engine refuses more anyway). */
const MAX_FILE = 64 << 20;

/** A file with the path the folder picker gave it (`webkitRelativePath`, e.g. `My trip/Timelines/project.json`). */
export type FolderFile = { path: string; size: number; text(): Promise<string> };

/** The bundle the engine reads for a picked folder: `{"capcut_files": {path: text}}` with only the wanted files. Pure (tests). */
export async function bundleFolder(files: readonly FolderFile[]): Promise<Uint8Array> {
  const out: Record<string, string> = {};
  for (const f of files) {
    const base = f.path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
    if (!CAPCUT_FILES.includes(base) || f.size > MAX_FILE) continue;
    out[f.path] = await f.text();
  }
  return new TextEncoder().encode(JSON.stringify({ capcut_files: out }));
}

/** Whether this browser can pick a whole folder (Chromium, Firefox and Safari on computers; not phones). */
export function canPickFolder(): boolean {
  if (typeof document === "undefined") return false;
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches && !matchMedia("(pointer: fine)").matches;
  return !coarse && "webkitdirectory" in document.createElement("input");
}

function pickInput(folder: boolean): Promise<FileList | null> {
  return new Promise((ok) => {
    const input = document.createElement("input");
    input.type = "file";
    if (folder) input.webkitdirectory = true;
    else input.accept = ".zip,.json,.tmp,application/zip,application/json";
    input.setAttribute("data-testid", folder ? "capcut-folder-input" : "capcut-file-input");
    input.style.display = "none";
    document.body.append(input);
    const done = (v: FileList | null) => { input.remove(); ok(v); };
    input.onchange = () => done(input.files && input.files.length > 0 ? input.files : null);
    input.oncancel = () => done(null);
    input.click();
  });
}

/** The bytes for `Engine.importCapcut`, or `null` when the person cancelled. */
export async function pickCapcut(folder: boolean): Promise<{ name: string; bytes: Uint8Array } | null> {
  const files = await pickInput(folder);
  if (!files) return null;
  if (folder) {
    const list = Array.from(files, (f) => ({ path: f.webkitRelativePath || f.name, size: f.size, text: () => f.text() }));
    const name = list[0]?.path.split(/[\\/]/)[0] ?? "";
    return { name, bytes: await bundleFolder(list) };
  }
  const f = files[0]!;
  return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
}
