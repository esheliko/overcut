/**
 * "Split into scenes" (AI-11) and "Remove silent parts" (AI-07, silence only), `docs/features/scenes-silence.md`: the sheet that runs the
 * analysis (in a Worker: `openAnalysis`), shows what it found and what applying it would do, and applies it as one undo step only when the
 * person says so. Cancel (or Esc, or closing the sheet) stops the analysis and changes nothing.
 */
import { useEffect, useMemo, useState } from "react";
import { AnalysisError, openAnalysis, quietSpans, suggestQuietDb, QUIET_MAX_DB, QUIET_MIN_DB, type LevelResult, type Op } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useStore } from "../store/projectStore";
import { Sheet } from "./EditDialogs";
import "./smartCut.css";
import { newClipId, partnersOf, type Say } from "./edit";
import { smartMarksStore } from "./smartMarksStore";
import type { Scene } from "./scene";
import { TICKS_PER_SECOND } from "./scene";
import { quietRanges, sceneSplitPlan, silencePlan, type SilenceMode } from "./smartCut";

export type SmartKind = "scenes" | "silence";

/** Seconds as "4.5 s" / "48 s" / "1 min 12 s", in the catalogue's words. */
export function spanText(t: (k: string, v?: Record<string, string | number>) => string, sec: number): string {
  if (sec < 10) return t("smart.seconds", { n: Math.round(sec * 10) / 10 });
  if (sec < 60) return t("smart.seconds", { n: Math.round(sec) });
  const m = Math.floor(sec / 60), s = Math.round(sec - m * 60);
  return t("smart.minutes", { m, s });
}

type State =
  | { phase: "working"; done: number }
  | { phase: "error"; code: string; message: string }
  | { phase: "scenes"; cuts: number[] }
  | { phase: "levels"; levels: LevelResult };

