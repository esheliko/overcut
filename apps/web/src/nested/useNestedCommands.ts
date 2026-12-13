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
import { zoomStore } from "../timeline/zoomStore";
import { clipShowing, innerTicks, makeNestedOps, outerTicks, selectedNested } from "./nestModel";

const TICKS = 705_600_000;
const toTicks = (frame: number, r: { num: number; den: number }) => Math.round((frame * TICKS * r.den) / r.num);
const toFrame = (ticks: number, r: { num: number; den: number }) => Math.floor((ticks * r.num) / (TICKS * r.den));

/** Make a nested clip of the selection, open the selected one, or go back out one level (M4 T2-03). */
export function useNest(): (act: "make" | "open" | "close") => Promise<void> {
  const { t } = useI18n();
  const store = useStore();
  return useCallback(async (act) => {
    const st = store.getState();
    const p = st.project;
    const seq = p?.sequences[0];
    if (!p || !seq) return;
    if (act === "make") {
      const r = makeNestedOps(p, st.selection, newId, t("nested.clip.default", { n: String(p.sequences.length) }), (n) => `V${n}`);
      if ("why" in r) return void announce(t(`nested.why.${r.why}`), "polite");
      try {
        await store.apply(r.ops, undefined, t("nested.make.undo"));
      } catch {
        return void announce(t("nested.make.failed"), "polite");
      }
      store.setSelection(new Set([r.clip]));
      return void announce(t("nested.made"), "polite");
    }
    if (act === "open") {
      const c = selectedNested(p, st.selection);
      const inner = c && p.sequences.find((s) => s.id === c.nested);
      if (!c || !inner) return void announce(t("nested.why.open"), "polite");
      if (st.nest.length >= 3) return void announce(t("nested.why.deep"), "polite");
      store.setNest([...st.nest, inner.id], toFrame(innerTicks(c, toTicks(st.playhead, seq.frame_rate)), inner.frame_rate));
      return void announce(t("nested.opened", { name: inner.name }), "polite");
    }
    const main = st.main;
    if (!main || st.nest.length === 0) return;
    const up = st.nest.slice(0, -1);
    const outer = up.length ? main.sequences.find((s) => s.id === up[up.length - 1]) : main.sequences[0];
    if (!outer) return void store.setNest(up);
    const c = clipShowing(outer, seq.id);
    store.setNest(up, c ? toFrame(outerTicks(c, toTicks(st.playhead, seq.frame_rate)), outer.frame_rate) : undefined);
    if (c) store.setSelection(new Set([c.id]));
    announce(t("nested.closed", { name: outer.name }), "polite");
  }, [t, store]);
}

/** Narrower than this (px) a new adjustment layer is zoomed to. */
const NARROW_PX = 90;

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
    // FP5-10: a layer under ~90 px wide is hard to see and to grab to lengthen (a 5 s chip in a long project): zoom to it, as Shift+Z does (Fit goes back).
    if (zoomStore.get() * (adjustTicks(rate) / TICKS) < NARROW_PX) setTimeout(() => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "zoom", how: "selection" } })), 120);
  }, [t, store]);
}

export function useNestedCommands(): void {
  const add = useAddAdjustment();
  const nest = useNest();
  useEffect(() => {
    const on = (e: Event) => {
      const c = (e as CustomEvent<Command>).detail;
      if (c?.c === "addAdjustment") void add();
      else if (c?.c === "nest") void nest(c.act);
    };
    window.addEventListener(COMMAND_EVENT, on);
    return () => window.removeEventListener(COMMAND_EVENT, on);
  }, [add, nest]);
}
