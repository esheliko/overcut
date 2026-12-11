import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { FX_BAR, fxReport, judgeGold, judgePerf, worstScene, type GoldRun, type PerfRun } from "./fxCheck";
import "./cap.css";
import { goldRun, loadGoldens, perfRun } from "./fxRun";

type State =
  | { kind: "idle" }
  | { kind: "running"; step: "perf" | "masks" | "gold"; f: number }
  | { kind: "error"; message: string }
  | { kind: "done"; perf: PerfRun; masked: PerfRun; golds: GoldRun[]; report: string };

/** Test hook (`?e2e`): a short perf run for CI, and the last result. */
interface FxHook { seconds: number; /** CI: headless SwiftShader fails the app's WebGPU self-test with a panic, so CI plays on WebGL2. */ backend: "auto" | "webgl2"; last: { perf: PerfRun; masked: PerfRun; golds: GoldRun[]; report: string } | null }
const hook: FxHook | null = new URLSearchParams(location.search).has("e2e") ? { seconds: 2, backend: "webgl2", last: null } : null;
if (hook) (window as unknown as { __overcutFxCheck: FxHook }).__overcutFxCheck = hook;

/**
 * "Effects check" on /diagnostics (M4 lane G, docs/features/effects-check.md): PERF (1080p, four stacked effects, 10 s, fps / p95 frame time / dropped
 * frames against 60 fps, or 30 on a phone) and GOLD (every built-in golden scene on this GPU against the shared PNGs, max 2/255) with a copyable
 * plain-text report. It runs on whatever GPU the browser gives the page; CI (SwiftShader) only checks that it completes.
 */
