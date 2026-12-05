import { useI18n } from "../i18n";
import { safeAreas, type Box } from "./safeAreas";
import "./fullscreen.css";

const pct = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });

/** The safe-area guides over the preview picture (M3 T3-05): HTML over the canvas, so they can never end up in an export. */
export function SafeAreaGuides({ size }: { size: { width: number; height: number } }) {
  const { t } = useI18n();
  const g = safeAreas(size);
  return (
    <div className="safe-guides" data-testid="safe-guides" data-vertical={g.social.length > 0 || undefined} aria-hidden="true">
      {g.social.map((z) => <div key={z.id} className="safe-social" data-zone={z.id} style={pct(z.box)}><span>{t(`preview.safe.zone.${z.id}`)}</span></div>)}
      <div className="safe-box safe-action" data-testid="safe-action" style={pct(g.action)}><span>{t("preview.safe.action")}</span></div>
      <div className="safe-box safe-title" data-testid="safe-title" style={pct(g.title)}><span>{t("preview.safe.title")}</span></div>
    </div>
  );
}
