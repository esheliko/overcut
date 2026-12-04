import { useState, type ReactNode } from "react";
import type { Clip } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useStore } from "../store/projectStore";
import { cueTimeOp, secondsText } from "./subtitleModel";

/** A cue's start and end on the Text tab (M3 T1-05), in seconds to the millisecond. A value is applied when the field is left or Enter is pressed. */
export function CueTimes({ clip, readOnly }: { clip: Clip; readOnly: boolean }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const [failed, setFailed] = useState(false);
  const commit = (edge: "start" | "end", text: string) => {
    const op = cueTimeOp(clip, edge, text);
    if (!op) return;
    void store.apply(op, undefined, t("subtitles.cue.undoTime")).then(() => setFailed(false), () => setFailed(true));
  };
  const field = (edge: "start" | "end", ticks: number) => (
    <label className="insp-field text-num cue-time" key={`${clip.id}-${edge}-${ticks}`}>
      <span>{t(edge === "start" ? "subtitles.cue.start" : "subtitles.cue.end")}</span>
      <input type="text" inputMode="decimal" defaultValue={secondsText(ticks)} disabled={readOnly} data-testid={`cue-${edge}`}
        onBlur={(e) => commit(edge, e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter") commit(edge, e.currentTarget.value); }} />
      <em>s</em>
    </label>
  );
  return (
    <div className="cue-times" role="group" aria-label={t("subtitles.cue")} data-testid="cue-times">
      {field("start", clip.start)}
      {field("end", clip.start + clip.duration)}
      <p className="text-hint">{t("subtitles.cue.hint")}</p>
      {failed && <p className="insp-empty" role="status">{t("text.failed")}</p>}
    </div>
  );
}
