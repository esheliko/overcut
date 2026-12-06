/** The palette command and its key (Alt+V, rebindable) for the scopes panel (M4 T2-05). */
import { useEffect } from "react";
import { COMMAND_EVENT } from "../commands/palette";
import { currentKeymap } from "../commands/keymap";
import { resolveKey, type Command } from "../commands/registry";
import { isTyping } from "../commands/typing";
import { toggleScopes } from "./scopeSource";

export function useScopeCommands(): void {
  useEffect(() => {
    const onCommand = (e: Event) => { if ((e as CustomEvent<Command>).detail?.c === "scopes") toggleScopes(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target) || resolveKey(e, "global", currentKeymap())?.command.c !== "scopes") return;
      e.preventDefault();
      toggleScopes();
    };
    window.addEventListener(COMMAND_EVENT, onCommand);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(COMMAND_EVENT, onCommand); window.removeEventListener("keydown", onKey); };
  }, []);
}
