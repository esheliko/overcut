import { useState } from "react";
import { appUpdater } from "@app/engine-client";
import { useI18n } from "../i18n";
import { autoUpdate, setAutoUpdate } from "./app";

/** Privacy > Updates (Android app only): the self-update check can be turned off. On by default; the web app updates through the browser. */
export function UpdateSetting() {
  const { t } = useI18n();
  const [on, setOn] = useState(autoUpdate);
  if (!appUpdater()) return null;
  return (
    <section className="usage-log" data-testid="privacy-updates" aria-labelledby="privacy-updates-title">
      <h3 id="privacy-updates-title">{t("update.setting.title")}</h3>
      <p className="diag-muted">{t("update.setting.intro")}</p>
      <label className="usage-switch">
        <input type="checkbox" checked={on} onChange={(e) => { setAutoUpdate(e.target.checked); setOn(e.target.checked); }} data-testid="update-auto" />
        {t("update.setting.auto")}
      </label>
    </section>
  );
}
