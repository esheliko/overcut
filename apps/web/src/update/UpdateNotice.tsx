import { useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n";
import { applyUpdate, exportRunning, flushSaves } from "./apply";
import { activateWaiting, updateStore } from "./state";
import "./update.css";

/** One calm line at the bottom of the screen when a new version is waiting. Never reloads by itself, never covers an export or an edit. */
export function UpdateNotice() {
  const { t } = useI18n();
  const waiting = useSyncExternalStore(updateStore.subscribe, updateStore.waiting, () => null);
  const [note, setNote] = useState<"busy" | "failed" | null>(null);
  if (!waiting) return null;
  const reload = async () => {
    setNote(null);
    const r = await applyUpdate({ exporting: exportRunning, flush: () => flushSaves(), activate: () => activateWaiting(), reload: () => location.reload() });
    if (r === "busy" || r === "failed") setNote(r);
  };
  return (
    <div className="update-line" role="status" data-testid="update-line">
      <span>{note === "busy" ? t("update.busy") : note === "failed" ? t("update.failed") : t("update.ready")}</span>
      <button type="button" data-testid="update-reload" onClick={() => void reload()}>{t("update.reload")}</button>
    </div>
  );
}
