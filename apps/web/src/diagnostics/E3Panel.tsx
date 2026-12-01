import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { runE3, type E3Phase, type E3Result } from "./e3";
import { E3_BARS, TIERS, guessTier, judge, type Tier } from "./e3project";

const fmt = (v: unknown): string => (typeof v !== "number" ? String(v ?? "-") : Number.isInteger(v) ? String(v) : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4));

/**
 * "Heavy-media check (E3)": runs tests/perf/e3.mjs's steps inside the app (`e3.ts`) and shows the numbers against the e3 bars, with a copyable
 * report line. `?e3=quick` (container smoke) runs a 1 min project of a small clip. Fails soft: an error is shown in words, the page stays.
 */
export default function E3Panel() {
  const { t } = useI18n();
  const quick = new URLSearchParams(location.search).get("e3") === "quick";
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [phase, setPhase] = useState<{ p: E3Phase; f: number }>({ p: "media", f: 0 });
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
    runE3({ quick, progress: (p, f) => setPhase({ p, f }), cancelled: () => stop.current })
      .then((r) => { setRes(r); setState("done"); })
      .catch((e: unknown) => { setErr(e instanceof Error ? e.message : String(e)); setState("error"); });
  }, [quick]);

  const copy = async () => {
    if (!res) return;
    try { await navigator.clipboard.writeText(res.report); setCopied("ok"); } catch { text.current?.focus(); text.current?.select(); setCopied("manual"); }
  };
  const overall = res ? E3_BARS.map((b) => judge(b, res.e3[b.key.slice(3)], tier)) : [];
  const failed = overall.filter((v) => v === "fail").length;

  return (
    <section aria-labelledby="diag-e3" className="diag-card" data-testid="e3">
      <h2 id="diag-e3">{t("diag.e3.heading")}</h2>
      <p className="diag-muted">{t("diag.e3.hint")}</p>
      <button className="diag-run" onClick={run} disabled={state === "running"} data-testid="e3-run">
        {t(state === "running" ? "diag.e3.running" : state === "idle" ? "diag.e3.run" : "diag.e3.runAgain")}
      </button>
      {state === "running" && (
        <div className="diag-progress" role="status" aria-live="polite">
          <span>{t(`diag.e3.phase.${phase.p}`)}</span>
          <progress max={1} value={phase.f} aria-label={t("diag.e3.progressLabel")} />
        </div>
      )}
      {state === "error" && <p role="alert" className="diag-bad" data-testid="e3-error">{t("diag.e3.error", { message: err })}</p>}
      {res && (
        <div data-testid="e3-result" data-failed={failed}>
          <p role="status"><strong>{failed ? t("diag.e3.verdict.fail", { n: failed }) : t("diag.e3.verdict.pass")}</strong></p>
          <label className="diag-muted">
            {t("diag.e3.tier")}{" "}
            <select value={tier} onChange={(e) => setTier(e.currentTarget.value as Tier)} data-testid="e3-tier">
              {TIERS.map((x) => <option key={x} value={x}>{t(`diag.e3.tier.${x}`)}</option>)}
            </select>
          </label>
          <dl className="diag-table" role="table" aria-label={t("diag.e3.heading")}>
            {E3_BARS.map((b, i) => {
              const v = res.e3[b.key.slice(3)];
              const budget = b.budgets[tier];
              const j = overall[i]!;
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
              <dd role="cell">{t("diag.e3.extra", { presented: fmt(res.e3.presented), dropped: fmt(res.e3.dropped), seek: fmt(res.e3.scrub_exact_p50_ms), seek95: fmt(res.e3.scrub_exact_p95_ms), underruns: fmt(res.e3.audio_underruns), ladder: String(res.e3.ladder) })}</dd>
            </div>
          </dl>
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
