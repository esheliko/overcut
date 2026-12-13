/** The palette's effect commands (M4 UX-2): open the Effects tool on a tab (or Speed for a ramp), or put one effect on the selected pictures and titles. */
import { useEffect } from "react";
import { newId } from "@app/engine-client";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { announce } from "../a11y/announcer";
import { useI18n } from "../i18n";
import { useStore } from "../store/projectStore";
import { catalogNow } from "./catalog";
import { addToClipsOps } from "./effectsModel";
import { requestEffects } from "./effectsTool";
import { requestDetails } from "../layout/toolStrip";

/** Audit 5 (D4): on a touch screen a focused search pops the keyboard over the list the person came to see; only a mouse/keyboard user gets the cursor there. */
const coarse = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export function useEffectCommands(): void {
  const { t } = useI18n();
  const store = useStore();
  useEffect(() => {
    const on = (e: Event) => {
      const c = (e as CustomEvent<Command>).detail;
      if (c?.c === "effects") return void requestEffects({ tab: c.tab, open: c.open, focus: c.open && c.focus !== false && !coarse() });
      if (c?.c === "ramp") return void requestDetails({ tab: "speed" }); // the ramp presets head the Speed tab (M4 UX rethink)
      if (c?.c !== "addEffect") return;
      const m = catalogNow().find((x) => x.id === c.effect);
      const { project, selection } = store.getState();
      const clips = project?.sequences[0]?.tracks.filter((tr) => tr.kind === "video" || tr.kind === "text").flatMap((tr) => tr.clips.filter((x) => selection.has(x.id))) ?? [];
      if (!m || clips.length === 0) return void requestEffects({ tab: "effects" }); // nothing to put it on: the tool says what to do
      const ops = addToClipsOps(clips, m, newId);
      if (ops.length === 0) return void announce(t("effects.multi.full"), "polite");
      void store.apply(ops, undefined, clips.length > 1 ? t("effects.multi.undo.add", { name: m.name, n: clips.length }) : t("effects.undo.add", { name: m.name }));
      announce(clips.length > 1 ? t("effects.multi.added", { name: m.name, n: clips.length }) : t("effects.added", { name: m.name }), "polite");
      requestEffects({ tab: "effects" }); // its controls, where the person can tune them
    };
    window.addEventListener(COMMAND_EVENT, on);
    return () => window.removeEventListener(COMMAND_EVENT, on);
  }, [t, store]);
}