export function SmartCutDialog({ kind, clip, scene, fileOf, onApply, onClose }: {
  kind: SmartKind;
  /** The clip analysed: a video clip (scenes) or a clip with sound (silence). */
  clip: string;
  scene: Scene;
  fileOf?: (id: string) => Promise<File | null>;
  onApply: (ops: Op[], say: Say, select?: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const store = useStore();
  const [state, setState] = useState<State>({ phase: "working", done: 0 });
  const [db, setDb] = useState(-40);
  const [mode, setMode] = useState<SilenceMode>("remove");

  useEffect(() => {
    const ctl = new AbortController();
    void (async () => {
      try {
        const project = store.getState().project;
        const seq = project?.sequences[0];
        const c = seq?.tracks.flatMap((tr) => tr.clips).find((x) => x.id === clip);
        if (!project || !seq || !c) throw new AnalysisError(kind === "scenes" ? "no_picture" : "no_audio", "The clip is gone.");
        const file = await fileOf?.(c.media);
        if (!file) throw new AnalysisError("offline", "The clip's file is not on this device.");
        const input = { projectJson: JSON.stringify(project), sequence: seq.id, clip, sources: { [c.media]: file } };
        const onProgress = (done: number) => setState((s) => (s.phase === "working" ? { phase: "working", done } : s));
        const api = openAnalysis();
        if (kind === "scenes") {
          const r = await api.scenes({ ...input, frameTicks: scene.frameTicks }, { signal: ctl.signal, onProgress });
          console.info(`scenes: ${r.cuts.length} cuts (${r.kinds.join(",")}) in ${r.frames} frames, ${r.ms.toFixed(0)} ms (decode ${r.decodeMs?.toFixed(0)} ms, draw ${r.drawMs?.toFixed(0)} ms)`);
          setState({ phase: "scenes", cuts: r.cuts });
        } else {
          const r = await api.levels(input, { signal: ctl.signal, onProgress });
          console.info(`silence: ${r.env.length} steps in ${r.ms.toFixed(0)} ms`);
          setDb(suggestQuietDb(r.env));
          setState({ phase: "levels", levels: r });
        }
      } catch (e) {
        if (ctl.signal.aborted) return;
        const code = e instanceof AnalysisError ? e.code : "failed";
        setState({ phase: "error", code, message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => ctl.abort();
    // One analysis per sheet: the scene may change under it (the result is planned against the live scene when applied).
  }, []);

  const idx = scene.id.indexOf(clip);
  const silence = useMemo(() => {
    if (state.phase !== "levels" || idx < 0) return null;
    const spans = quietSpans(state.levels.env, { thresholdDb: db });
    const ranges = quietRanges(scene, idx, spans, state.levels.startTick, TICKS_PER_SECOND);
    const s = scene.tStart[idx]!, e = s + scene.tDur[idx]!;
    const all = ranges.length === 1 && ranges[0]!.start <= s && ranges[0]!.end >= e;
    return { ranges, ticks: ranges.reduce((n, r) => n + r.end - r.start, 0), all };
  }, [state, db, scene, idx]);

  // Round 2: what was found is marked on the clip in the timeline (and on the small map below) until the sheet closes.
  const marks = useMemo(() => {
    if (idx < 0) return null;
    if (state.phase === "scenes") return { cuts: state.cuts.map((c) => c / TICKS_PER_SECOND), quiet: [] };
    if (silence && !silence.all) return { cuts: [], quiet: silence.ranges.map((r) => ({ start: r.start / TICKS_PER_SECOND, end: r.end / TICKS_PER_SECOND })) };
    return null;
  }, [state, silence, idx]);
  useEffect(() => {
    smartMarksStore.set(marks && idx >= 0 ? { clips: [clip, ...partnersOf(scene, idx).map((j) => scene.id[j]!)], ...marks } : null);
  }, [marks, scene, idx, clip]);
  useEffect(() => () => smartMarksStore.set(null), []);

  const title = t(kind === "scenes" ? "smart.scenes.title" : "smart.silence.title");
  const apply = () => {
    if (idx < 0) return onClose();
    if (state.phase === "scenes") {
      const plan = sceneSplitPlan(scene, idx, state.cuts, newClipId);
      if (plan.ops.length) onApply(plan.ops, { key: "smart.say.scenes", values: { count: plan.scenes } });
    } else if (state.phase === "levels" && silence) {
      const plan = silencePlan(scene, idx, silence.ranges, mode, newClipId);
      if (plan.ops.length) {
        const time = spanText(t, plan.ticks / TICKS_PER_SECOND);
        onApply(plan.ops, mode === "remove" ? { key: "smart.say.silenceRemoved", values: { count: plan.parts, time } } : { key: "smart.say.silenceSplit", values: { count: plan.parts } }, mode === "split" ? plan.quiet : undefined);
      }
    }
    onClose();
  };

  const scenesFound = state.phase === "scenes" ? state.cuts.length + 1 : 0;
  const canApply = (state.phase === "scenes" && state.cuts.length > 0) || (!!silence && silence.ranges.length > 0 && !silence.all);
  return (
    <Sheet title={title} testid={`smart-${kind}`} onClose={onClose}>
      {marks && idx >= 0 && (marks.cuts.length > 0 || marks.quiet.length > 0)
        ? <ClipMap start={scene.start[idx]!} end={scene.end[idx]!} cuts={marks.cuts} quiet={marks.quiet} label={t(kind === "scenes" ? "smart.map.scenes" : "smart.map.silence")} />
        : <p className="sheet-hint">{t(kind === "scenes" ? "smart.scenes.hint" : "smart.silence.hint")}</p>}
      <div className="smart-body">
        {state.phase === "working" && (
          <div className="smart-working" data-testid="smart-working">
            <span id="smart-progress-label">{t(kind === "scenes" ? "smart.looking" : "smart.listening", { percent: Math.round(state.done * 100) })}</span>
            <progress max={1} value={state.done} aria-labelledby="smart-progress-label" />
          </div>
        )}
        {state.phase === "error" && <p className="sheet-error" role="alert" data-testid="smart-error">{t(`smart.err.${state.code}`, { message: state.message })}</p>}
        {state.phase === "scenes" && (
          <p className="smart-result" role="status" data-testid="smart-result" data-count={scenesFound}>{state.cuts.length ? t("smart.scenes.found", { count: scenesFound }) : t("smart.scenes.none")}</p>
        )}
        {state.phase === "levels" && silence && (
          <>
            <label className="smart-level">
              <span>{t("smart.silence.level")}</span>
              <input type="range" min={QUIET_MIN_DB} max={QUIET_MAX_DB} step={1} value={db} data-testid="smart-level" onChange={(e) => setDb(Number(e.target.value))} aria-valuetext={t("smart.silence.levelValue", { db })} />
              <span className="smart-ends" aria-hidden="true"><span>{t("smart.silence.level.less")}</span><span>{t("smart.silence.level.more")}</span></span>
            </label>
            <p className="smart-result" role="status" data-testid="smart-result" data-count={silence.all ? 0 : silence.ranges.length}>
              {silence.all ? t("smart.silence.all") : silence.ranges.length ? t("smart.silence.found", { count: silence.ranges.length, time: spanText(t, silence.ticks / TICKS_PER_SECOND) }) : t("smart.silence.none")}
            </p>
            <fieldset className="smart-mode">
              <legend>{t("smart.silence.mode")}</legend>
              {(["remove", "split"] as const).map((m) => (
                <label key={m}><input type="radio" name="smart-mode" value={m} checked={mode === m} data-testid={`smart-mode-${m}`} onChange={() => setMode(m)} /> {t(`smart.silence.mode.${m}`)}</label>
              ))}
            </fieldset>
          </>
        )}
      </div>
      <div className="smart-actions">
        <button type="button" className="timing-set" data-testid="smart-cancel" onClick={onClose}>{t(state.phase === "error" || (state.phase !== "working" && !canApply) ? "smart.close" : "smart.cancel")}</button>
        {(state.phase === "scenes" || state.phase === "levels") && canApply && (
          <button type="button" className="primary" data-testid="smart-apply" data-autofocus onClick={apply}>
            {state.phase === "scenes" ? t("smart.scenes.apply", { count: scenesFound }) : t(mode === "remove" ? "smart.silence.apply.remove" : "smart.silence.apply.split", { count: silence?.ranges.length ?? 0 })}
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** The clip as a bar with what was found on it (the same marks as on the timeline, which the sheet may cover on a phone). Seconds. */
function ClipMap({ start, end, cuts, quiet, label }: { start: number; end: number; cuts: number[]; quiet: { start: number; end: number }[]; label: string }) {
  const len = Math.max(1e-6, end - start);
  const pc = (s: number) => `${(Math.min(Math.max(s - start, 0), len) / len) * 100}%`;
  return (
    <div className="smart-map-wrap">
      <span className="smart-map-label">{label}</span>
      <div className="smart-map" data-testid="smart-map" aria-hidden="true">
        {quiet.map((q, k) => <span key={`q${k}`} className="smart-map-quiet" style={{ insetInlineStart: pc(q.start), inlineSize: `calc(${pc(q.end)} - ${pc(q.start)})` }} />)}
        {cuts.map((c, k) => <span key={`c${k}`} className="smart-map-cut" style={{ insetInlineStart: pc(c) }} />)}
      </div>
    </div>
  );
}
