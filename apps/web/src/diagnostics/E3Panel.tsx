import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { runE3, type E3Phase, type E3Result } from "./e3";
import { E3_BARS, E3_EXIT, TIERS, guessTier, judge, judgeExit, type E3Source, type Tier } from "./e3project";

const fmt = (v: unknown): string => (typeof v !== "number" ? String(v ?? "-") : Number.isInteger(v) ? String(v) : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4));

/**
 * "Heavy-media check (E3)": runs tests/perf/e3.mjs's steps inside the app (`e3.ts`) and shows the numbers against the e3 bars, with a copyable
 * report line. It plays from the lighter copy (proxy, made or reused first), as E3 asks; "Also play the original file" adds a second run from the
 * original for comparison (proxy first in the report). The E3 exit line (0 dropped at 30 fps, edits <= 100 ms) is pass/fail on the laptop and
 * desktop tiers and information elsewhere. `?e3=quick` (container smoke) runs a 1 min project of a small clip. Fails soft: an error is shown in
 * words, the page stays.
 */
export default function E3Panel() {
  const { t } = useI18n();
  const quick = new URLSearchParams(location.search).get("e3") === "quick";
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [phase, setPhase] = useState<{ p: E3Phase; f: number; s?: E3Source }>({ p: "media", f: 0 });
  const [withOriginal, setWithOriginal] = useState(false);
  const [res, setRes] = useState<E3Result | null>(null);
  const [err, setErr] = useState("");
  const [tier, setTier] = useState<Tier>(() => guessTier(navigator.userAgent));
  const [copied, setCopied] = useState<"" | "ok" | "manual">("");
  const stop = useRef(false);
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => { stop.current = true; }, []);

  const run = useCallback(() => {
    stop.current = false;
    setState("running"); setRes(null); setErr(""); setCopied("");
    // Started inside the click: the preview's sound output must be created in the gesture.
    runE3({ quick, withOriginal, progress: (p, f, s) => setPhase({ p, f, s }), cancelled: () => stop.current })
      .then((r) => { setRes(r); setState("done"); })
      .catch((e: unknown) => { setErr(e instanceof Error ? e.message : String(e)); setState("error"); });
  }, [quick, withOriginal]);

  const copy = async () => {
    if (!res) return;
    try { await navigator.clipboard.writeText(res.report); setCopied("ok"); } catch { text.current?.focus(); text.current?.select(); setCopied("manual"); }
  };
  const runs: [E3Source, Record<string, number | string>][] = res ? [["proxy", res.e3], ...(res.original ? [["original", res.original] as [E3Source, Record<string, number | string>]] : [])] : [];
  const failedOf = (e3: Record<string, number | string>) => E3_BARS.filter((b) => judge(b, e3[b.key.slice(3)], tier) === "fail").length;

  return (
    <section aria-labelledby="diag-e3" className="diag-card" data-testid="e3">
      <h2 id="diag-e3">{t("diag.e3.heading")}</h2>
      <p className="diag-muted">{t("diag.e3.hint")}</p>
      <label className="diag-muted" style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
        <input type="checkbox" checked={withOriginal} disabled={state === "running"} onChange={(e) => setWithOriginal(e.currentTarget.checked)} data-testid="e3-original" style={{ width: 20, height: 20 }} />
        {t("diag.e3.withOriginal")}
      </label>
      <button className="diag-run" onClick={run} disabled={state === "running"} data-testid="e3-run">
        {t(state === "running" ? "diag.e3.running" : state === "idle" ? "diag.e3.run" : "diag.e3.runAgain")}
      </button>
      {state === "running" && (
        <div className="diag-progress" role="status" aria-live="polite">
          <span>{phase.p === "proxy" ? t("diag.e3.phase.proxy", { n: Math.min(99, Math.floor(phase.f * 100)) }) : t(`diag.e3.phase.${phase.p}`)}{phase.s === "original" ? ` ${t("diag.e3.phase.fromOriginal")}` : ""}</span>
          <progress max={1} value={phase.f} aria-label={t("diag.e3.progressLabel")} />
        </div>
      )}
      {state === "error" && <p role="alert" className="diag-bad" data-testid="e3-error">{t("diag.e3.error", { message: err })}</p>}
      {res && (
        <div data-testid="e3-result" data-failed={failedOf(res.e3)}>
          <label className="diag-muted">
            {t("diag.e3.tier")}{" "}
            <select value={tier} onChange={(e) => setTier(e.currentTarget.value as Tier)} data-testid="e3-tier">
              {TIERS.map((x) => <option key={x} value={x}>{t(`diag.e3.tier.${x}`)}</option>)}
            </select>
          </label>
          {runs.map(([source, e3]) => {
            const exit = judgeExit(e3, tier);
            const failed = failedOf(e3);
            return (
              <section key={source} data-testid={`e3-run-${source}`} data-exit={exit.verdict} aria-label={t(`diag.e3.source.${source}`)}>
                <h3>{t(`diag.e3.source.${source}`)}</h3>
                {source === "proxy" && <p className="diag-muted">{t("diag.e3.proxyTime", { s: fmt(Number(e3.t_proxy_ms) / 1000) })}</p>}
                <p role="status" data-testid="e3-exit" data-tone={exit.verdict === "pass" ? "good" : exit.verdict === "fail" ? "bad" : undefined}>
                  <strong>{t(`diag.e3.exit.${exit.verdict}`)}</strong>{" "}
                  {t("diag.e3.exit.detail", { dropped: fmt(e3.dropped), fps: E3_EXIT.fps, lat: fmt(e3.op_latency_p95_ms), max: E3_EXIT.maxOpLatencyMs, framesOk: t(exit.frames ? "diag.e3.pass" : "diag.e3.fail"), latOk: t(exit.latency ? "diag.e3.pass" : "diag.e3.fail") })}
                  {exit.verdict === "info" && <> {t(source === "proxy" ? "diag.e3.exit.infoTier" : "diag.e3.exit.infoOriginal")}</>}
                </p>
                <p className="diag-muted">{failed ? t("diag.e3.verdict.fail", { n: failed }) : t("diag.e3.verdict.pass")}</p>
                <dl className="diag-table" role="table" aria-label={t(`diag.e3.source.${source}`)}>
                  {E3_BARS.map((b) => {
                    const v = e3[b.key.slice(3)];
                    const budget = b.budgets[tier];
                    const j = judge(b, v, tier);
                    return (
                      <div className="diag-row" role="row" key={b.key} data-verdict={j}>
                        <dt role="rowheader">{t(`diag.e3.m.${b.key.slice(3)}`)}</dt>
                        <dd role="cell" data-tone={j === "pass" ? "good" : j === "fail" ? "bad" : undefined}>
                          {fmt(v)} {b.unit}
                          {budget !== null && <> · {t(j === "pass" ? "diag.e3.pass" : "diag.e3.fail")} ({b.better === "lower" ? "≤" : "≥"} {budget} {b.unit})</>}
                        </dd>
                      </div>
                    );
                  })}
                  <div className="diag-row" role="row">
                    <dt role="rowheader">{t("diag.e3.m.extra")}</dt>
                    <dd role="cell">{t("diag.e3.extra", { presented: fmt(e3.presented), dropped: fmt(e3.dropped), seek: fmt(e3.scrub_exact_p50_ms), seek95: fmt(e3.scrub_exact_p95_ms), underruns: fmt(e3.audio_underruns), ladder: String(e3.ladder) })}</dd>
                  </div>
                </dl>
              </section>
            );
          })}
          <p className="diag-muted">{t("diag.e3.memoryNote")}</p>
          <div className="diag-copy">
            <button className="diag-run" onClick={() => void copy()} data-testid="e3-copy">{t("diag.copy")}</button>
            <p role="status" className="diag-muted">{t(copied === "ok" ? "diag.copy.ok" : copied === "manual" ? "diag.copy.manual" : "diag.e3.copyIdle")}</p>
            <label className="sr-only" htmlFor="e3-text">{t("diag.copy.textLabel")}</label>
            <textarea id="e3-text" ref={text} readOnly value={res.report} rows={4} onFocus={(e) => e.currentTarget.select()} data-testid="e3-report" />
          </div>
        </div>
      )}
    </section>
  );
}
