import { LengthRow } from "../inspector/LengthRow";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Op, TextContent } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { touchSlide } from "../inspector/touchSlide";
import { canvasMeasure, fitOf, loadMeasureFont } from "./textFit";
import { editText, fieldsOf, hexOf, LINE_RANGE, selectedTextClip, SIZE_RANGE, SPACING_RANGE, STROKE_RANGE, WRAP_RANGE, type TextEdit } from "./textModel";
import { subtitleTrackOf, trackStyleOf } from "../subtitles/subtitleModel";
import { CueTimes } from "../subtitles/CueTimes";
import { ColourField } from "./ColourField";
import { MotionFields } from "./MotionFields";
import { SavedStyles } from "./SavedStyles";
import { ShapeSection } from "../shapes/ShapeSection";
import { CaptionStyles } from "../subtitles/CaptionStyles";
import { applyCaptionStyle, type CaptionStyle } from "../subtitles/captionStyles";
import { takeWordsFocus, WORDS_FOCUS_EVENT } from "./focusWords";
import { SheetPartTabs, useSheetParts } from "../layout/SheetParts";
import "../inspector/inspector.css";

const TEXT_PARTS = ["type", "style", "layout", "motion"] as const;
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
  // W1A-2 / W2A-4: a title just added or a cue just imported: focus its words (selected when they are the placeholder), so typing starts at once.
  const wordsRef = useRef<HTMLTextAreaElement | null>(null);
  const slide = useRef<Parameters<typeof touchSlide>[0]["current"]>(null); // a touch drag along a slider track (touchSlide.ts)
  const clipId = clip?.text ? clip.id : null;
  useEffect(() => {
    if (!clipId) return;
    const take = () => {
      const want = takeWordsFocus(clipId);
      const el = wordsRef.current;
      if (!want || !el || el.disabled) return;
      el.focus({ preventScroll: false });
      // Audit 6 (K10): a two-line template ("Alex Rivera / Presenter") selects only its first line, so typing a name keeps the role line under it.
      const nl = el.value.indexOf("\n");
      if (want.select) { if (nl > 0) el.setSelectionRange(0, nl); else el.select(); } else el.setSelectionRange(el.value.length, el.value.length);
    };
    take();
    window.addEventListener(WORDS_FOCUS_EVENT, take);
    return () => window.removeEventListener(WORDS_FOCUS_EVENT, take);
  }, [clipId]);
  const parts = useSheetParts(TEXT_PARTS, "type");
  if (!clip?.text) return <p className="insp-empty">{t("inspector.none")}</p>;
  if (clip.text.shape) return <ShapeSection clip={clip} shape={clip.text.shape} readOnly={readOnly} />; // a graphic (M3 T3-02)
  const content: TextContent = clip.text;
  const f = fieldsOf(content);
  const gesture = () => key.current ?? (key.current = newGestureKey());
  const end = () => { key.current = undefined; };
  // A subtitle cue (M3 T1-05): its words are its own, its style is the track's, so a style change restyles every cue of the track.
  const subTrack = subtitleTrackOf(project, clip.id);
  const apply = (e: TextEdit, coalesce = true) => {
    const next = editText(content, e);
    const op: Op = subTrack && e.k !== "text"
      ? { op: "set_subtitle_style", track: subTrack.id, style: trackStyleOf(next) }
      : { op: "set_clip_text", clip: clip.id, text: next };
    void store.apply(op, coalesce ? gesture() : undefined, t(subTrack && e.k !== "text" ? "subtitles.style.undo" : "text.undoLabel")).then(() => setFailed(false), () => setFailed(true));
  };
  // M3 T1-06: one tap restyles the whole subtitle track (one undo step).
  const pickStyle = (preset: CaptionStyle) => {
    if (!subTrack) return;
    const op: Op = { op: "set_subtitle_style", track: subTrack.id, style: trackStyleOf(applyCaptionStyle(content, preset)) };
    void store.apply(op, undefined, t("subtitles.style.undo")).then(() => setFailed(false), () => setFailed(true));
  };
  // Audit 3 (O12: "the size is a typed number with no slider"): each number has a slider too, like Details; a drag is one undo step.
  const num = (id: string, label: string, value: number, range: { min: number; max: number }, k: "size" | "spacing" | "line" | "wrap", unit = "%") => (
    <div className="insp-field text-num" key={id} {...(readOnly ? {} : touchSlide(slide, { begin: end, set: (v) => apply({ k, v }), end }))}>
      <label className="insp-fl">
        <span>{label}</span>
        <input type="number" inputMode="decimal" min={range.min} max={range.max} step={1} value={value} disabled={readOnly} data-testid={`text-${id}`}
          onFocus={end} onBlur={end} onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k, v }); }} />
        <em>{unit}</em>
      </label>
      <input type="range" className="insp-slider" data-testid={`text-slider-${id}`} aria-label={label} disabled={readOnly} min={range.min} max={range.max} step={1}
        value={Math.min(range.max, Math.max(range.min, value))}
        style={{ "--p": `${range.max > range.min ? ((Math.min(range.max, Math.max(range.min, value)) - range.min) / (range.max - range.min)) * 100 : 0}%` } as CSSProperties}
        onPointerDown={end} onPointerUp={end} onPointerCancel={end} onKeyDown={end} onKeyUp={end}
        onChange={(e) => apply({ k, v: Number(e.currentTarget.value) })} />
    </div>
  );
  const words = draft?.clip === clip.id ? draft.text : content.text;
  return (
    <div className="insp text-sec" data-testid="text-section">
      {/* M5 B0-16: in a phone sheet a title is four parts (it was one 858 px scroll: the font buttons sat at the bottom edge, colour and size under it):
          the words and length, the look, the spacing, the motion. Position is the Place tab. A docked panel shows them all, as before. */}
      <SheetPartTabs parts={TEXT_PARTS} part={parts.part} onPart={parts.setPart} label={t("details.tab.text")} testId="text-part"
        names={{ type: t("text.part.type"), style: t("text.part.style"), layout: t("text.part.layout"), motion: t("text.part.motion") }} />
      <div className="part-wrap" {...parts.on("type")}>
      <label className="text-words">
        <span>{t("text.words")}</span>
        <textarea ref={wordsRef} value={words} rows={3} dir="auto" disabled={readOnly} data-testid="text-words" spellCheck
          onFocus={end} onBlur={() => { end(); setDraft(null); }}
          onChange={(e) => { const v = e.currentTarget.value; setDraft({ clip: clip.id, text: v }); apply({ k: "text", v }); }} />
      </label>
      {!subTrack && <LengthRow ticks={clip.duration} disabled={readOnly} />}
      {subTrack && <CueTimes clip={clip} readOnly={readOnly} />}
      {subTrack && <CaptionStyles style={content} readOnly={readOnly} onStyle={pickStyle} onEnd={end} onHighlight={(v) => apply({ k: "highlight", v })} />}
      </div>
      <div className="part-wrap" {...parts.on("style")}>
      <div className="insp-row" role="group" aria-label={t("text.font")}>
        {FONTS.map((x) => <button key={x} aria-pressed={(content.font ?? "sans") === x} disabled={readOnly} data-testid={`text-font-${x}`} className={`text-font-${x}`} onClick={() => apply({ k: "font", v: x }, false)}>{t(`text.font.${x}`)}</button>)}
      </div>
      {num("size", t("text.size"), f.size, SIZE_RANGE, "size")}
      <TooWide content={content} res={project?.sequences[0]?.resolution} readOnly={readOnly} onFit={(v) => apply({ k: "size", v }, false)} />
      <ColourField label={t("text.colour")} value={hexOf(content.colour)} disabled={readOnly} testid="text-colour" onEnd={end} onPick={(v) => apply({ k: "colour", v })} />
      </div>
      <div className="part-wrap" {...parts.on("layout")}>
      <div className="insp-row" role="group" aria-label={t("text.align")}>
        {ALIGNS.map((x) => <button key={x} aria-pressed={(content.align ?? "center") === x} disabled={readOnly} data-testid={`text-align-${x}`} onClick={() => apply({ k: "align", v: x }, false)}>{t(`text.align.${x}`)}</button>)}
      </div>
      {num("spacing", t("text.spacing"), f.spacing, SPACING_RANGE, "spacing")}
      {num("line", t("text.line"), f.line, LINE_RANGE, "line")}
      {num("wrap", t("text.wrap"), f.wrap, WRAP_RANGE, "wrap")}
      </div>
      <div className="part-wrap" {...parts.on("style")}>
      <div className="insp-row">
        <button aria-pressed={!!content.stroke} disabled={readOnly} data-testid="text-stroke" onClick={() => apply({ k: "stroke", on: !content.stroke }, false)}>{t("text.stroke")}</button>
        <button aria-pressed={!!content.shadow} disabled={readOnly} data-testid="text-shadow" onClick={() => apply({ k: "shadow", on: !content.shadow }, false)}>{t("text.shadow")}</button>
        <button aria-pressed={!!content.background} disabled={readOnly} data-testid="text-box" onClick={() => apply({ k: "box", on: !content.background }, false)}>{t("text.box")}</button>
      </div>
      {content.stroke && <>
        <ColourField label={t("text.strokeColour")} value={hexOf(content.stroke.colour)} disabled={readOnly} testid="text-stroke-colour" onEnd={end} onPick={(v) => apply({ k: "stroke", on: true, colour: v })} />
        <label className="insp-field text-num">
          <span>{t("text.strokeWidth")}</span>
          <input type="number" inputMode="decimal" min={STROKE_RANGE.min} max={STROKE_RANGE.max} step={1} value={f.stroke} disabled={readOnly} data-testid="text-stroke-width" onFocus={end} onBlur={end}
            onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k: "stroke", on: true, width: v }); }} />
          <em>%</em>
        </label>
      </>}
      {content.background && <>
        <ColourField label={t("text.boxColour")} value={hexOf(content.background.colour)} disabled={readOnly} testid="text-box-colour" onEnd={end} onPick={(v) => apply({ k: "box", on: true, colour: v })} />
        <label className="insp-field text-num">
          <span>{t("text.boxOpacity")}</span>
          <input type="number" inputMode="decimal" min={0} max={100} step={5} value={Math.round(content.background.opacity * 100)} disabled={readOnly} data-testid="text-box-opacity" onFocus={end} onBlur={end}
            onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) apply({ k: "box", on: true, opacity: v }); }} />
          <em>%</em>
        </label>
      </>}
      </div>
      <div className="part-wrap" {...parts.on("motion")}>
      <MotionFields content={content} readOnly={readOnly} apply={apply} onEnd={end} />
      </div>
      <div className="part-wrap" {...parts.on("style")}>
      <SavedStyles />
      </div>
      {failed && <p className="insp-empty" role="status">{t("text.failed")}</p>}
    </div>
  );
}

