import type { ReactNode } from "react";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { TICKS_PER_SECOND } from "../preview/timing";
import { formatDur } from "../timeline/view";

/**
 * Editing polish EP-17: the selected clip's length at the top of Details ("6.0 s"), one tap from typing an exact start, end or length (the timeline's
 * "Start and length" dialog, which was the 8th item of More). Every persona looked for it: "I can't see how long it is", "no field to type a duration".
 */
export function LengthRow({ ticks, disabled = false, bare = false }: { ticks: number; disabled?: boolean; bare?: boolean }): ReactNode {
  const { t } = useI18n();
  const value = formatDur(ticks / TICKS_PER_SECOND).replace(/s$/, " s");
  const open = () => window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: { c: "timing" } }));
  // `bare`: only the button, with a clock, at the end of the Fit / Fill / Stretch row (a video clip's Details keep every Transform value in view at 1280x800).
  if (bare) return (
    <button type="button" className="insp-len-btn insp-len-bare" data-testid="insp-length" disabled={disabled} aria-label={t("inspector.length.change", { value })} title={t("inspector.length")} onClick={open}>
      <Icon name="timing" size={16} /><span>{value}</span>
    </button>
  );
  return (
    <div className="insp-len">
      <span>{t("inspector.length")}</span>
      <button type="button" className="insp-len-btn" data-testid="insp-length" disabled={disabled} aria-label={t("inspector.length.change", { value })} onClick={open}>{value}</button>
    </div>
  );
}
