import { useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { applyUpdate, exportRunning, flushSaves } from "./apply";
import { updateStore } from "./state";
import "./update.css";

/**
 * One calm line at the bottom of the screen when a new version is waiting. Never reloads or installs by itself, never covers an export or
 * an edit. Reload (web and Android app): saves, then switches to the new version. Install (Android app, a new Android part): saves, then
 * opens Android's installer; Android asks its own question first.
 */
export function UpdateNotice() {
  const { t } = useI18n();
  const pending = useSyncExternalStore(updateStore.subscribe, updateStore.pending, () => null);
  const [note, setNote] = useState<"busy" | "failed" | null>(null);
  // "Later" hides the line until something changes (a new step of the install, or another version); the app uses a staged copy at the
  // next start anyway, so the line never has to block the bottom tools.
  const [later, setLater] = useState<string | null>(null);
  if (!pending) return null;
  const key = pending.kind === "install" ? `install-${pending.phase}` : "reload";
  if (later === key) return null;
  const dismiss = <button type="button" className="update-later" data-testid="update-later" aria-label={t("update.later")} title={t("update.later")} onClick={() => setLater(key)}><Icon name="close" size={20} /></button>;
  if (pending.kind === "install") {
    const install = async () => {
      setNote(null);
      const r = await applyUpdate({ exporting: exportRunning, flush: () => flushSaves(), activate: async () => pending.install(), reload: () => undefined });
      if (r === "busy" || r === "failed") setNote(r);
    };
    const busy = pending.phase === "downloading";
    const text = note === "busy" ? t("update.installBusy")
      : busy ? t("update.downloading", { percent: Math.round(pending.progress * 100) })
      : pending.phase === "allow" ? t("update.allow")
      : pending.phase === "failed" || note === "failed" ? t("update.installFailed")
      : t("update.installReady");
    return (
      <div className="update-line" role="status" data-testid="update-line" data-kind="install">
        <span>{text}</span>
        {!busy && <button type="button" className="update-go" data-testid="update-install" onClick={() => void install()}>{t("update.install")}</button>}
        {dismiss}
      </div>
    );
  }
  const reload = async () => {
    setNote(null);
    const r = await applyUpdate({ exporting: exportRunning, flush: () => flushSaves(), activate: () => pending.activate(), reload: () => location.reload() });
    if (r === "busy" || r === "failed") setNote(r);
  };
  return (
    <div className="update-line" role="status" data-testid="update-line" data-kind="reload">
      <span>{note === "busy" ? t("update.busy") : note === "failed" ? t("update.failed") : t("update.ready")}</span>
      <button type="button" className="update-go" data-testid="update-reload" onClick={() => void reload()}>{t("update.reload")}</button>
      {dismiss}
    </div>
  );
}
