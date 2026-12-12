import { useEffect, type ReactNode } from "react";
import type { Clip } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useProjectStore } from "../store/projectStore";
import { setFields, toggleFlip, valuesOf } from "./transformModel";
import { pictureSize } from "../media/pictureSizes";
import { relativeTicks } from "./keyframeModel";
import { CROP_RATIOS, RATIO_NAME, cropToRatio, keyOf, setCropMode } from "../preview/cropMode";
import { useTransformEdit } from "./Inspector";
import "./inspector.css";


/**
 * M5 B0-26: what the phone's Crop opens. The picture's own edges and corners crop it (the handles turn into crop handles, preview/cropMode.ts) and this
 * short panel holds the shapes (Free, 16:9, 9:16, 1:1, 4:5), the flips, Reset and Done. The Edit sheet's Transform rows stay one tap away (Edit).
 * It was the whole Edit panel with the crop values closed under "More" (the strip promised a tool it did not open).
 */
export function CropPanel({ clip }: { clip: Clip }): ReactNode {
  const { t } = useI18n();
  const edit = useTransformEdit();
  const readOnly = useProjectStore((s) => s.readOnly);
  const playhead = useProjectStore((s) => s.playhead);
  const rate = useProjectStore((s) => s.project?.sequences[0]?.frame_rate);
  // Leaving the panel (Done, the sheet closing, another tab or clip) ends the crop tool.
  // (Checked a moment later: a panel that is mounted again at once, as React's development double mount does, keeps it.)
  useEffect(() => () => { window.setTimeout(() => { if (!document.querySelector('[data-testid="crop-panel"]')) setCropMode(null); }, 0); }, []);
  const tr = clip.transform;
  const v = valuesOf(tr, rate ? relativeTicks(clip, playhead, rate) : 0);
  const size = pictureSize(clip.media);
  const pic = size ? size.width / size.height : 16 / 9;
  const cropped = v.crop_left + v.crop_top + v.crop_right + v.crop_bottom > 1e-6;
  const label = t("preview.undo.crop");
  const done = () => {
    setCropMode(null);
    document.querySelector<HTMLElement>('.library[data-open="true"] .sheet-close')?.click(); // back to the clip's strip, like CapCut's tick
  };
  return (
    <div className="insp crop-panel" data-testid="crop-panel">
      <p className="insp-help crop-hint">{t("crop.hint")}</p>
      <div className="insp-row crop-ratios" role="group" aria-label={t("crop.ratios")}>
        {CROP_RATIOS.map((r) => {
          const k = keyOf(r), name = RATIO_NAME[k] ?? k;
          const now = cropToRatio(pic, r);
          const on = Math.abs(now.crop_left - v.crop_left) + Math.abs(now.crop_right - v.crop_right) + Math.abs(now.crop_top - v.crop_top) + Math.abs(now.crop_bottom - v.crop_bottom) < 0.002;
          return <button key={k} type="button" aria-pressed={on} disabled={readOnly} data-testid={`crop-ratio-${k === "free" ? "free" : name.replace(":", "x")}`} onClick={() => edit(clip.id, setFields(tr, now), undefined, label)}>{name.startsWith("crop.") ? t(name) : name}</button>;
        })}
      </div>
      <div className="insp-row crop-acts">
        <button type="button" aria-pressed={!!tr?.flip_h} disabled={readOnly} data-testid="crop-flip-h" onClick={() => edit(clip.id, toggleFlip(tr, "h"))}>{t("inspector.flipH")}</button>
        <button type="button" aria-pressed={!!tr?.flip_v} disabled={readOnly} data-testid="crop-flip-v" onClick={() => edit(clip.id, toggleFlip(tr, "v"))}>{t("inspector.flipV")}</button>
        <button type="button" disabled={readOnly || !cropped} data-testid="crop-reset" onClick={() => edit(clip.id, setFields(tr, cropToRatio(pic, null)), undefined, label)}><Icon name="reset" size={16} /> {t("crop.reset")}</button>
        <button type="button" className="crop-done" data-testid="crop-done" onClick={done}><Icon name="check" size={16} /> {t("crop.done")}</button>
      </div>
    </div>
  );
}
