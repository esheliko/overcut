/**
 * Quality ladder UI (PV-02 / T1-02, docs/features/preview.md "Quality ladder"). While playing on a lighter rung, a quiet "Lighter preview" chip says
 * why the picture is softer (export is never affected). When a lighter copy is in use, a "Full quality" switch makes paused frames and stills come
 * from the original file. Nothing is shown otherwise. Fails soft: no status, nothing shown.
 */
import { useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n";
import { useProxyStatus } from "../media/proxy-state";
import { getRung, loadFullQuality, saveFullQuality, subscribeRung } from "./quality";
import "./proxy/proxy.css";

export function QualityControls({ playing }: { playing: boolean }) {
  const { t } = useI18n();
  const rung = useSyncExternalStore(subscribeRung, getRung, getRung);
  const status = useProxyStatus();
  const [full, setFull] = useState(loadFullQuality);
  const proxyInUse = !!status?.items.some((i) => i.source === "proxy");
  const lighter = playing && rung.rung > 0;
  return (
    <>
      {lighter && (
        <span className="quality-chip" role="status" data-testid="quality-indicator" data-rung={rung.name} title={t("media.quality.lighter.tip")}>
          {t("media.quality.lighter")}
        </span>
      )}
      {proxyInUse && !playing && (
        <button
          type="button"
          className="chip-btn quality-full"
          aria-pressed={full}
          title={t("media.quality.full.tip")}
          data-testid="quality-full"
          onClick={() => { const next = !full; setFull(next); saveFullQuality(next); }}
        >
          {t("media.quality.full")}
        </button>
      )}
    </>
  );
}
