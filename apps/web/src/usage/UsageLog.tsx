import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n";
import { saveFile } from "../export/deliver";
import { usageLog } from "./capture";
import { isMediaName, isWaitName, readable, summarizeAll, summarizeVisit, usageFileName, type UsageLine, type Visit } from "./usageLog";

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const mins = (m: number) => (m < 1 ? "<1" : String(Math.round(m)));

/** One line in plain words: "18:42:03 Tapped export go". */
function Line({ v, line }: { v: Visit; line: UsageLine }) {
  const { t } = useI18n();
  const [at, kind, name, n] = line;
  const words = kind === "freeze" ? t("usage.line.freeze", { seconds: ((n ?? 0) / 1000).toFixed(1) })
    : kind === "media" ? (isMediaName(name) ? t(`usage.media.${name}`, { count: n ?? 0 }) : t("usage.line.media", { name: readable(name) }))
    : kind === "ready" && name.startsWith("preview-") ? t("usage.line.picture", { seconds: ((n ?? 0) / 1000).toFixed(1), name: name.slice(8) })
    : kind === "ready" ? t("usage.line.ready", { seconds: ((n ?? 0) / 1000).toFixed(1), name: name || "?" })
    : kind === "wait" ? t(`usage.wait.${isWaitName(name) ? name : "other"}`, { seconds: ((n ?? 0) / 1000).toFixed(1) })
    : kind === "slow" ? t("usage.line.slow", { name: readable(name), seconds: ((n ?? 0) / 1000).toFixed(1) })
    : kind === "scroll" ? t("usage.line.scroll", { name: readable(name), screens: ((n ?? 0) / 100).toFixed(1) })
    : kind === "turns" ? t("usage.line.turns", { count: n ?? 0 })
    : kind === "zoom" ? t("usage.line.zoom", { name: readable(name), percent: n ?? 100 })
    : t(`usage.line.${kind}`, { name: kind === "key" ? name : readable(name) }) + (n && n > 1 && (kind === "tap" || kind === "key") ? ` ${t("usage.times", { n })}` : "");
  return <li className={kind === "error" || kind === "freeze" || kind === "slow" ? "diag-bad" : undefined}><time>{clock(v.start + at)}</time> {words}</li>;
}

function VisitRow({ v, testId }: { v: Visit; testId: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const s = summarizeVisit(v);
  const when = new Date(v.start).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <details className="usage-visit" data-testid={testId} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {t("usage.visit", { when, minutes: mins(s.minutes), app: v.app, device: t(`usage.form.${v.form}`), os: v.os })}
        <span className="diag-muted"> · {t("usage.visitCounts", { edits: s.edits, undos: s.undos, errors: s.errors, freezes: s.freezes })}</span>
      </summary>
      {/* Lines render only while open: a long visit has up to 2,000 of them. */}
      {open && <ol className="usage-lines">{v.lines.map((l, i) => <Line key={i} v={v} line={l} />)}</ol>}
      {open && v.dropped ? <p className="diag-muted">{t("usage.dropped", { n: v.dropped })}</p> : null}
    </details>
  );
}

/**
 * App menu > Privacy > Usage log (docs/features/usage-log.md): what it notes (it is always on and stays on this device), a one-line summary,
 * the whole log in plain words, and Save / Copy / Delete. Nothing here sends anything.
 */
export function UsageLog() {
  const { t } = useI18n();
  useSyncExternalStore(usageLog.subscribe, usageLog.version);
  const on = usageLog.enabled();
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<"" | "copied" | "manual" | "saved" | "save-failed">("");
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (status === "manual") { area.current?.focus(); area.current?.select(); } }, [status]);
  const visits = on ? usageLog.visits() : [];
  const sent = usageLog.sent();
  const sentLine = sent.ok && !Number.isNaN(Date.parse(sent.ok)) ? t("usage.sentOn", { when: new Date(sent.ok).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) }) : t("usage.notSent");
  const all = summarizeAll(visits);
  const text = () => JSON.stringify(usageLog.file());
  const copy = async () => { try { await navigator.clipboard.writeText(text()); setStatus("copied"); } catch { setStatus("manual"); } };
  const save = async () => {
    try {
      usageLog.flush();
      const r = await saveFile(new File([text()], usageFileName(), { type: "application/json" }));
      setStatus(r === "dismissed" ? "" : "saved");
    } catch { setStatus("save-failed"); }
  };
  const message = status === "copied" ? t("usage.copied") : status === "manual" ? t("usage.copyManual") : status === "saved" ? t("usage.saved") : status === "save-failed" ? t("usage.saveFailed") : "";
  return (
    <section className="usage-log" data-testid="privacy-usage" aria-labelledby="privacy-usage-title">
      <h3 id="privacy-usage-title">{t("usage.title")}</h3>
      <p className="diag-muted">{t("usage.intro")}</p>
      {/* Sent by default each time the person leaves (owner, 2026-12-31; ADR 0025); Stop sending is kept per device. */}
      {on && !usageLog.uploads() && (
        <div className="usage-agree" data-testid="usage-stopped">
          <p>{t("usage.stopped")}</p>
          <button type="button" className="export-secondary" data-testid="usage-start" onClick={() => usageLog.startUpload()}>{t("usage.start")}</button>
        </div>
      )}
      {on && usageLog.uploads() && (
        <div className="usage-agree" data-testid="usage-sending">
          <p data-testid="usage-sent">{sentLine}</p>
          <button type="button" className="export-secondary" data-testid="usage-stop" onClick={() => usageLog.stopUpload()}>{t("usage.stop")}</button>
        </div>
      )}
      {on && (
        <>
          <p role="status" data-testid="usage-summary">
            {visits.length === 0 ? t("usage.empty") : t("usage.summary", { visits: all.visits, minutes: mins(all.minutes), edits: all.edits, undos: all.undos, errors: all.errors, freezes: all.freezes })}
          </p>
          <div className="usage-actions">
            <button type="button" className="export-go" data-testid="usage-show" aria-expanded={show} onClick={() => setShow((s) => !s)} disabled={visits.length === 0}>{show ? t("usage.hide") : t("usage.show")}</button>
            <button type="button" className="export-secondary" data-testid="usage-save" onClick={() => void save()} disabled={visits.length === 0}>{t("usage.save")}</button>
            <button type="button" className="export-secondary" data-testid="usage-copy" onClick={() => void copy()} disabled={visits.length === 0}>{t("usage.copy")}</button>
            <button type="button" className="export-secondary export-danger" data-testid="usage-clear" onClick={() => { usageLog.clear(); setShow(false); setStatus(""); }} disabled={visits.length === 0}>{t("usage.clear")}</button>
          </div>
          <p className="crash-muted" role="status" data-testid="usage-status">{message}</p>
          {status === "manual" && <textarea ref={area} className="crash-report" readOnly value={text()} aria-label={t("usage.title")} />}
          {show && (
            <div className="usage-scroll" tabIndex={0} role="region" aria-label={t("usage.title")} data-testid="usage-visits">
              {visits.map((v, i) => <VisitRow key={v.id} v={v} testId={`usage-visit-${i}`} />)}
            </div>
          )}
        </>
      )}
    </section>
  );
}
