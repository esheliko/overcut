import { touchSlide } from "../inspector/touchSlide";
import { tapKey } from "../touchWords";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { newId, type Clip, type Mask } from "@app/engine-client";
import { useI18n } from "../i18n";
import { NumberField } from "../inspector/NumberField";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { relativeTicks, ticksPerFrame } from "../inspector/keyframeModel";
import { keyAt } from "../effects/effectsModel";
import { patchActiveMask, setActiveMask, useActiveMask } from "./activeMask";
import {
  MAX_MASKS, MAX_POINTS, MIN_POINTS, NUM_KEYS, PRESETS, RANGE, addMaskOp, animatedOf, clampNum, freehandMask, isAnimated, moveMaskOp, newMask, numberOf, removeMaskOp,
  setMaskOp, shapeOf, withCorner, withNumber, withToggledKey, withoutCorner, type MaskPreset, type NumKey,
} from "./maskModel";
import "../effects/effects.css";
import { useReveal } from "../effects/revealHook";
import "./masks.css";

function Diamond({ filled }: { filled: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path d="M12 3 21 12 12 21 3 12Z" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The Masks section of Details (`docs/features/masks.md`): add a rectangle, ellipse, triangle, star or a freehand outline; per mask a switch,
 * invert, reorder, remove, and sliders for position, size, rotation, feather and opacity, each with a keyframe diamond. The shape is also
 * edited on the preview (`MaskHandles`). Every change is one op; a drag is one undo step.
 */
export function MasksSection({ clip }: { clip: Clip }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const readOnly = useProjectStore((s) => s.readOnly);
  const playhead = useProjectStore((s) => s.playhead);
  const rate = useProjectStore((s) => s.project?.sequences[0]?.frame_rate);
  const active = useActiveMask();
  const gesture = useRef<number | undefined>(undefined);
  const masks = clip.masks ?? [];
  const tol = rate ? ticksPerFrame(rate) / 2 : 1;
  const rel = rate ? relativeTicks(clip, playhead, rate) : 0;
  const onClip = rel >= 0 && rel < clip.duration;
  const mine = active?.clip === clip.id ? active : null;
  const current = mask(masks, mine?.mask ?? null);

  // The handles on the preview follow this section: it opens on the clip's first mask, and closing the section (or changing clip) puts them away.
  useEffect(() => {
    setActiveMask({ clip: clip.id, mask: null, corner: null, drawing: null });
    return () => setActiveMask(null);
  }, [clip.id]);
  useEffect(() => {
    if (mine && mine.mask === null && !mine.drawing && masks[0]) patchActiveMask({ mask: masks[0].id });
    if (mine?.mask && !masks.some((m) => m.id === mine.mask)) patchActiveMask({ mask: masks[0]?.id ?? null, corner: null });
  }, [mine, masks]);

  const reveal = useReveal();
  // M4 UX rethink: a mask changed on a clip the playhead is not over moves the playhead into it, so the preview (and its handles) show the mask.
  const send = (op: Parameters<typeof store.apply>[0], undo: string, key?: number) => void Promise.resolve(store.apply(op, key, undo)).then(() => reveal(clip));
  const label = t("masks.undo.change");
  const add = (p: MaskPreset) => {
    const m = newMask(newId(), shapeOf(p));
    send(addMaskOp(clip.id, m), t("masks.undo.add", { name: t(`masks.shape.${p}`) }));
    patchActiveMask({ mask: m.id, corner: null, drawing: null });
    announce(t("masks.added", { name: t(`masks.shape.${p}`) }), "polite");
  };
  const finishDrawing = () => {
    const m = freehandMask(newId(), mine?.drawing ?? []);
    if (!m) return;
    send(addMaskOp(clip.id, m), t("masks.undo.add", { name: t("masks.shape.freehand") }));
    patchActiveMask({ mask: m.id, corner: null, drawing: null });
    announce(t("masks.added", { name: t("masks.shape.freehand") }), "polite");
  };
  const edit = (m: Mask, next: Mask, key?: number) => send(setMaskOp(clip.id, next), label, key);
  const slide = useRef<Parameters<typeof touchSlide>[0]["current"]>(null); // a touch drag along a slider track (M5P-4)
  const press = {
    onPointerDown: () => { gesture.current = newGestureKey(); },
    onPointerUp: () => { gesture.current = undefined; },
    onPointerCancel: () => { gesture.current = undefined; },
    onKeyDown: () => { gesture.current = newGestureKey(); },
    onKeyUp: () => { gesture.current = undefined; },
    onBlur: () => { gesture.current = undefined; },
  };
  const typed = (m: Mask, k: NumKey, v: number) => { if (Number.isFinite(v)) edit(m, withNumber(m, k, clampNum(k, v), rel, tol), gesture.current); };
  const row = (m: Mask, k: NumKey) => {
    const { min, max, step, scale, unit } = RANGE[k];
    const v = numberOf(m, k, rel);
    const c = clampNum(k, v);
    const name = t(`masks.field.${k}`);
    const animated = isAnimated(m, k);
    const on = !!keyAt(animatedOf(m, k), rel, tol);
    return (
      <div className="fx-field" key={k} data-animated={animated || undefined} {...(readOnly ? {} : touchSlide(slide, { begin: () => { gesture.current = newGestureKey(); }, set: (x) => typed(m, k, x / scale), end: () => { gesture.current = undefined; } }))}>
        <span className="fx-label">{name}</span>
        <input type="range" className="fx-slider" data-testid={`mask-slider-${m.id}-${k}`} aria-label={name} disabled={readOnly} min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)} value={c * scale}
          style={{ "--p": `${max > min ? ((c - min) / (max - min)) * 100 : 0}%` } as CSSProperties} {...press} onChange={(ev) => typed(m, k, Number(ev.currentTarget.value) / scale)} />
        <NumberField className="fx-num" data-testid={`mask-num-${m.id}-${k}`} aria-label={t("masks.valueOf", { name })} disabled={readOnly} min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)}
          value={Number((v * scale).toFixed(2))} {...press} onCommit={(n) => typed(m, k, n / scale)} />
        <span className="fx-unit" aria-hidden="true">{unit}</span>
        <button type="button" className="fx-btn fx-diamond" data-testid={`mask-key-${m.id}-${k}`} aria-pressed={on} disabled={readOnly || !onClip} aria-label={t(on ? "effects.removeKey" : "effects.addKey", { name })} title={t(on ? "effects.removeKey" : "effects.addKey", { name })} onClick={() => { edit(m, withToggledKey(m, k, rel, tol)); announce(t(on ? "keyframe.say.removed" : "keyframe.say.added", { name }), "polite"); }}>
          <Diamond filled={on} />
        </button>
      </div>
    );
  };

  return (
    <div className="fx mk" data-testid="masks">
      <ul className="fx-list" aria-label={t("masks.listLabel")}>
        {masks.map((m, i) => {
          const on = m.enabled !== false;
          const name = t(`masks.shape.${m.shape.kind}`);
          const sel = current?.id === m.id;
          const poly = m.shape.kind === "polygon" ? m.shape.points.length : 0;
          return (
            <li key={m.id} className="fx-card mk-card" data-testid={`mask-card-${i}`} data-off={!on || undefined} data-selected={sel || undefined}>
              <div className="fx-head">
                <button type="button" className="fx-name mk-pick" data-testid={`mask-pick-${i}`} aria-pressed={sel} onClick={() => patchActiveMask({ mask: m.id, corner: null })} title={t("masks.edit", { name })}>
                  {name} {i + 1}
                </button>
                <button type="button" className="fx-btn" aria-pressed={on} data-testid={`mask-on-${i}`} disabled={readOnly} aria-label={t("masks.toggle", { name })} title={t("masks.toggle", { name })} onClick={() => edit(m, { ...m, enabled: !on })}>
                  <Icon name={on ? "check" : "minus"} size={16} />
                </button>
                <button type="button" className="fx-btn" data-testid={`mask-up-${i}`} disabled={readOnly || i === 0} aria-label={t("masks.up", { name })} title={t("masks.up", { name })} onClick={() => send(moveMaskOp(clip.id, m.id, i - 1), t("masks.undo.move"))}>
                  <span className="fx-flip"><Icon name="chevronDown" size={16} /></span>
                </button>
                <button type="button" className="fx-btn" data-testid={`mask-down-${i}`} disabled={readOnly || i === masks.length - 1} aria-label={t("masks.down", { name })} title={t("masks.down", { name })} onClick={() => send(moveMaskOp(clip.id, m.id, i + 1), t("masks.undo.move"))}>
                  <Icon name="chevronDown" size={16} />
                </button>
                <button type="button" className="fx-btn" data-testid={`mask-remove-${i}`} disabled={readOnly} aria-label={t("masks.remove", { name })} title={t("masks.remove", { name })} onClick={() => send(removeMaskOp(clip.id, m.id), t("masks.undo.remove", { name }))}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
              {sel && (
                <div className="fx-controls">
                  <label className="fx-field fx-check">
                    <input type="checkbox" data-testid={`mask-invert-${i}`} disabled={readOnly} checked={!!m.invert} onChange={(ev) => edit(m, { ...m, invert: ev.currentTarget.checked })} />
                    <span className="fx-label">{t("masks.invert")}</span>
                  </label>
                  {NUM_KEYS.map((k) => row(m, k))}
                  {poly > 0 && (
                    <div className="fx-row mk-corners" role="group" aria-label={t("masks.corners", { n: String(poly) })}>
                      <span className="fx-note">{t("masks.corners", { n: String(poly) })}</span>
                      <button type="button" className="fx-main" data-testid={`mask-corner-add-${i}`} disabled={readOnly || poly >= MAX_POINTS} onClick={() => { const c = mine?.corner ?? poly - 1; const n = withCorner(m, c); if (n) { edit(m, n); patchActiveMask({ corner: c + 1 }); } }}>{t("masks.cornerAdd")}</button>
                      <button type="button" className="fx-main" data-testid={`mask-corner-remove-${i}`} disabled={readOnly || poly <= MIN_POINTS || mine?.corner == null} onClick={() => { const n = withoutCorner(m, mine?.corner ?? 0); if (n) { edit(m, n); patchActiveMask({ corner: null }); } }}>{t("masks.cornerRemove")}</button>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {masks.length === 0 && !mine?.drawing && <p className="fx-note" data-testid="mask-empty">{t("masks.empty")}</p>}
      {mine?.drawing ? (
        <div className="fx-sub" data-testid="mask-drawing">
          <p className="fx-note" aria-live="polite">{t(tapKey("masks.drawing", "masks.drawing.touch"), { n: String(mine.drawing.length), min: String(MIN_POINTS), max: String(MAX_POINTS) })}</p>
          <div className="fx-row">
            <button type="button" className="fx-main" data-testid="mask-draw-done" disabled={mine.drawing.length < MIN_POINTS} onClick={finishDrawing}>{t("masks.drawDone")}</button>
            <button type="button" className="fx-main" data-testid="mask-draw-undo" disabled={mine.drawing.length === 0} onClick={() => patchActiveMask({ drawing: mine.drawing!.slice(0, -1) })}>{t("masks.drawUndo")}</button>
            <button type="button" className="fx-main" data-testid="mask-draw-cancel" onClick={() => patchActiveMask({ drawing: null })}>{t("masks.drawCancel")}</button>
          </div>
        </div>
      ) : (
        <AddRow disabled={readOnly || masks.length >= MAX_MASKS} onAdd={add} onDraw={() => patchActiveMask({ drawing: [], mask: null })} />
      )}
      <p className="fx-note">{t("masks.hint")}</p>
    </div>
  );
}

const mask = (masks: readonly Mask[], id: string | null): Mask | null => masks.find((m) => m.id === id) ?? null;

function AddRow({ disabled, onAdd, onDraw }: { disabled: boolean; onAdd(p: MaskPreset): void; onDraw(): void }): ReactNode {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div className="fx-sub">
      <div className="fx-row">
        <button type="button" className="fx-main" data-testid="mask-add" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>
          <Icon name="plus" size={16} />
          <span>{t("masks.add")}</span>
        </button>
      </div>
      {open && (
        <div className="fx-row mk-presets" role="group" aria-label={t("masks.pickerLabel")}>
          {PRESETS.map((p) => (
            <button key={p} type="button" className="fx-main" data-testid={`mask-add-${p}`} disabled={disabled} onClick={() => { setOpen(false); onAdd(p); }}>{t(`masks.shape.${p}`)}</button>
          ))}
          <button type="button" className="fx-main" data-testid="mask-add-freehand" disabled={disabled} onClick={() => { setOpen(false); onDraw(); }}>{t("masks.shape.freehand")}</button>
        </div>
      )}
    </div>
  );
}