/** Audit 5 (D2, N2): says when the widest word of the title runs off the picture (it is cut at the frame), with a one-tap fit. Measured with the engine's
 *  own font files (textFit.ts); nothing shows until the font is in, or where it cannot load. */
function TooWide({ content, res, readOnly, onFit }: { content: TextContent; res: { width: number; height: number } | undefined; readOnly: boolean; onFit(pct: number): void }): ReactNode {
  const { t } = useI18n();
  const [fit, setFit] = useState<{ ratio: number; fitPct: number } | null>(null);
  const font = content.font ?? "sans", w = res?.width ?? 0, h = res?.height ?? 0;
  useEffect(() => {
    let live = true;
    if (!w || !h) { setFit(null); return; }
    void loadMeasureFont(font, `${import.meta.env.BASE_URL}fonts/`).then((ok) => {
      const m = ok ? canvasMeasure(font) : null;
      if (live) setFit(m ? fitOf(content, w, h, m) : null);
    });
    return () => { live = false; };
  }, [content, font, w, h]);
  if (!fit || fit.ratio <= 1.0) return null;
  return (
    <p className="text-too-wide" role="status" data-testid="text-too-wide">
      <span>{t("text.tooWide")}</span>
      <button type="button" disabled={readOnly} data-testid="text-fit" onClick={() => onFit(fit.fitPct)}>{t("text.fitWidth")}</button>
    </p>
  );
}
