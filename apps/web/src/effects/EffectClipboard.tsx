import { useEffect, type ReactNode } from "react";
import { newId, type Clip } from "@app/engine-client";
import { useI18n } from "../i18n";
import { announce } from "../a11y/announcer";
import { COMMAND_EVENT } from "../commands/palette";
import { clipboardState } from "../commands/availability";
import type { Command } from "../commands/registry";
import { postNotice } from "../layout/notices";
import { useStore } from "../store/projectStore";
import { copiedEffects, presetToClipsOps, type Preset } from "./effectsModel";

/** What "Copy effects" holds: the stack of one clip (UX-7). Ctrl+C on a clip keeps copying the clip; these two are palette commands. */
let held: Preset | null = null;

/**
 * Listens for the "Copy effects" / "Paste effects" commands (palette). Copy takes the effects of the first selected clip that has any; paste gives
 * every selected clip that stack in place of its own, as one undo step. Renders nothing.
 */
export function EffectClipboard(): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Command>).detail;
      if (d?.c !== "fxClipboard") return;
      const s = store.getState();
      const clips: Clip[] = (s.project?.sequences[0]?.tracks ?? []).filter((tr) => tr.kind === "video").flatMap((tr) => tr.clips.filter((c) => s.selection.has(c.id)));
      if (d.act === "copy") {
        const from = clips.find((c) => (c.effects?.length ?? 0) > 0);
        held = from ? copiedEffects(from) : null;
        clipboardState.effects = held !== null;
        announce(t(held ? "effects.copy.done" : "effects.copy.none"), "polite");
        const n = held?.effects.length ?? 0;
        if (held) postNotice({ key: "fx-copied", text: t(n === 1 ? "effects.copied.one" : "effects.copied", { n }), ms: 2500, testid: "fx-copied-note" }); // M5A-2: a visible "Copied"
      } else if (held && clips.length > 0 && !s.readOnly) {
        void store.apply(presetToClipsOps(clips, held, newId), undefined, t("effects.paste.undo"));
        announce(t("effects.paste.done", { n: clips.length }), "polite");
        postNotice({ key: "fx-copied", text: t(clips.length === 1 ? "effects.pasted.one" : "effects.pasted", { n: clips.length }), ms: 2500, testid: "fx-copied-note" });
      }
    };
    window.addEventListener(COMMAND_EVENT, on);
    return () => window.removeEventListener(COMMAND_EVENT, on);
  }, [store, t]);
  return null;
}
