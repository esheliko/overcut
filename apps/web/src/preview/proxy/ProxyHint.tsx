/**
 * R-05 (audit DESK-1, PHONE-4): while a heavy clip still plays from the original because its lighter copy is being made, say so quietly next to
 * the transport: a small ring with "Making a lighter copy for smooth editing… 34%" (the words collapse to the ring on a narrow player bar; the
 * full sentence stays the accessible name and tooltip). Never a modal, never on the picture. Fails soft: no status, nothing shown.
 */
import { useI18n } from "../../i18n";
import { useProxyStatus } from "../../media/proxy-state";
import { activeProgress, percent } from "./status";
import "./proxy.css";

export function ProxyHint() {
  const { t } = useI18n();
  const p = activeProgress(useProxyStatus());
  if (p === null) return null;
  const pc = percent(p);
  const text = t("media.proxy.making", { percent: pc.replace("%", "") });
  const arc = Math.max(2, Math.round(p * 100));
  return (
    <span className="proxy-hint" role="status" data-testid="proxy-hint" title={text}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" pathLength="100" className="prep-track" /><circle cx="12" cy="12" r="9" pathLength="100" className="prep-arc" strokeDasharray={`${arc} 100`} /></svg>
      <span className="proxy-hint-text">{text}</span>
    </span>
  );
}

/**
 * M5F-13 (lane AA): the words for the ring, "Preparing smooth playback 16 %", on the picture's top edge. The player bar keeps only the fixed-size ring
 * (a "16%" beside it pushed the Canvas button off a 768 px screen); the picture is where a person is looking while a heavy clip is prepared.
 * It lets touches through and is hidden in full screen. Fails soft: no status, nothing shown.
 */
export function ProxyCaption() {
  const { t } = useI18n();
  const p = activeProgress(useProxyStatus());
  if (p === null) return null;
  return <span className="proxy-caption" data-testid="proxy-caption" aria-hidden="true">{t("media.proxy.making.words", { percent: percent(p).replace("%", "") })}</span>;
}
