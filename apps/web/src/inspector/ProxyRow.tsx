import type { ReactNode } from "react";
import { useI18n } from "../i18n";
import { percent } from "../preview/proxy/status";
import { proxyItem, retryProxy, setProxyMode, useProxyStatus } from "../media/proxy-state";

/**
 * M5 FU-13b: "Smooth editing copy" for the selected clip's video, in its Details (it used to sit on every Media card, where on a tablet it stacked with
 * "Preparing…" and the "On the timeline" badge). One row: the switch, its state, and Retry when a build stopped. Renders nothing for a video the
 * engine has no proxy status for (a photo, a sound).
 */
export function ProxyRow({ media }: { media: string }): ReactNode {
  const { t } = useI18n();
  const p = proxyItem(useProxyStatus(), media);
  if (!p) return null;
  const active = p.state === "queued" || p.state === "building" || p.state === "waiting";
  const on = p.mode === "on" || (p.mode === "auto" && (p.reason === "resolution" || p.reason === "decode-cost") && p.state !== "unsupported");
  const stopped = p.state === "failed" && on;
  const pct = percent(p.progress).replace("%", "");
  return (
    <div className="insp-proxy" data-testid="insp-proxy">
      <button type="button" role="switch" aria-checked={on} className="bin-link bin-proxy-switch" data-testid="insp-proxy-switch" data-source={p.source}
        title={`${t(p.source === "proxy" ? "media.proxy.inUse" : "media.proxy.toggle")}. ${t("media.proxy.toggleHint")}`} onClick={() => setProxyMode(media, on ? "off" : "on")}>
        <span className="bin-proxy-knob" aria-hidden="true" /><span>{t("media.proxy.toggle")}</span>
      </button>
      {p.state === "unsupported" && on && <span className="bin-proxy">{t("media.proxy.unsupported")}</span>}
      {active && <span className="bin-proxy" role="status">{t("media.proxy.making", { percent: pct })}</span>}
      {stopped && (
        <span className="bin-proxy bin-proxy-stopped" role="status">
          {t(p.retrying ? "media.proxy.stoppedRetrying" : "media.proxy.stopped", { percent: pct })}
          {!p.retrying && <button type="button" className="bin-link bin-proxy-retry" onClick={() => retryProxy(media)}>{t("media.proxy.retry")}</button>}
        </span>
      )}
    </div>
  );
}
