import { useState } from "react";
import { useI18n } from "../i18n";
import { buildCrashReport, clearKept, keepEnabled, keptReports, setKeepEnabled } from "../errorScreen/crash";
import { ReportActions } from "../errorScreen/ReportActions";

/**
 * Crash reports in App menu > Privacy (T3-04): local only. "Keep crash reports on this device" (off by default), the kept reports with Save and Copy,
 * and a report of this session for a problem that did not crash the app. Kept reports never leave the device; "Send report" posts one only on a tap.
 */
export function CrashReports() {
  const { t } = useI18n();
  const [keep, setKeep] = useState(keepEnabled);
  const [kept, setKept] = useState(keptReports);
  const toggle = (on: boolean) => { setKeepEnabled(on); setKeep(keepEnabled()); setKept(keptReports()); };
  return (
    <section data-testid="privacy-crash" aria-labelledby="privacy-crash-title">
      <h3 id="privacy-crash-title">{t("crash.privacy.title")}</h3>
      <p className="diag-muted" data-testid="privacy-crash-local">{t("crash.privacy.local")}</p>
      <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
        <input type="checkbox" checked={keep} onChange={(e) => toggle(e.target.checked)} data-testid="privacy-keep-crash" />
        {t("crash.keep")}
      </label>
      {kept.length > 0 && (
        <ul data-testid="kept-crash-list" style={{ listStyle: "none", padding: 0 }}>
          {kept.map((r, i) => (
            <li key={r.at + String(i)}>
              <p className="diag-muted">{t("crash.kept.item", { time: new Date(r.at).toLocaleString(), message: r.message })}</p>
              <ReportActions build={() => r.text} names={false} testId={`kept-crash-${i}`} />
            </li>
          ))}
        </ul>
      )}
      {kept.length > 0 && <button type="button" style={{ minHeight: 44 }} data-testid="kept-crash-clear" onClick={() => { clearKept(); setKept(keptReports()); }}>{t("crash.kept.clear")}</button>}
      <p className="diag-muted">{t("crash.session")}</p>
      <ReportActions build={(names, caps) => buildCrashReport({ source: "privacy", error: "no crash: report of this session" }, caps, { includeFileNames: names })} testId="privacy-report" />
    </section>
  );
}
