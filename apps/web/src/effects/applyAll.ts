import { postNotice } from "../layout/notices";
import { announce } from "../a11y/announcer";
import type { Op } from "@app/engine-client";
import type { useStore } from "../store/projectStore";

/** How long the "Applied to 4 clips · Undo" note stays (the editor's usual action note). */
const NOTE_MS = 5000;

/**
 * Lane R (M5A-2 / M5A-12): runs one batch of ops (ONE undo step) and tells the person what it did with a note that carries Undo.
 * `count` is how many clips the batch reached; with 0 nothing runs and the note says so.
 */
export async function applyToAll(store: ReturnType<typeof useStore>, ops: Op[], count: number, text: string, undoName: string, undoLabel: string, none: string): Promise<void> {
  if (count === 0 || ops.length === 0) { postNotice({ key: "fx-all", text: none, ms: 3000, testid: "fx-all-note" }); announce(none, "polite"); return; }
  await store.apply(ops, undefined, undoName);
  postNotice({ key: "fx-all", text, ms: NOTE_MS, testid: "fx-all-note", action: { label: undoLabel, testid: "fx-all-undo", run: () => { void store.undo(); } } });
  announce(text, "polite");
}
