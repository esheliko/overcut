/** The palette command and its key (Alt+V, rebindable) for the scopes panel (M4 T2-05). */
import { useEffect } from "react";
import { COMMAND_EVENT } from "../commands/palette";
import { currentKeymap } from "../commands/keymap";
import { resolveKey, type Command } from "../commands/registry";
import { isTyping } from "../commands/typing";
import { scopeView, toggleScopes } from "./scopeSource";
import { requestEffects } from "../effects/effectsTool";

/** M4 UX rethink: the scopes live at the top of the Effects tool, so showing them also shows the tool (on its Colour tab, where they are used). */
const toggle = (): void => { toggleScopes(); if (scopeView().open) requestEffects({ tab: "colour" }); };

export function useScopeCommands(): void {
  useEffect(() => {
    const onCommand = (e: Event) => { if ((e as CustomEvent<Command>).detail?.c === "scopes") toggle(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target) || resolveKey(e, "global", currentKeymap())?.command.c !== "scopes") return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener(COMMAND_EVENT, onCommand);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(COMMAND_EVENT, onCommand); window.removeEventListener("keydown", onKey); };
  }, []);
}
