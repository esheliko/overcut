/** Commands of nested clips and adjustment layers (M4 T2-03): "Add adjustment layer" from the palette and the Effects tool. */
import { useCallback, useEffect } from "react";
import { newId } from "@app/engine-client";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { announce } from "../a11y/announcer";
import { useI18n } from "../i18n";
import { useStore } from "../store/projectStore";
import { requestEffects } from "../effects/effectsTool";
import { addAdjustmentOps, adjustTicks } from "./adjustModel";

/** Adds an adjustment layer at the playhead, selects it and opens the Effects tool's catalogue on it (one undo step). */
export function useAddAdjustment(): () => Promise<void> {
  const { t } = useI18n();
  const store = useStore();
  return useCallback(async () => {
    const st = store.getState();
    const p = st.project;
    const rate = p?.sequences[0]?.frame_rate;
    if (!p || !rate) return;
    const at = Math.round((st.playhead * 705_600_000 * rate.den) / rate.num);
    const { ops, clip } = addAdjustmentOps(p, at, adjustTicks(rate), newId, (n) => `V${n}`);
    try {
      await store.apply(ops, undefined, t("nested.adjust.add"));
    } catch {
      return void announce(t("nested.adjust.failed"), "polite");
    }
    store.setSelection(new Set([clip]));
    announce(t("nested.adjust.added"), "polite");
    requestEffects({ tab: "effects", open: true });
  }, [t, store]);
}

export function useNestedCommands(): void {
  const add = useAddAdjustment();
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<Command>).detail?.c === "addAdjustment") void add();
    };
    window.addEventListener(COMMAND_EVENT, on);
    return () => window.removeEventListener(COMMAND_EVENT, on);
  }, [add]);
}
