import { useEffect, useRef, useState } from "react";
import type { Capabilities } from "@app/engine-client";
import { useI18n } from "../i18n";
import { saveFile } from "../export/deliver";
import { reportCaps, reportFileName } from "./crash";
import { canSendReports, sendReport } from "./send";

type Build = (includeFileNames: boolean, caps: Capabilities | null) => string;

/**
 * "Send report" (ADR 0019): one tap sends the redacted report to the developer (`send.ts`); nothing is sent without it. The device's GPU and
 * codec support are asked for only now. `note`: an optional "what were you doing" line. Web only (the desktop app has no endpoint).
 */
export function SendReport({ build, testId, note = false, compact = false }: { build(caps: Capabilities | null): string | null; testId: string; note?: boolean; compact?: boolean }) {
  const { t } = useI18n();
  const [state, setState] = useState<"" | "sending" | "sent" | "offline" | "failed">("");
  const [issue, setIssue] = useState<number | null>(null);
  const [said, setSaid] = useState("");
  if (!canSendReports()) return null;
  const send = async () => {
    setState("sending");
    const text = build(await reportCaps());
    if (text === null) { setState("failed"); return; }
    const r = await sendReport(text, said);
    if (r.ok) { setIssue(r.issue); setState("sent"); } else setState(r.reason === "offline" ? "offline" : "failed");
  };
  const message = state === "sending" ? t("report.sending") : state === "sent" ? (issue === null ? t("report.sent") : t("report.sentRef", { n: issue })) : state === "offline" ? t("report.offline") : state === "failed" ? t("report.failed") : "";
  return (
    <div className={compact ? "report-send compact" : "report-send"} data-testid={`${testId}-send-box`}>
      {note && state !== "sent" && (
        <input type="text" className="report-note" maxLength={300} value={said} onChange={(e) => setSaid(e.target.value)} placeholder={t("report.notePlaceholder")} aria-label={t("report.noteLabel")} data-testid={`${testId}-note`} />
      )}
      {state !== "sent" && (
        <button type="button" className={compact ? "bin-link" : "primary"} data-testid={`${testId}-send`} disabled={state === "sending"} onClick={() => void send()}>{t("report.send")}</button>
      )}
      <span className="crash-muted" role="status" data-testid={`${testId}-sent`}>{message}</span>
    </div>
  );
}

/**
 * "Send report", "Copy crash report" and "Save crash report" (T3-04), with the "Include file names" tick (off by default). Used on the crash
 * screen, in the export failure details (R-08) and in App menu > Privacy. `build(includeFileNames, caps)` makes the text. Copy and Save stay on
 * the device; Send posts it (only on a tap). When the clipboard is blocked the text is shown selected for manual copy.
 */
export function ReportActions({ build: make, testId = "crash", names = true, canSave = true }: { build: Build; testId?: string; names?: boolean; canSave?: boolean }) {
  const { t } = useI18n();
  const [withNames, setWithNames] = useState(false);
  const [status, setStatus] = useState<"" | "copied" | "manual" | "saved" | "save-failed">("");
  const area = useRef<HTMLTextAreaElement>(null);
  const text = () => make(withNames, null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); setStatus("copied"); } catch { setStatus("manual"); }
  };
  const save = async () => {
    try {
      const r = await saveFile(new File([text()], reportFileName(), { type: "application/json" }));
      setStatus(r === "dismissed" ? "" : "saved");
    } catch { setStatus("save-failed"); }
  };
  useEffect(() => { if (status === "manual") { area.current?.focus(); area.current?.select(); } }, [status]);
  const message = status === "copied" ? t("crash.copied") : status === "manual" ? t("crash.copyManual") : status === "saved" ? t("crash.saved") : status === "save-failed" ? t("crash.saveFailed") : "";
  return (
    <div data-testid={`${testId}-report`}>
      <SendReport build={(caps) => make(withNames, caps)} testId={testId} note />
      {names && (
        <label className="crash-muted" style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
          <input type="checkbox" checked={withNames} onChange={(e) => { setWithNames(e.target.checked); setStatus(""); }} data-testid={`${testId}-names`} />
          {t("crash.includeNames")}
        </label>
      )}
      <div className="crash-actions">
        <button type="button" data-testid={`${testId}-copy`} onClick={() => void copy()}>{t("crash.copy")}</button>
        {canSave && <button type="button" data-testid={`${testId}-save`} onClick={() => void save()}>{t("crash.save")}</button>}
      </div>
      <p className="crash-muted" role="status" data-testid={`${testId}-copied`}>{message}</p>
      {status === "manual" && <textarea ref={area} className="crash-report" readOnly value={text()} aria-label={t("crash.report")} />}
    </div>
  );
}
