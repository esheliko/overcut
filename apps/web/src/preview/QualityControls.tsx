/**
 * Quality ladder UI (PV-02 / T1-02, docs/features/preview.md "Quality ladder"). While playing on a lighter rung, a quiet "Lighter preview" chip says
 * why the picture is softer (export is never affected). The "Full quality" switch (paused frames from the original file) is a row of the app menu
 * since the full UX pass (`FullQualityItem`). Nothing is shown otherwise. Fails soft: no status, nothing shown.
 */
import { useSyncExternalStore } from "react";
import { useI18n } from "../i18n";
import { getRung, subscribeRung } from "./quality";
import "./proxy/proxy.css";

export function QualityControls({ playing }: { playing: boolean }) {
  const { t } = useI18n();
  const rung = useSyncExternalStore(subscribeRung, getRung, getRung);
  const lighter = playing && rung.rung > 0;
  return (
    <>
      {lighter && (
        <span className="quality-chip" role="status" data-testid="quality-indicator" data-rung={rung.name} title={t("media.quality.lighter.tip")}>
          {t("media.quality.lighter")}
        </span>
      )}
    </>
  );
}
