/** Import of `.srt` / `.vtt` files (M3 T1-05, `docs/features/subtitles.md`): read, parse in the engine, add one subtitle track per file (one undo step). */
import { newId, SubtitleError, type Engine } from "@app/engine-client";
import type { ProjectStore } from "../store/projectStore";
import { requestWordsFocus } from "../text/focusWords";
import { importCueOps } from "./subtitleModel";

export interface SubtitleTexts {
  trackName(n: number): string;
  label(name: string): string;
  imported(count: number, name: string): string;
  adjusted(count: number): string;
  failed(name: string, why: string): string;
  refused(message: string): void;
  done(message: string, firstCue: string | null): void;
}

/** Imports each file in turn; a file that cannot be read is refused with the line and the reason, the others still come in. */
export async function importSubtitleFiles(engine: Engine, store: ProjectStore, files: readonly File[], tx: SubtitleTexts): Promise<number> {
  let ok = 0;
  for (const file of files) {
    try {
      const cues = await engine.subtitles.parse(await file.text(), file.name);
      const project = store.getState().project;
      if (!project) throw new SubtitleError(0, "no project is open");
      const { ops, count, adjusted } = importCueOps(project, cues, newId, tx.trackName);
      await store.apply(ops, undefined, tx.label(file.name));
      const add = ops[0];
      const first = add && add.op === "add_track" ? (add.track.clips[0]?.id ?? null) : null;
      if (first) requestWordsFocus(first, false); // W2A-4: the first cue's words take focus (caret at the end), once Details shows it
      tx.done(adjusted > 0 ? `${tx.imported(count, file.name)} ${tx.adjusted(adjusted)}` : tx.imported(count, file.name), first);
      ok++;
    } catch (e) {
      tx.refused(tx.failed(file.name, e instanceof Error ? e.message : String(e)));
    }
  }
  return ok;
}
