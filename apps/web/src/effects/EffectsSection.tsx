import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { newId, type Animated, type Clip, type ClipTransition, type EffectInstance, type EffectManifest } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { relativeTicks, ticksPerFrame } from "../inspector/keyframeModel";
import { useEffectCatalog } from "./catalog";
import {
  MAX_EFFECTS, addEffectOp, applyPresetOps, colourHex, editedValue, enableEffectOp, keyAt, moveEffectOp, newEffect, parseColour, presetOf,
  removeEffectOp, setValueOp, slotsOf, toggledKey, valueAt, choiceOfTransition, cutHandleTicks, touchingAfter, touchingBefore, transitionOfChoice, type Preset,
} from "./effectsModel";
import { CurvesEditor } from "./CurvesEditor";
import { CURVES_EFFECT } from "./curvesModel";
import { TransitionPicker } from "../transitions/TransitionPicker";
import type { TransitionChoice } from "../transitions/model";
import { EffectPicker } from "./EffectPicker";
import { LutPicker } from "../luts/LutPicker";
import { loadPresets, savePresets, withPreset, withoutPreset } from "./presets";
import "./effects.css";

const TICKS_PER_SECOND = 705_600_000;

function Diamond({ filled }: { filled: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path d="M12 3 21 12 12 21 3 12Z" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The Effects section of Details (`docs/features/effects.md`): the clip's effect stack (add, switch off, reorder, remove), the controls of every
 * effect generated from its manifest (slider + number per value, a keyframe diamond on each number), its presets and its transition in.
 * Every change is one op; a slider drag is one undo step. The Effects tool (`EffectsTool.tsx`, M4 UX-2) shows one `part` per tab and can open with
 * the effect list or the transition picker already open (`open`), the search focused when a keyboard command asked for it (`focusSearch`).
 */
export function EffectsSection({ clip, part = "all", open, focusSearch }: { clip: Clip; part?: "all" | "effects" | "transition"; open?: boolean; focusSearch?: boolean }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const catalog = useEffectCatalog();
  const readOnly = useProjectStore((s) => s.readOnly);
  const playhead = useProjectStore((s) => s.playhead);
  const rate = useProjectStore((s) => s.project?.sequences[0]?.frame_rate);
  const [picking, setPicking] = useState(part === "effects" && !!open);
  const [presets, setPresets] = useState<Preset[]>(() => loadPresets());
  const [naming, setNaming] = useState<string | null>(null);
  const gesture = useRef<number | undefined>(undefined);
  const byId = useMemo(() => new Map(catalog.map((m) => [m.id, m])), [catalog]);
  const effects = clip.effects ?? [];
  const tol = rate ? ticksPerFrame(rate) / 2 : 1;
  const rel = rate ? relativeTicks(clip, playhead, rate) : 0;
  const onClip = rel >= 0 && rel < clip.duration;
  const label = t("effects.undo.change");
  const send = (op: Parameters<typeof store.apply>[0], undo: string, key?: number) => void store.apply(op, key, undo);
  const add = (m: EffectManifest) => {
    setPicking(false);
    const e = newEffect(m, newId());
    send(addEffectOp(clip.id, e), t("effects.undo.add", { name: m.name }));
    announce(t("effects.added", { name: m.name }), "polite");
  };
  const savePreset = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = withPreset(presets, presetOf(clip, newId(), trimmed));
    if (!next) return void announce(t("effects.preset.full"), "polite");
    setPresets(next);
    if (!savePresets(next)) announce(t("effects.preset.notSaved"), "polite");
    setNaming(null);
  };
  const dropPreset = (id: string) => {
    const next = withoutPreset(presets, id);
    setPresets(next);
    savePresets(next);
  };
  const transition = clip.transition ?? null;
  const project = useProjectStore((s) => s.project);
  const cut = touchingBefore(project, clip) !== null;
  const handle = cutHandleTicks(project, clip);
  const [choosing, setChoosing] = useState(part === "transition" && !!open);
  const next = cut ? null : touchingAfter(project, clip);
  const tKey = useRef<number | undefined>(undefined);
  const setTransition = (next: ClipTransition | null, key?: number) => send({ op: "set_clip_transition", clip: clip.id, transition: next }, t("effects.undo.transition"), key);
  const chose = (c: TransitionChoice) => {
    tKey.current ??= newGestureKey(); // one picking session (a slider drag, several taps in a row) is one undo step
    setTransition(transitionOfChoice(c, clip.duration), tKey.current);
  };
  const transitionName = transition ? catalog.find((m) => m.id === transition.effect)?.name ?? transition.effect : null;

  return (
    <div className="fx" data-testid="effects">
      {part !== "transition" && <>
      <ul className="fx-list" aria-label={t("effects.listLabel")}>
        {effects.map((e, i) => {
          const m = byId.get(e.effect);
          const on = e.enabled !== false; // absent = on (the file writes `enabled` only when off)
          return (
            <li key={e.id} className="fx-card" data-testid={`fx-card-${i}`} data-off={!on || undefined}>
              <div className="fx-head">
                <span className="fx-name" data-testid={`fx-name-${i}`}>{m?.name ?? e.effect}</span>
                <button type="button" className="fx-btn" aria-pressed={on} data-testid={`fx-on-${i}`} disabled={readOnly} aria-label={t("effects.toggle", { name: m?.name ?? e.effect })} title={t("effects.toggle", { name: m?.name ?? e.effect })} onClick={() => send(enableEffectOp(clip.id, e.id, !on), t("effects.undo.toggle"))}>
                  <Icon name={on ? "check" : "minus"} size={16} />
                </button>
                <button type="button" className="fx-btn" data-testid={`fx-up-${i}`} disabled={readOnly || i === 0} aria-label={t("effects.up", { name: m?.name ?? e.effect })} title={t("effects.up", { name: m?.name ?? e.effect })} onClick={() => send(moveEffectOp(clip.id, e.id, i - 1), t("effects.undo.move"))}>
                  <span className="fx-flip"><Icon name="chevronDown" size={16} /></span>
                </button>
                <button type="button" className="fx-btn" data-testid={`fx-down-${i}`} disabled={readOnly || i === effects.length - 1} aria-label={t("effects.down", { name: m?.name ?? e.effect })} title={t("effects.down", { name: m?.name ?? e.effect })} onClick={() => send(moveEffectOp(clip.id, e.id, i + 1), t("effects.undo.move"))}>
                  <Icon name="chevronDown" size={16} />
                </button>
                <button type="button" className="fx-btn" data-testid={`fx-remove-${i}`} disabled={readOnly} aria-label={t("effects.remove", { name: m?.name ?? e.effect })} title={t("effects.remove", { name: m?.name ?? e.effect })} onClick={() => send(removeEffectOp(clip.id, e.id), t("effects.undo.remove", { name: m?.name ?? e.effect }))}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
              {m ? (
                <Controls
                  clipId={clip.id}
                  effect={e}
                  manifest={m}
                  rel={rel}
                  tol={tol}
                  onClip={onClip}
                  readOnly={readOnly}
                  gesture={gesture}
                  send={send}
                  label={label}
                />
              ) : (
                <p className="fx-note" data-testid={`fx-unknown-${i}`}>{t("effects.unknown")}</p>
              )}
            </li>
          );
        })}
      </ul>
      {effects.length === 0 && !picking && <p className="fx-note" data-testid="fx-empty">{t("effects.empty")}</p>}
      <div className="fx-row">
        <button type="button" className="fx-main" data-testid="fx-add" aria-expanded={picking} disabled={readOnly || effects.length >= MAX_EFFECTS || catalog.length === 0} onClick={() => setPicking((p) => !p)}>
          <Icon name="plus" size={16} />
          <span>{t("effects.add")}</span>
        </button>
      </div>
      {picking && <EffectPicker catalog={catalog} onPick={add} focusSearch={focusSearch} />}
      <div className="fx-sub" data-testid="fx-presets">
        <h4>{t("effects.presets")}</h4>
        {naming === null ? (
          <button type="button" className="fx-main" data-testid="fx-save-preset" disabled={effects.length === 0} onClick={() => setNaming("")}>{t("effects.preset.save")}</button>
        ) : (
          <form className="fx-name-form" onSubmit={(ev) => { ev.preventDefault(); savePreset(naming); }}>
            <input type="text" className="fx-text" data-testid="fx-preset-name" aria-label={t("effects.preset.name")} placeholder={t("effects.preset.name")} maxLength={60} autoFocus value={naming} onChange={(ev) => setNaming(ev.currentTarget.value)} />
            <button type="submit" className="fx-main" data-testid="fx-preset-ok" disabled={!naming.trim()}>{t("effects.preset.ok")}</button>
            <button type="button" className="fx-main" onClick={() => setNaming(null)}>{t("effects.preset.cancel")}</button>
          </form>
        )}
        {presets.length === 0 ? <p className="fx-note">{t("effects.preset.none")}</p> : (
          <ul className="fx-presets">
            {presets.filter((p) => !p.tag).map((p) => (
              <li key={p.id} className="fx-preset" data-testid={`fx-preset-${p.name}`}>
                <button type="button" className="fx-main fx-grow" disabled={readOnly || p.effects.length === 0} onClick={() => { send(applyPresetOps(clip, p, newId), t("effects.undo.preset", { name: p.name })); announce(t("effects.preset.applied", { name: p.name }), "polite"); }}>{p.name}</button>
                <button type="button" className="fx-btn" aria-label={t("effects.preset.delete", { name: p.name })} title={t("effects.preset.delete", { name: p.name })} onClick={() => dropPreset(p.id)}><Icon name="trash" size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
      </>}
      {part !== "effects" && catalog.some((m) => m.kind === "transition") && (
        <div className="fx-sub" data-testid="fx-transition">
          <h4>{t("effects.transition")}</h4>
          {transition && (
            <p className="fx-note" data-testid="fx-transition-current">
              {t("effects.transition.current", { name: transitionName ?? "", seconds: (transition.duration / TICKS_PER_SECOND).toFixed(1) })}
            </p>
          )}
          <div className="fx-row">
            <button type="button" className="fx-main" data-testid="fx-transition-choose" aria-expanded={choosing} disabled={readOnly} onClick={() => { tKey.current = undefined; setChoosing((c) => !c); }}>
              {t(choosing ? "effects.transition.done" : transition ? "effects.transition.change" : "effects.transition.choose")}
            </button>
            {transition && (
              <button type="button" className="fx-main" data-testid="fx-transition-remove" disabled={readOnly} onClick={() => { setChoosing(false); setTransition(null); }}>
                {t("effects.transition.remove")}
              </button>
            )}
          </div>
          {choosing && <TransitionPicker catalog={[...catalog]} initial={transition ? choiceOfTransition(transition) : undefined} onChange={chose} focusSearch={focusSearch} />}
          {cut && (transition || choosing) && <p className="fx-note">{t("effects.transition.hintCut")}</p>}
          {/* UX-1: past the outgoing clip's footage its last frame is held, so any length works; say so instead of refusing. */}
          {cut && transition && handle < transition.duration && <p className="fx-note" data-testid="fx-transition-handle">{t(handle === 0 ? "effects.transition.held" : "effects.transition.handle", { seconds: (handle / TICKS_PER_SECOND).toFixed(1) })}</p>}
          {/* The first clip of a cut has nothing to come from: point at the clip after it, where the transition belongs. */}
          {!cut && next && <>
            <p className="fx-note" data-testid="fx-transition-first">{t("effects.transition.first")}</p>
            <div className="fx-row"><button type="button" className="fx-main" data-testid="fx-transition-next" onClick={() => store.setSelection(new Set([next.id]))}>{t("effects.transition.selectNext")}</button></div>
          </>}
          {!cut && !next && (transition || choosing) && <p className="fx-note">{t("effects.transition.hint")}</p>}
        </div>
      )}
    </div>
  );
}

export interface ControlsProps {
  clipId: string;
  effect: EffectInstance;
  manifest: EffectManifest;
  rel: number;
  tol: number;
  onClip: boolean;
  readOnly: boolean;
  gesture: { current: number | undefined };
  send: (op: Parameters<ReturnType<typeof useStore>["apply"]>[0], undo: string, key?: number) => void;
  label: string;
}

/** One effect's controls, generated from its manifest: a row per parameter (a colour or a point has one control per number). */
export function Controls({ clipId, effect, manifest, rel, tol, onClip, readOnly, gesture, send, label }: ControlsProps): ReactNode {
  const { t } = useI18n();
  const slots = slotsOf(manifest);
  const value = (slot: number): Animated => (effect.values ?? [])[slot] ?? { value: 0 };
  const put = (slot: number, to: Animated, key?: number) => send(setValueOp(clipId, effect.id, slot, to), label, key);
  const shown = (slot: number) => valueAt(value(slot), rel);
  const typed = (slot: number, v: number) => {
    if (!Number.isFinite(v)) return;
    put(slot, editedValue(value(slot), v, rel, tol), gesture.current);
  };
  const press = {
    onPointerDown: () => { gesture.current = newGestureKey(); },
    onPointerUp: () => { gesture.current = undefined; },
    onPointerCancel: () => { gesture.current = undefined; },
    onKeyDown: () => { gesture.current = newGestureKey(); },
    onKeyUp: () => { gesture.current = undefined; },
    onBlur: () => { gesture.current = undefined; },
  };
  const diamond = (slot: number, name: string) => {
    const on = !!keyAt(value(slot), rel, tol);
    return (
      <button type="button" className="fx-btn fx-diamond" data-testid={`fx-key-${effect.id}-${slot}`} aria-pressed={on} disabled={readOnly || !onClip} aria-label={t(on ? "effects.removeKey" : "effects.addKey", { name })} title={t(on ? "effects.removeKey" : "effects.addKey", { name })} onClick={() => put(slot, toggledKey(value(slot), rel, tol))}>
        <Diamond filled={on} />
      </button>
    );
  };
  if (manifest.id === CURVES_EFFECT) return <CurvesEditor shown={shown} typed={typed} readOnly={readOnly} gesture={gesture} newGesture={newGestureKey} />;
  /** A slider with its number and diamond for the number at `slot`. */
  const number = (slot: number, name: string, min: number, max: number, step: number, scale: number, unit: string) => {
    const v = shown(slot);
    const clamped = Math.min(max, Math.max(min, v));
    const animated = !!value(slot).keys?.length;
    return (
      <div className="fx-field" key={slot} data-animated={animated || undefined}>
        <span className="fx-label">{name}</span>
        <input
          type="range" className="fx-slider" data-testid={`fx-slider-${effect.id}-${slot}`} aria-label={name} disabled={readOnly}
          min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)} value={clamped * scale}
          style={{ "--p": `${max > min ? ((clamped - min) / (max - min)) * 100 : 0}%` } as CSSProperties}
          {...press}
          onChange={(ev) => typed(slot, Number(ev.currentTarget.value) / scale)}
        />
        <input
          type="number" className="fx-num" data-testid={`fx-num-${effect.id}-${slot}`} aria-label={t("effects.valueOf", { name })} disabled={readOnly}
          min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)}
          value={Number((v * scale).toFixed(3))}
          {...press}
          onChange={(ev) => { const n = Number(ev.currentTarget.value); if (ev.currentTarget.value !== "" && Number.isFinite(n)) typed(slot, Math.min(max, Math.max(min, n / scale))); }}
        />
        <span className="fx-unit" aria-hidden="true">{unit}</span>
        {diamond(slot, name)}
      </div>
    );
  };
  return (
    <div className="fx-controls">
      {manifest.params.map((p, i) => {
        const slot = slots[i]!;
        switch (p.type) {
          case "float":
          case "angle": {
            const scale = p.ui.display_scale ?? 1;
            return number(slot, p.name, p.min ?? 0, p.max ?? 1, p.step ?? 0.01, scale, p.type === "angle" ? "°" : p.ui.unit ?? "");
          }
          case "bool":
            return (
              <label className="fx-field fx-check" key={slot}>
                <input type="checkbox" data-testid={`fx-check-${effect.id}-${slot}`} disabled={readOnly} checked={shown(slot) >= 0.5} onChange={(ev) => put(slot, { value: ev.currentTarget.checked ? 1 : 0 })} />
                <span className="fx-label">{p.name}</span>
              </label>
            );
          case "choice":
            return (
              <label className="fx-field" key={slot}>
                <span className="fx-label">{p.name}</span>
                <select data-testid={`fx-choice-${effect.id}-${slot}`} disabled={readOnly} value={Math.round(shown(slot))} onChange={(ev) => put(slot, { value: Number(ev.currentTarget.value) })}>
                  {(p.options ?? []).map((o, n) => <option key={o.id} value={n}>{o.name}</option>)}
                </select>
              </label>
            );
          case "colour": {
            const c = [0, 1, 2, 3].map((n) => shown(slot + n));
            return (
              <div className="fx-field" key={slot}>
                <span className="fx-label">{p.name}</span>
                <input
                  type="color" className="fx-colour" data-testid={`fx-colour-${effect.id}-${slot}`} aria-label={p.name} disabled={readOnly}
                  value={colourHex(c[0]!, c[1]!, c[2]!)}
                  onChange={(ev) => {
                    const [r, g, b] = parseColour(ev.currentTarget.value);
                    // One op per channel; a drag of the picker is one undo step (they share the gesture key).
                    gesture.current ??= newGestureKey();
                    send({ op: "batch", ops: [setValueOp(clipId, effect.id, slot, { value: r }), setValueOp(clipId, effect.id, slot + 1, { value: g }), setValueOp(clipId, effect.id, slot + 2, { value: b })] }, label, gesture.current);
                  }}
                  onBlur={() => { gesture.current = undefined; }}
                />
                {number(slot + 3, t("effects.alpha"), 0, 1, 0.01, 100, "%")}
              </div>
            );
          }
          case "point":
            return (
              <div className="fx-group" key={slot} role="group" aria-label={p.name}>
                {number(slot, `${p.name} ${t("effects.x")}`, 0, 1, 0.01, 100, "%")}
                {number(slot + 1, `${p.name} ${t("effects.y")}`, 0, 1, 0.01, 100, "%")}
              </div>
            );
          case "lut":
            // a .cube colour cube (dims 3) is imported from a file; curves (dims 1) belong to their own effect's editor
            return p.dims === 3 ? <LutPicker key={`lut-${slot}-${i}`} clipId={clipId} effect={effect} manifest={manifest} readOnly={readOnly} send={send} label={t("effects.lut.undo")} /> : null;
          default:
            return null;
        }
      })}
    </div>
  );
}
