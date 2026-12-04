import { useRef, useState, type ReactNode } from "react";
import type { TextContent } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { editText, fieldsOf, hexOf, LINE_RANGE, selectedTextClip, SIZE_RANGE, SPACING_RANGE, STROKE_RANGE, WRAP_RANGE, type TextEdit } from "./textModel";
import "../inspector/inspector.css";
import "./text.css";

const FONTS = ["sans", "serif", "display"] as const;
const ALIGNS = ["left", "center", "right"] as const;

/** The Details panel's Text tab (M3 T1-03): the words, font, size, colour, alignment, spacing, width, outline, shadow and box of the selected title. A field's focus session (or one typing run) is one undo step. */
export function TextSection(): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const readOnly = useProjectStore((s) => s.readOnly);
  const clip = selectedTextClip(project, selection);
  const key = useRef<number | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  // While typing, the field keeps what was typed even before the engine answers (the store's copy lags one round trip).
  const [draft, setDraft] = useState<{ clip: string; text: string } | null>(null);
  if (!clip?.text) return <p className="insp-empty">{t("inspector.none")}</p>;
  const content: TextContent = clip.text;
  const f = fieldsOf(content);
  const gesture = () => key.current ?? (key.current = newGestureKey());
  const end = () => { key.current = undefined; };
  const apply = (e: TextEdit, coalesce = true) => {
    const next = editText(content, e);
    void store.apply({ op: "set_clip_text", clip: clip.id, text: next }, coalesce ? gesture() : undefined, t("text.undoLabel")).then(() => setFailed(false), () => setFailed(true));
  };
  const num = (id: string, label: string, value: number, range: { min: number; max: number }, k: "size" | "spacing" | "line" | "wrap", unit = "%") => (
    <label className="insp-field text-num" key={id}>
      <span>{label}</span>
      <input type="number" inputMode="decimal" min={range.min} max={range.max} step={1} value={value} disabled={readOnly} data-testid={`text-${id}`}
        onFocus={end} onBlur={end} onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k, v }); }} />
      <em>{unit}</em>
    </label>
  );
  const words = draft?.clip === clip.id ? draft.text : content.text;
  return (
    <div className="insp text-sec" data-testid="text-section">
      <label className="text-words">
        <span>{t("text.words")}</span>
        <textarea value={words} rows={3} dir="auto" disabled={readOnly} data-testid="text-words" spellCheck
          onFocus={end} onBlur={() => { end(); setDraft(null); }}
          onChange={(e) => { const v = e.currentTarget.value; setDraft({ clip: clip.id, text: v }); apply({ k: "text", v }); }} />
      </label>
      <div className="insp-row" role="group" aria-label={t("text.font")}>
        {FONTS.map((x) => <button key={x} aria-pressed={(content.font ?? "sans") === x} disabled={readOnly} data-testid={`text-font-${x}`} className={`text-font-${x}`} onClick={() => apply({ k: "font", v: x }, false)}>{t(`text.font.${x}`)}</button>)}
      </div>
      {num("size", t("text.size"), f.size, SIZE_RANGE, "size")}
      <label className="insp-field text-colour">
        <span>{t("text.colour")}</span>
        <input type="color" value={hexOf(content.colour)} disabled={readOnly} data-testid="text-colour" aria-label={t("text.colour")} onFocus={end} onBlur={end} onChange={(e) => apply({ k: "colour", v: e.currentTarget.value })} />
      </label>
      <div className="insp-row" role="group" aria-label={t("text.align")}>
        {ALIGNS.map((x) => <button key={x} aria-pressed={(content.align ?? "center") === x} disabled={readOnly} data-testid={`text-align-${x}`} onClick={() => apply({ k: "align", v: x }, false)}>{t(`text.align.${x}`)}</button>)}
      </div>
      {num("spacing", t("text.spacing"), f.spacing, SPACING_RANGE, "spacing")}
      {num("line", t("text.line"), f.line, LINE_RANGE, "line")}
      {num("wrap", t("text.wrap"), f.wrap, WRAP_RANGE, "wrap")}
      <div className="insp-row">
        <button aria-pressed={!!content.stroke} disabled={readOnly} data-testid="text-stroke" onClick={() => apply({ k: "stroke", on: !content.stroke }, false)}>{t("text.stroke")}</button>
        <button aria-pressed={!!content.shadow} disabled={readOnly} data-testid="text-shadow" onClick={() => apply({ k: "shadow", on: !content.shadow }, false)}>{t("text.shadow")}</button>
        <button aria-pressed={!!content.background} disabled={readOnly} data-testid="text-box" onClick={() => apply({ k: "box", on: !content.background }, false)}>{t("text.box")}</button>
      </div>
      {content.stroke && <>
        <label className="insp-field text-colour">
          <span>{t("text.strokeColour")}</span>
          <input type="color" value={hexOf(content.stroke.colour)} disabled={readOnly} data-testid="text-stroke-colour" aria-label={t("text.strokeColour")} onFocus={end} onBlur={end} onChange={(e) => apply({ k: "stroke", on: true, colour: e.currentTarget.value })} />
        </label>
        <label className="insp-field text-num">
          <span>{t("text.strokeWidth")}</span>
          <input type="number" inputMode="decimal" min={STROKE_RANGE.min} max={STROKE_RANGE.max} step={1} value={f.stroke} disabled={readOnly} data-testid="text-stroke-width" onFocus={end} onBlur={end}
            onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k: "stroke", on: true, width: v }); }} />
          <em>%</em>
        </label>
      </>}
      {content.background && <>
        <label className="insp-field text-colour">
          <span>{t("text.boxColour")}</span>
          <input type="color" value={hexOf(content.background.colour)} disabled={readOnly} data-testid="text-box-colour" aria-label={t("text.boxColour")} onFocus={end} onBlur={end} onChange={(e) => apply({ k: "box", on: true, colour: e.currentTarget.value })} />
        </label>
        <label className="insp-field text-num">
          <span>{t("text.boxOpacity")}</span>
          <input type="number" inputMode="decimal" min={0} max={100} step={5} value={Math.round(content.background.opacity * 100)} disabled={readOnly} data-testid="text-box-opacity" onFocus={end} onBlur={end}
            onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k: "box", on: true, opacity: v }); }} />
          <em>%</em>
        </label>
      </>}
      {failed && <p className="insp-empty" role="status">{t("text.failed")}</p>}
    </div>
  );
}
