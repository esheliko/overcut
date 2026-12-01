import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { saveFile } from "../export/deliver";
import { reportFileName } from "./crash";

/**
 * "Copy crash report" and "Save crash report" (T3-04), with the "Include file names" tick (off by default). Used on the crash screen, in the
 * export failure details (R-08) and in App menu > Privacy. `build(includeFileNames)` makes the text; nothing is ever sent: the clipboard and a
 * local file are the only places it goes. When the clipboard is blocked the text is shown selected for manual copy.
 */
export function ReportActions({ build, testId = "crash", names = true, canSave = true }: { build(includeFileNames: boolean): string; testId?: string; names?: boolean; canSave?: boolean }) {
  const { t } = useI18n();
  const [withNames, setWithNames] = useState(false);
  const [status, setStatus] = useState<"" | "copied" | "manual" | "saved" | "save-failed">("");
  const area = useRef<HTMLTextAreaElement>(null);
  const text = () => build(withNames);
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
