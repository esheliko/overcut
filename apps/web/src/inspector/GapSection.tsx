import { useSyncExternalStore } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { gapSelection, type Gap } from "../timeline/gaps";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { useProjectStore } from "../store/projectStore";
import { TICKS_PER_SECOND } from "../timeline/scene";

/** The gap picked on the timeline (T2-06), or null: Details shows it when no clip is selected. */
export const usePickedGap = (): Gap | null => useSyncExternalStore(gapSelection.subscribe, gapSelection.get, gapSelection.get);

/** Details for a selected gap (M2.1-UX-13): names it ("Gap · 0.8 s") and offers Close gap, the same as Delete on the timeline (one undo step). */
export function GapSection({ gap }: { gap: Gap }) {
  const { t } = useI18n();
  const seconds = Math.round((gap.end - gap.start) * 10) / 10;
  // Audit 3 (G7): the black after the last picture is not "between clips": the sound runs on there, and closing it is Trim to the video.
  const tail = useProjectStore((s) => !(s.project?.sequences[0]?.tracks ?? []).some((x) => x.kind === "video" && !x.hidden && x.clips.some((c) => c.start / TICKS_PER_SECOND >= gap.end - 1e-6)));
  const close = () => window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: { c: "delete" } }));
  return (
    <div className="insp-state" data-testid="gap-details">
      <span className="insp-state-ic" aria-hidden="true"><Icon name="closeGap" size={22} /></span>
      <strong>{t(tail ? "details.gap.tailTitle" : "details.gap.title", { seconds })}</strong>
      <p>{t(tail ? "details.gap.tailText" : "details.gap.text")}</p>
      <div className="insp-row"><button type="button" data-testid="gap-close" onClick={close}>{t(tail ? "timeline.fit.action" : "details.gap.close")}</button></div>
    </div>
  );
}