export default function FxCheck({ app }: { app: { name: string; version: string } }) {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ kind: "idle" });
  const [copied, setCopied] = useState<"" | "ok" | "manual">("");
  const ctl = useRef<AbortController | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  // The engine's name and version arrive after the page opens; a run started before that must still report them, so read the latest at the end.
  const appNow = useRef(app);
  useEffect(() => { appNow.current = app; }, [app]);
  useEffect(() => () => ctl.current?.abort(), []);

  const start = async () => {
    ctl.current?.abort();
    const abort = (ctl.current = new AbortController());
    const live = () => ctl.current === abort;
    setCopied("");
    setState({ kind: "running", step: "perf", f: 0 });
    try {
      const perf = await perfRun(host.current!, hook?.seconds ?? 10, abort.signal, (f) => live() && setState({ kind: "running", step: "perf", f }), hook?.backend);
      if (!live()) return;
      setState({ kind: "running", step: "masks", f: 0 });
      const masked = await perfRun(host.current!, hook ? hook.seconds : 5, abort.signal, (f) => live() && setState({ kind: "running", step: "masks", f }), hook?.backend, true);
      if (!live()) return;
      setState({ kind: "running", step: "gold", f: 0 });
      const g = await loadGoldens();
      const golds: GoldRun[] = [];
      for (const b of ["webgpu", "webgl2"] as const) {
        golds.push(await goldRun(b, g, t("diag.fx.noWebgpu")));
        if (!live()) return;
      }
      const d = { ua: navigator.userAgent, cores: navigator.hardwareConcurrency || null, webgpu: "gpu" in navigator };
      const report = fxReport(perf, golds, d, appNow.current, masked);
      if (hook) hook.last = { perf, masked, golds, report };
      setState({ kind: "done", perf, masked, golds, report });
    } catch (e) {
      if (!live()) return;
      const why = e instanceof Error ? e.message : String(e);
      setState({ kind: "error", message: e instanceof DOMException && e.name === "AbortError" ? t("diag.fx.cancelled") : t("diag.fx.error", { why }) });
    } finally {
      if (live()) ctl.current = null;
    }
  };

  const copy = async () => {
    if (state.kind !== "done") return;
    try { await navigator.clipboard.writeText(state.report); setCopied("ok"); } catch { text.current?.focus(); text.current?.select(); setCopied("manual"); }
  };

  const running = state.kind === "running";
  const tone = (v: "pass" | "fail" | "skip") => (v === "pass" ? "good" : v === "fail" ? "bad" : undefined);
  return (
    <section aria-labelledby="diag-fx" className="diag-card" data-testid="fx">
      <h2 id="diag-fx">{t("diag.fx.heading")}</h2>
      <p className="diag-muted">{t("diag.fx.hint", { laptop: FX_BAR.laptopFps, phone: FX_BAR.phoneFps, tol: FX_BAR.tolerance })}</p>
      <div className="diag-actions">
        <button className="diag-run" onClick={() => void start()} disabled={running} data-testid="fx-run">
          {t(running ? "diag.fx.running" : state.kind === "done" ? "diag.fx.runAgain" : "diag.fx.run")}
        </button>
      </div>
      <div ref={host} data-testid="fx-canvas" />
      {state.kind === "running" && (
        <div className="diag-progress" role="status" aria-live="polite" data-testid="fx-progress">
          <span>{t(`diag.fx.step.${state.step}`)}</span>
          <progress max={1} value={state.step === "gold" ? undefined : state.f} aria-label={t("diag.fx.heading")} />
          <button className="diag-run diag-secondary" onClick={() => ctl.current?.abort()} data-testid="fx-cancel">{t("diag.fx.cancel")}</button>
        </div>
      )}
      {state.kind === "error" && <p role="alert" className="diag-bad" data-testid="fx-error">{state.message}</p>}
      {state.kind === "done" && (
        <div data-testid="fx-result">
          <dl className="diag-table" role="table" aria-label={t("diag.fx.heading")}>
            <div className="diag-row" role="row">
              <dt role="rowheader">{t("diag.fx.perf")}</dt>
              <dd role="cell" data-tone={tone(judgePerf(state.perf))} data-testid="fx-perf" data-verdict={judgePerf(state.perf)}>
                <strong>{t(`diag.fx.${judgePerf(state.perf)}`)}</strong> · {t("diag.fx.perfLine", { fps: state.perf.fps, bar: state.perf.targetFps, p95: state.perf.p95, dropped: state.perf.dropped, frames: state.perf.frames })}
                {" · "}{state.perf.backend} · {state.perf.adapter || t("diag.fx.unknownGpu")}
              </dd>
            </div>
            <div className="diag-row" role="row">
              <dt role="rowheader">{t("diag.fx.masks")}</dt>
              <dd role="cell" data-tone={tone(judgePerf(state.masked))} data-testid="fx-masks" data-verdict={judgePerf(state.masked)}>
                <strong>{t(`diag.fx.${judgePerf(state.masked)}`)}</strong> · {t("diag.fx.perfLine", { fps: state.masked.fps, bar: state.masked.targetFps, p95: state.masked.p95, dropped: state.masked.dropped, frames: state.masked.frames })}
              </dd>
            </div>
            {state.golds.map((g) => {
              const w = worstScene(g);
              return (
                <div className="diag-row" role="row" key={g.backend}>
                  <dt role="rowheader">{t("diag.fx.gold", { backend: g.backend })}</dt>
                  <dd role="cell" data-tone={tone(judgeGold(g))} data-testid={`fx-gold-${g.backend}`} data-verdict={judgeGold(g)}>
                    <strong>{t(`diag.fx.${judgeGold(g)}`)}</strong> · {g.skipped ?? g.error ?? t("diag.fx.goldLine", { n: g.scenes.length, worst: w ? `${w.name} ${w.max}` : "-", tol: FX_BAR.tolerance })}
                    {!g.error && !g.skipped && <> · {g.adapter || t("diag.fx.unknownGpu")}</>}
                  </dd>
                </div>
              );
            })}
          </dl>
          <div className="diag-copy">
            <button className="diag-run" onClick={() => void copy()} data-testid="fx-copy">{t("diag.copy")}</button>
            <p role="status" className="diag-muted">{t(copied === "ok" ? "diag.copy.ok" : copied === "manual" ? "diag.copy.manual" : "diag.fx.copyIdle")}</p>
            <label className="sr-only" htmlFor="fx-text">{t("diag.copy.textLabel")}</label>
            <textarea id="fx-text" ref={text} readOnly value={state.report} rows={6} onFocus={(e) => e.currentTarget.select()} data-testid="fx-report" />
          </div>
        </div>
      )}
    </section>
  );
}
