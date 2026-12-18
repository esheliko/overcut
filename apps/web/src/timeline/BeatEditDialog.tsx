/**
 * "Cut to the beat" (AI-12, `docs/features/beat-edit.md`): the sheet that finds the song's beats (the marked ones, or a fresh detection in the beat
 * Worker), shows how many cuts land on the beat and how long each shot is, offers faster / slower cuts, marks the new cut points on the song in the
 * timeline, and applies the whole edit as one undo step only when the person says so. Cancel (or Esc, or closing the sheet) changes nothing.
 */
import { useEffect, useMemo, useState } from "react";
import { BeatError, openBeats, type Op } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useStore } from "../store/projectStore";
import { Sheet } from "./EditDialogs";
import "./smartCut.css";
import { newClipId, type Say } from "./edit";
import { smartMarksStore } from "./smartMarksStore";
import { spanText } from "./SmartCutDialog";
import { BEAT_PACES, beatEditPlan, markedBeats, type BeatEditTarget, type BeatPace } from "./beatEdit";

const TPS = 705_600_000;

type State =
  | { phase: "working" }
  | { phase: "error"; key: string; message?: string }
  | { phase: "ready"; beats: number[]; detected: boolean };

export function BeatEditDialog({ target, frameTicks, fileOf, onApply, onClose }: {
  target: BeatEditTarget;
  frameTicks: number;
  fileOf?: (id: string) => Promise<File | null>;
  onApply: (ops: Op[], say: Say) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const store = useStore();
  const [state, setState] = useState<State>({ phase: "working" });
  const [pace, setPace] = useState<BeatPace>("normal");
  const project = store.getState().project;

  useEffect(() => {
    const ctl = { stop: false };
    void (async () => {
      const proj = store.getState().project;
      const seq = proj?.sequences[0];
      if (!proj || !seq) return setState({ phase: "error", key: "smart.say.beatNoSong" });
      const marked = markedBeats(proj, target.song);
      if (marked.length) return setState({ phase: "ready", beats: marked, detected: false });
      const file = await fileOf?.(target.song.media);
      if (ctl.stop) return;
      if (!file) return setState({ phase: "error", key: "smart.err.offline" });
      try {
        const r = await openBeats().detect({ projectJson: JSON.stringify(proj), sequence: seq.id, clip: target.song.id, sources: { [target.song.media]: file } });
        if (ctl.stop) return;
        console.info(`beat edit: ${r.beats.length} beats at ${r.bpm.toFixed(2)} BPM, detect ${r.detectMs.toFixed(0)} ms`);
        if (r.beats.length < 4) return setState({ phase: "error", key: "smart.beat.noBeat" });
        setState({ phase: "ready", beats: r.beats, detected: true });
      } catch (e) {
        if (ctl.stop) return;
        if (e instanceof BeatError && e.code === "no_beat") return setState({ phase: "error", key: "smart.beat.noBeat" });
        setState({ phase: "error", key: "smart.err.failed", message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => { ctl.stop = true; };
    // One detection per sheet; the plan is made against the live project when applied.
  }, []);

  const plan = useMemo(() => (state.phase === "ready" && project ? beatEditPlan(project, target, state.beats, pace, frameTicks, newClipId, state.detected) : null), [state, project, target, pace, frameTicks]);

  // Where the new shots start, marked on the song until the sheet closes.
  useEffect(() => {
    if (!plan || plan.ops.length === 0) { smartMarksStore.set(null); return; }
    const leads = new Set(target.clips);
    const starts = ((plan.ops[0] as { ops: Op[] }).ops as { op: string; clip?: string; start?: number }[])
      .filter((o) => o.op === "set_clip" && o.clip && leads.has(o.clip) && (o.start ?? 0) < target.song.start + target.song.duration)
      .map((o) => o.start! / TPS);
    const cuts = [...new Set(starts)].sort((a, b) => a - b);
    smartMarksStore.set({ clips: [target.song.id], cuts, quiet: [] });
  }, [plan, target]);
  useEffect(() => () => smartMarksStore.set(null), []);

  const songName = project?.media.find((m) => m.id === target.song.media)?.name ?? "";
  const using = t(target.all ? "smart.beat.usingAll" : "smart.beat.using", { count: target.clips.length, song: songName });
  const canApply = !!plan && plan.ops.length > 0;
  const apply = () => {
    const now = store.getState().project;
    if (now && state.phase === "ready") {
      const p = beatEditPlan(now, target, state.beats, pace, frameTicks, newClipId, state.detected);
      if (p.ops.length) onApply(p.ops, { key: "smart.say.beat", values: { count: p.cuts } });
    }
    onClose();
  };

  return (
    <Sheet title={t("smart.beat.title")} testid="beat-edit" onClose={onClose}>
      <p className="sheet-hint">{t("smart.beat.hint")}</p>
      <div className="smart-body">
        <p className="smart-using" data-testid="beat-using">{using}</p>
        {state.phase === "working" && (
          <div className="smart-working" data-testid="smart-working">
            <span id="beat-progress-label">{t("smart.beat.listening")}</span>
            <progress aria-labelledby="beat-progress-label" />
          </div>
        )}
        {state.phase === "error" && <p className="sheet-error" role="alert" data-testid="smart-error">{t(state.key, { message: state.message ?? "" })}</p>}
        {plan && (
          <>
            <p className="smart-result" role="status" data-testid="smart-result" data-count={plan.cuts} data-every={plan.every}>
              {plan.ops.length ? t("smart.beat.found", { count: plan.cuts, time: spanText(t, plan.shotSec) }) : t("smart.beat.none")}
            </p>
            {plan.left > 0 && plan.ops.length > 0 && <p className="smart-note" data-testid="beat-left">{t("smart.beat.left", { count: plan.left })}</p>}
            <fieldset className="smart-mode smart-pace">
              <legend>{t("smart.beat.pace")}</legend>
              {BEAT_PACES.map((p) => (
                <label key={p}><input type="radio" name="beat-pace" value={p} checked={pace === p} data-testid={`beat-pace-${p}`} onChange={() => setPace(p)} /> {t(`smart.beat.pace.${p}`)}</label>
              ))}
            </fieldset>
          </>
        )}
      </div>
      <div className="smart-actions">
        <button type="button" className="timing-set" data-testid="smart-cancel" onClick={onClose}>{t(state.phase === "error" || (state.phase === "ready" && !canApply) ? "smart.close" : "smart.cancel")}</button>
        {canApply && (
          <button type="button" className="primary" data-testid="smart-apply" data-autofocus onClick={apply}>
            {t("smart.beat.apply", { count: plan!.cuts })}
          </button>
        )}
      </div>
    </Sheet>
  );
}
