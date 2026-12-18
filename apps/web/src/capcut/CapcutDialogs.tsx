/**
 * Importing a CapCut project (ADR 0024, `docs/features/capcut-import.md`): the dialog that says where CapCut keeps projects and picks one, and the
 * report shown once the imported project is open (what came across, what is a close match, what was left out, then "Choose files").
 */
import type { CapcutReport } from "@app/engine-client";
import { useMemo } from "react";
import { useI18n } from "../i18n";
import { Modal } from "../ProjectDialogs";
import { canPickFolder } from "./pick";
import { reportWords } from "./words";
import "./capcut.css";

export function CapcutPickDialog({ busy, error, onPick, onClose }: { busy: boolean; error: string | null; onPick(folder: boolean): void; onClose(): void }) {
  const { t } = useI18n();
  const folder = useMemo(canPickFolder, []);
  return (
    <Modal title={t("capcut.title")} titleId="capcut-title" testId="capcut-dialog" onClose={onClose}>
      <p className="export-note">{t("capcut.intro")}</p>
      <div className="capcut-where">
        <p>{t("capcut.where")}</p>
        <ul>
          <li><strong>{t("capcut.where.windowsLabel")}</strong> <code dir="ltr">{t("capcut.where.windowsPath")}</code></li>
          <li><strong>{t("capcut.where.macLabel")}</strong> <code dir="ltr">{t("capcut.where.macPath")}</code></li>
        </ul>
        <p className="export-note">{t("capcut.where.each")}</p>
      </div>
      <p className="export-note">{t("capcut.phone")}</p>
      {error && <p className="capcut-error" role="alert" data-testid="capcut-error">{error}</p>}
      {busy && <p className="export-note" role="status">{t("capcut.reading")}</p>}
      <div className="export-actions">
        {folder && <button className="export-go" onClick={() => onPick(true)} disabled={busy} data-testid="capcut-pick-folder">{t("capcut.pickFolder")}</button>}
        <button className={folder ? "export-secondary" : "export-go"} onClick={() => onPick(false)} disabled={busy} title={t("capcut.pickFile.hint")} data-testid="capcut-pick-file">{t("capcut.pickFile")}</button>
      </div>
    </Modal>
  );
}

/** `missing`: how many of the project's files are not on this device right now (the desktop app finds them where CapCut had them). */
export function CapcutReportDialog({ report, missing, onChoose, onClose }: { report: CapcutReport; missing: number; onChoose(): void; onClose(): void }) {
  const { t, locale } = useI18n();
  const words = useMemo(() => {
    const fmt = new Intl.ListFormat(locale, { style: "long", type: "conjunction" });
    return reportWords(report, t, (parts) => fmt.format(parts));
  }, [report, t, locale]);
  return (
    <Modal title={t("capcut.done.title")} titleId="capcut-done-title" testId="capcut-report" onClose={onClose}>
      <p data-testid="capcut-brought">{t("capcut.done.brought", { list: words.brought })}</p>
      {words.close.length > 0 && (
        <section className="capcut-section">
          <h3>{t("capcut.done.close")}</h3>
          <ul data-testid="capcut-close">{words.close.map((w) => <li key={w}>{w}</li>)}</ul>
        </section>
      )}
      {words.left.length > 0 && (
        <section className="capcut-section">
          <h3>{t("capcut.done.left")}</h3>
          <ul data-testid="capcut-left">{words.left.map((w) => <li key={w}>{w}</li>)}</ul>
        </section>
      )}
      {missing > 0 && <p data-testid="capcut-files">{t("capcut.done.files", { count: missing })}</p>}
      {words.library > 0 && <p className="export-note">{t("capcut.done.library", { count: words.library })}</p>}
      <div className="export-actions">
        <button className="export-secondary" onClick={onClose} data-testid="capcut-later">{t(missing > 0 ? "capcut.done.later" : "capcut.done.ok")}</button>
        {missing > 0 && <button className="export-go" onClick={onChoose} data-testid="capcut-choose">{t("capcut.done.choose")}</button>}
      </div>
    </Modal>
  );
}
