import { useEffect, useRef, useState } from "react";
import { setModelStore, urlModelStore, type ModelEntry, type SpeechPhase } from "@app/engine-client";
import { useI18n } from "../i18n";
import { openModels } from "../models/manager";
import { ModelsHost } from "../models/ModelsHost";
import { CAP, PUBLISHED_WER, capReport, clipUrl, judgeCap, type CapClip, type CapDevice, type CapRun } from "./cap";
import "./cap.css";
import { CapError, fetchClip, loadClips, readyModel, runCap, sha256, type CapClips } from "./capRun";

/** The 10 min clip (cap-clips.json `full`), named here so the link needs no JSON load. */
const FULL_FILE = "librispeech-10min.m4a";
const FULL_MB = "3.8";
const n1 = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));

type Phase = { p: "model" | "download" | "audio" | "load" | "speech"; f: number };
type State =
  | { kind: "idle" }
  | { kind: "running"; phase: Phase }
  | { kind: "missing"; model: ModelEntry }
  | { kind: "error"; message: string }
  | { kind: "done"; run: CapRun; report: string };

/** Test hook (`?e2e`): point the check at a model folder served over HTTP (smoke `cap-check.spec.ts`), and read the last run. */
interface CapHook { useModelsAt(base: string): void; last: (CapRun & { text: string }) | null }
const hook: CapHook | null = new URLSearchParams(location.search).has("e2e") ? { useModelsAt: (b) => setModelStore(urlModelStore(b)), last: null } : null;
if (hook) (window as unknown as { __overcutCapCheck: CapHook }).__overcutCapCheck = hook;

function device(): CapDevice {
  return {
    ua: navigator.userAgent,
    cores: navigator.hardwareConcurrency || null,
    memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    webgpu: "gpu" in navigator,
  };
}

/**
 * "Captions check (CAP)" on /diagnostics (M3 T1-11, docs/features/diagnostics.md): auto captions on the 10 min LibriSpeech clip (fetched on click,
 * SHA-256 checked, in the network log; or a file the person picks) with the installed model, timed and scored against the reference; pass/fail
 * against the CAP bar and a copyable report line. A missing model offers AI models at its entry. A picked file is matched to a known clip by
 * SHA-256 (the 60 s CI clip is how the smoke runs it); any other file is timed but not scored.
 */
export default function CaptionsCheck({ app }: { app: { name: string; version: string } }) {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ kind: "idle" });
  const [copied, setCopied] = useState<"" | "ok" | "manual">("");
  const ctl = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => ctl.current?.abort(), []);

  const start = async (picked: File | null) => {
    ctl.current?.abort();
    const abort = (ctl.current = new AbortController());
    const phase = (p: Phase["p"], f = 0) => { if (ctl.current === abort) setState({ kind: "running", phase: { p, f } }); };
    setCopied("");
    phase("model");
    try {
      const model = await readyModel();
      const clips: CapClips = await loadClips();
      let file: File, kind: CapRun["clip"], clip: CapClip | null;
      if (picked) {
        const sum = await sha256(picked);
        clip = sum === clips.full.sha256 ? clips.full : sum === clips.ci.sha256 ? clips.ci : null;
        kind = clip === clips.full ? "full" : clip === clips.ci ? "ci" : "own";
        file = picked;
      } else {
        clip = clips.full;
        kind = "full";
        phase("download");
        file = await fetchClip(clip, abort.signal, (f) => phase("download", f));
      }
      const run = await runCap(file, kind, clip, model, { signal: abort.signal, onProgress: (p: SpeechPhase, f) => phase(p === "model" ? "load" : p, f) });
      if (hook) hook.last = run;
      if (ctl.current === abort) setState({ kind: "done", run, report: capReport(run, device(), app) });
    } catch (e) {
      if (ctl.current !== abort) return;
      if (e instanceof CapError && e.code === "model_missing" && e.model) {
        setState({ kind: "missing", model: e.model });
        openModels(e.model.id);
        return;
      }
      const why = e instanceof Error ? e.message : String(e);
      const code = e instanceof CapError ? e.code : "failed";
      setState({ kind: "error", message: code === "cancelled" ? t("diag.cap.cancelled") : t(`diag.cap.error.${code === "model_missing" ? "failed" : code}`, { why }) });
    } finally {
      if (ctl.current === abort) ctl.current = null;
    }
  };

  const copy = async () => {
    if (state.kind !== "done") return;
    try { await navigator.clipboard.writeText(state.report); setCopied("ok"); } catch { text.current?.focus(); text.current?.select(); setCopied("manual"); }
  };

  const running = state.kind === "running";
  const d = device();
  const tone = (j: string) => (j === "pass" ? "good" : j === "fail" ? "bad" : undefined);
  return (
    <section aria-labelledby="diag-cap" className="diag-card" data-testid="cap">
      <h2 id="diag-cap">{t("diag.cap.heading")}</h2>
      <p className="diag-muted">{t("diag.cap.hint")}</p>
      <div className="diag-actions">
        <button className="diag-run" onClick={() => void start(null)} disabled={running} data-testid="cap-run">
          {t(running ? "diag.cap.running" : state.kind === "done" ? "diag.cap.runAgain" : "diag.cap.run")}
        </button>
        <button className="diag-run diag-secondary" onClick={() => picker.current?.click()} disabled={running} data-testid="cap-pick">{t("diag.cap.pick")}</button>
        <input ref={picker} type="file" accept="audio/*,video/*,.webm,.wav,.mp3" hidden data-testid="cap-file"
          onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void start(f); }} />
      </div>
      <p className="cap-link"><a href={clipUrl({ file: FULL_FILE })} rel="noreferrer" target="_blank" data-testid="cap-link">{t("diag.cap.getClip", { mb: FULL_MB })}</a></p>
      {running && (
        <div className="diag-progress" role="status" aria-live="polite" data-testid="cap-progress">
          <span>{t(`diag.cap.phase.${state.phase.p}`, { pct: String(Math.min(99, Math.floor(state.phase.f * 100))) })}</span>
          <progress max={1} value={state.phase.p === "load" || state.phase.p === "model" ? undefined : state.phase.f} aria-label={t("diag.cap.heading")} />
          <button className="diag-run diag-secondary" onClick={() => ctl.current?.abort()} data-testid="cap-cancel">{t("diag.cap.cancel")}</button>
        </div>
      )}
      {state.kind === "missing" && (
        <div role="alert" data-testid="cap-missing">
          <p>{t("diag.cap.missing", { name: state.model.name })}</p>
          <button className="diag-run" onClick={() => openModels(state.model.id)} data-testid="cap-models">{t("diag.cap.openModels")}</button>
        </div>
      )}
      {state.kind === "error" && (
        <p role="alert" className="diag-bad" data-testid="cap-error">{state.message}</p>
      )}
      {state.kind === "done" && <Result run={state.run} t={t} tone={tone} d={d} />}
      {state.kind === "done" && (
        <div className="diag-copy">
          <button className="diag-run" onClick={() => void copy()} data-testid="cap-copy">{t("diag.copy")}</button>
          <p role="status" className="diag-muted">{t(copied === "ok" ? "diag.copy.ok" : copied === "manual" ? "diag.copy.manual" : "diag.cap.copyIdle")}</p>
          <label className="sr-only" htmlFor="cap-text">{t("diag.copy.textLabel")}</label>
          <textarea id="cap-text" ref={text} readOnly value={state.report} rows={4} onFocus={(e) => e.currentTarget.select()} data-testid="cap-report" />
        </div>
      )}
      <ModelsHost />
    </section>
  );
}

