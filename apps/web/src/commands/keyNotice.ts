/**
 * M5 lane N (M5A-25, Avi on a tablet keyboard: typing before the search box had focus, T made the clip 2x and U switched the tool, and nothing on
 * screen said so). A single letter key that runs an editor command outside a text field now says what it did in a short notice, with Undo when it
 * changed the project. The keys keep their meaning (owner rule); only the notice is new. The everyday keys whose result is plain on the timeline
 * (S and C split, Q and W trim to the playhead, V the select tool) stay quiet, and so do playback keys, which never edit.
 */
import { useEffect } from "react";
import { useI18n } from "../i18n";
import { postNotice } from "../layout/notices";
import { ACTION_TOAST_MS } from "../projectConfirm";
import { useStore } from "../store/projectStore";
import { currentKeymap } from "./keymap";
import { COMMAND_EVENT } from "./palette";
import { resolveKey, type CommandDef } from "./registry";
import { isTyping } from "./typing";

/** Commands a letter key runs whose result shows on its own (a cut, a trimmed edge, the plain arrow tool): no notice. */
const QUIET = new Set(["edit.split", "clip.trimStartToPlayhead", "clip.trimEndToPlayhead", "tool.select"]);
/** How long after the key an edit may land and still be the key's (the engine applies edits asynchronously). */
const LAND_MS = 600;

export interface KeyLikeNotice { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }
/** Whether this key press is a bare letter (Shift allowed), the kind a person types by accident. Pure. */
export const bareLetter = (e: KeyLikeNotice): boolean => /^[a-z]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey;
/** Whether a command run by a bare letter gets the notice. Pure. */
export const noticeFor = (def: CommandDef | null): boolean => !!def && !QUIET.has(def.id) && def.command.c !== "help" && def.command.c !== "palette";

/** Mount once in the editor. */
export function useKeyNotice(): void {
  const { t } = useI18n();
  const store = useStore();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !bareLetter(e) || isTyping(e.target)) return;
      const sel = store.getState().selection.size > 0;
      const def = resolveKey(e, "global", currentKeymap()) ?? resolveKey(e, "canvas", currentKeymap(), sel);
      if (!noticeFor(def)) return;
      const key = e.key.toUpperCase();
      const name = t(def!.label);
      const before = store.getState().project;
      // A tool switch changes no project: it is said at once. An edit is said once it landed, with Undo; a key that did nothing (no clip
      // selected) has its own note from the timeline, so nothing is added here.
      if (def!.command.c === "tool") {
        setTimeout(() => postNotice({ key: "key-notice", text: t("keys.did", { name, key }), ms: ACTION_TOAST_MS, testid: "key-notice" }), 0);
        return;
      }
      const t0 = Date.now();
      const stop = store.subscribe(() => {
        if (store.getState().project === before) return;
        stop(); clearTimeout(timer);
        if (Date.now() - t0 > LAND_MS) return;
        postNotice({ key: "key-notice", text: t("keys.did", { name, key }), ms: ACTION_TOAST_MS, testid: "key-notice",
          action: { label: t("timeline.fit.undo"), testid: "key-notice-undo", run: () => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "undo" } })) } });
      });
      const timer = setTimeout(stop, LAND_MS);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [t, store]);
}
