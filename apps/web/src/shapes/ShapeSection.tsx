import { useRef, useState, type ReactNode } from "react";
import type { Clip, Shape } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { ColourField } from "../text/ColourField";
import { hexOf } from "../text/textModel";
import { CORNER_RANGE, editShape, shapeFields, SIZE_RANGE, STROKE_RANGE, type ShapeEdit } from "./shapeModel";
import "./shapes.css";

/**
 * The Details Text tab of a graphic (M3 T3-02): size, fill (colour, opacity), outline (colour, width) and corner radius; lines and arrows have
 * a length, a colour and a thickness; an SVG picture its box. Position, rotation, opacity and keyframes are on the Position tab like any
 * clip. A field's focus session is one undo step.
 */
export function ShapeSection({ clip, shape, readOnly }: { clip: Clip; shape: Shape; readOnly: boolean }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const key = useRef<number | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const gesture = () => key.current ?? (key.current = newGestureKey());
  const end = () => { key.current = undefined; };
  const apply = (e: ShapeEdit, coalesce = true) => {
    const next = editShape(shape, e);
    void store.apply({ op: "set_clip_text", clip: clip.id, text: { text: "", shape: next } }, coalesce ? gesture() : undefined, t("shapes.editUndo")).then(() => setFailed(false), () => setFailed(true));
  };
  const f = shapeFields(shape);
  const line = shape.kind === "line" || shape.kind === "arrow";
  const num = (id: string, label: string, value: number, range: { min: number; max: number }, k: "width" | "height" | "corner" | "fillOpacity", step = 1) => (
    <label className="insp-field text-num" key={id}>
      <span>{label}</span>
      <input type="number" inputMode="decimal" min={range.min} max={range.max} step={step} value={value} disabled={readOnly} data-testid={`shape-${id}`}
        onFocus={end} onBlur={end} onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k, v }); }} />
      <em>%</em>
    </label>
  );
  return (
    <div className="insp text-sec shape-sec" data-testid="shape-section">
      <p className="shape-kind">{t(`shapes.kind.${shape.kind}`)}</p>
      {num("width", t(line ? "shapes.length" : "shapes.width"), f.width, SIZE_RANGE, "width")}
      {!line && num("height", t("shapes.height"), f.height, SIZE_RANGE, "height")}
      {shape.kind === "rounded_rect" && num("corner", t("shapes.corner"), f.corner, CORNER_RANGE, "corner")}
      {!line && shape.kind !== "svg" && <>
        <div className="insp-row">
          <button aria-pressed={!!shape.fill} disabled={readOnly} data-testid="shape-fill" onClick={() => apply({ k: "fill", on: !shape.fill }, false)}>{t("shapes.fill")}</button>
          <button aria-pressed={!!shape.stroke} disabled={readOnly} data-testid="shape-stroke" onClick={() => apply({ k: "stroke", on: !shape.stroke }, false)}>{t("shapes.stroke")}</button>
        </div>
        {shape.fill && <>
          <ColourField label={t("shapes.fillColour")} value={hexOf(shape.fill)} disabled={readOnly} testid="shape-fill-colour" onEnd={end} onPick={(v) => apply({ k: "fill", on: true, colour: v })} />
          {num("fill-opacity", t("shapes.fillOpacity"), f.fillOpacity, { min: 0, max: 100 }, "fillOpacity", 5)}
        </>}
      </>}
      {(line || (shape.stroke && shape.kind !== "svg")) && <>
        <ColourField label={t(line ? "shapes.lineColour" : "shapes.strokeColour")} value={hexOf(shape.stroke?.colour)} disabled={readOnly} testid="shape-stroke-colour" onEnd={end} onPick={(v) => apply({ k: "stroke", on: true, colour: v })} />
        <label className="insp-field text-num">
          <span>{t(line ? "shapes.thickness" : "shapes.strokeWidth")}</span>
          <input type="number" inputMode="decimal" min={line ? 0.1 : STROKE_RANGE.min} max={STROKE_RANGE.max} step={0.1} value={f.stroke} disabled={readOnly} data-testid="shape-stroke-width" onFocus={end} onBlur={end}
            onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k: "stroke", on: true, width: v }); }} />
          <em>%</em>
        </label>
      </>}
      <p className="text-hint shape-hint">{t("shapes.placeHint")}</p>
      {failed && <p className="insp-empty" role="status">{t("shapes.failed")}</p>}
    </div>
  );
}