function Result({ run, t, tone, d }: { run: CapRun; t: ReturnType<typeof useI18n>["t"]; tone(j: string): "good" | "bad" | undefined; d: CapDevice }) {
  const v = judgeCap(run);
  const published = PUBLISHED_WER[run.model];
  return (
    <div data-testid="cap-result" data-verdict={v.verdict} data-wer={run.werPct ?? ""}>
      <p role="status" data-testid="cap-verdict" data-tone={tone(v.verdict)}><strong>{t(`diag.cap.verdict.${v.verdict}`)}</strong></p>
      <dl className="diag-table" role="table" aria-label={t("diag.cap.heading")}>
        <div className="diag-row" role="row">
          <dt role="rowheader">{t("diag.cap.m.wall")}</dt>
          <dd role="cell" data-tone={tone(v.time)}>
            {t("diag.cap.wall", { s: n1(run.wallSeconds), audio: n1(run.audioSeconds), load: n1(run.loadSeconds), speech: n1(run.speechSeconds) })}
            {v.time !== "none" && <> · {t(`diag.cap.${v.time}`)} ({t("diag.cap.wallBar", { max: CAP.maxWallSeconds })})</>}
          </dd>
        </div>
        <div className="diag-row" role="row">
          <dt role="rowheader">{t("diag.cap.m.rtf")}</dt>
          <dd role="cell">{run.rtf.toFixed(3)}</dd>
        </div>
        <div className="diag-row" role="row">
          <dt role="rowheader">{t("diag.cap.m.wer")}</dt>
          <dd role="cell" data-tone={tone(v.wer)} data-testid="cap-wer">
            {run.werPct === null ? t("diag.cap.werNone") : t("diag.cap.wer", { pct: run.werPct.toFixed(2), words: String(run.refWords) })}
            {v.wer !== "none" && <> · {t(`diag.cap.${v.wer}`)} ({t("diag.cap.werBar", { bar: String(v.werBar), published: String(published) })})</>}
          </dd>
        </div>
        <div className="diag-row" role="row"><dt role="rowheader">{t("diag.cap.m.model")}</dt><dd role="cell">{run.model}</dd></div>
        <div className="diag-row" role="row">
          <dt role="rowheader">{t("diag.cap.m.runtime")}</dt>
          <dd role="cell">{t("diag.cap.runtime", { backend: run.backend, threads: String(run.threads), gpu: d.webgpu ? t("diag.cap.gpuNote") : "" })}</dd>
        </div>
        <div className="diag-row" role="row">
          <dt role="rowheader">{t("diag.cap.m.device")}</dt>
          <dd role="cell">{t("diag.cap.device", { cores: String(d.cores ?? "?"), mem: d.memoryGb ? t("diag.memory", { gb: d.memoryGb }) : t("diag.notShared"), ua: d.ua })}</dd>
        </div>
      </dl>
    </div>
  );
}
