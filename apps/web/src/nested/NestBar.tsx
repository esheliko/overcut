/** The bar over the timeline while a nested clip is open (M4 T2-03): where you are (Main > Nested 1) and the way back out. */
import type { ReactNode } from "react";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { useI18n } from "../i18n";
import { useProjectStore } from "../store/projectStore";
import "./nested.css";

/** Runs a nested-clip command (the clip menu, Details and the bar use the same path as the palette). */
export function nestCommand(act: "make" | "open" | "close"): void {
  window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: { c: "nest", act } }));
}

export function NestBar(): ReactNode {
  const { t } = useI18n();
  const nest = useProjectStore((s) => s.nest);
  const main = useProjectStore((s) => s.main);
  if (!main || nest.length === 0) return null;
  const name = (id: string | undefined) => (id ? main.sequences.find((s) => s.id === id)?.name || t("nested.clip.unnamed") : main.sequences[0]?.name || t("nested.main"));
  const parent = name(nest[nest.length - 2]);
  return (
    <nav className="nest-bar" aria-label={t("nested.bar")} data-testid="nest-bar">
      <button type="button" className="nest-back" data-testid="nest-back" onClick={() => nestCommand("close")} title={t("nested.back", { name: parent })}>
        <span aria-hidden="true">‹</span> {t("nested.back", { name: parent })}
      </button>
      <ol className="nest-path">
        <li>{name(undefined)}</li>
        {nest.map((id, i) => <li key={id} aria-current={i === nest.length - 1 ? "location" : undefined}>{name(id)}</li>)}
      </ol>
    </nav>
  );
}
