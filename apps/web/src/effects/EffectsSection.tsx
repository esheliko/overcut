import { touchSlide } from "../inspector/touchSlide";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { newId, type Animated, type Clip, type ClipTransition, type EffectInstance, type EffectManifest, type MediaRef, type Op } from "@app/engine-client";
import { useI18n } from "../i18n";
import { NumberField } from "../inspector/NumberField";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { relativeTicks, ticksPerFrame } from "../inspector/keyframeModel";
import { useEffectCatalog } from "./catalog";
import {
  MAX_EFFECTS, addEffectOp, colourHex, editedValue, enableEffectOp, keyAt, moveEffectOp, newEffectFromCatalogue, parseColour, presetOf, replaceWithPresetOps,
  removeEffectOp, setValueOp, slotsOf, toggledKey, valueAt, choiceOfTransition, cutClips, cutHandleTicks, effectToClipsOps, pictureClips, transitionToCutsOps, touchingAfter, touchingBefore, transitionOfChoice, type Preset,
} from "./effectsModel";
import { CurvesEditor } from "./CurvesEditor";
import { CURVES_EFFECT } from "./curvesModel";
import { TransitionPicker } from "../transitions/TransitionPicker";
import type { TransitionChoice } from "../transitions/model";
import { EffectPicker } from "./EffectPicker";
import { LutPicker } from "../luts/LutPicker";
import { loadPresets, renamedPreset, savePresets, withPreset, withoutPreset } from "./presets";
import { PresetRename } from "./PresetRename";
import { firstControlOf, useFocusAfter } from "./focusAfter";
import { startPick, cancelPick, usePicking, useCanPick } from "./eyedropper";
import { useReveal } from "./revealHook";
import { applyToAll } from "./applyAll";
import { COMMAND_EVENT } from "../commands/palette";
import { clipboardState } from "../commands/availability";
import "./effects.css";

const TICKS_PER_SECOND = 705_600_000;
/** FU-18: the media and the second of its own time that is under the playhead (held at the clip's ends), for the tiles to draw. Null for a clip with no
 *  media or a reversed one (its window is stored mirrored): those tiles use the poster. Speed is not applied: the frame is near enough for a tile. */
export const frameUnderPlayhead = (media: MediaRef | undefined, clip: Clip, rel: number): { media: MediaRef; seconds: number } | null =>
  media && clip.source_in >= 0 ? { media, seconds: (clip.source_in + Math.max(0, Math.min(rel, clip.duration - 1))) / TICKS_PER_SECOND } : null;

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
  /** The one effect whose controls show (lane R): the last one when the panel opens, then the one just added or tapped. */
  const [openId, setOpenId] = useState<string | null>(() => clip.effects?.at(-1)?.id ?? null);
  const gesture = useRef<number | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter(root);
  const byId = useMemo(() => new Map(catalog.map((m) => [m.id, m])), [catalog]);
  const effects = clip.effects ?? [];
  const tol = rate ? ticksPerFrame(rate) / 2 : 1;
  const rel = rate ? relativeTicks(clip, playhead, rate) : 0;
  const onClip = rel >= 0 && rel < clip.duration;
  const label = t("effects.undo.change");
  const reveal = useReveal();
  // M4 UX rethink: every change here also brings the clip under the playhead, so the preview shows it (a transition: half way through it).
  const send = (op: Parameters<typeof store.apply>[0], undo: string, key?: number, at: Clip = clip) => void Promise.resolve(store.apply(op, key, undo)).then(() => reveal(at, part === "transition" ? "transition" : "look"));
  const [, setHeld] = useState(0); // Paste wakes up once Copy has something (the clipboard is not React state)
  const fire = (act: "copy" | "paste") => { window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "fxClipboard", act } })); setHeld((n) => n + 1); if (act === "paste") reveal(clip); };
  const add = (m: EffectManifest) => {
    setPicking(false);
    const e = newEffectFromCatalogue(m, newId());
    setOpenId(e.id);
    send(addEffectOp(clip.id, e), t("effects.undo.add", { name: m.name }));
    focusAfter(firstControlOf(e.id)); // UX-5: the keyboard lands on the new effect's first control, not the page start
    announce(t("effects.added", { name: m.name }), "polite");
  };
  const savePreset = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = withPreset(presets, presetOf(clip, newId(), trimmed));
    if (!next) return void announce(t("effects.preset.full"), "polite");
    setPresets(next);
    if (!savePresets(next)) announce(t("effects.preset.notSaved"), "polite");
    else announce(t("effects.preset.saved", { name: trimmed }), "polite");
    setNaming(null);
  };
  const renamePreset = (id: string, name: string) => {
    const next = renamedPreset(presets, id, name);
    setPresets(next);
    savePresets(next);
    announce(t("effects.preset.renamed", { name: name.trim() }), "polite");
  };
  const dropPreset = (id: string) => {
    const next = withoutPreset(presets, id);
    setPresets(next);
    savePresets(next);
  };
  const ownPresets = presets.filter((p) => !p.tag); // saved looks (tag "look") belong to the Colour section
  const project = useProjectStore((s) => s.project);
  const ownCut = touchingBefore(project, clip) !== null;
  const next = ownCut ? null : touchingAfter(project, clip);
  // EP-15: the first clip of a cut (nothing right before it, a clip right after) picks the transition across the cut after it, as a
  // CapCut user expects from "select clip 1, Transition". "At the start of this clip" keeps the fade in from nothing; it is the
  // default only when the clip already has one.
  const [atStart, setAtStart] = useState(() => !!clip.transition);
  const [shownId, setShownId] = useState(clip.id);
  if (shownId !== clip.id) { setShownId(clip.id); setAtStart(!!clip.transition); }
  const into = next && !atStart ? next : null;
  const target = into ?? clip;
  const transition = target.transition ?? null;
  const cut = into !== null || ownCut;
  const handle = cutHandleTicks(project, target);
  const tKey = useRef<number | undefined>(undefined);
  const setTransition = (tr: ClipTransition | null, key?: number) => send({ op: "set_clip_transition", clip: target.id, transition: tr }, t("effects.undo.transition"), key, target);
  const chose = (c: TransitionChoice) => {
    const first = tKey.current === undefined;
    tKey.current ??= newGestureKey(); // one picking session (a slider drag, several taps in a row) is one undo step
    const tr = transitionOfChoice(c, target.duration);
    setTransition(tr, tKey.current);
    if (first && tr) announce(t("effects.say.transition", { name: catalog.find((m) => m.id === tr.effect)?.name ?? tr.effect }), "polite");
  };
  /** M5A-12: the chosen transition on every cut of the video; M5A-2: an effect on every clip. One undo step each, with a note that carries Undo. */
  const cutsOthers = cutClips(project).filter((c) => c.id !== target.id).length;
  const transitionToAll = () => {
    if (!transition) return;
    const ops = transitionToCutsOps(project, choiceOfTransition(transition));
    const n = ops.length;
    void applyToAll(store, ops, n, t(n === 1 ? "effects.all.cutsDone.one" : "effects.all.cutsDone", { n }), t("effects.all.undoCuts"), t("effects.all.undo"), t("effects.all.none")).then(() => reveal(target, "transition"));
  };
  const allClips = pictureClips(project);
  const effectToAll = (e: EffectInstance, name: string) => {
    const ops = effectToClipsOps(allClips, { id: clip.id, effect: e }, newId);
    const n = ops.length;
    void applyToAll(store, ops, n, t(n === 1 ? "effects.all.effectDone.one" : "effects.all.effectDone", { name, n }), t("effects.all.undoEffect"), t("effects.all.undo"), t("effects.all.none"));
  };
  const transitionName = transition ? catalog.find((m) => m.id === transition.effect)?.name ?? transition.effect : null;

  const transHead = transition ? (
    <div className="fx-trans-now" data-testid="fx-transition-pin">
      <p className="fx-trans-name" data-testid="fx-transition-current">{t("effects.transition.current", { name: transitionName ?? "", seconds: (transition.duration / TICKS_PER_SECOND).toFixed(1) })}</p>
      {cutsOthers > 0 && !readOnly && (
        <button type="button" className="fx-btn fx-all-pin" data-testid="fx-transition-all" title={t("effects.all.hintCuts")} onClick={transitionToAll}>
          <Icon name="copy" size={16} />
          <span>{t("effects.all.cuts")}</span>
        </button>
      )}
      <button type="button" className="fx-btn" data-testid="fx-transition-remove" disabled={readOnly} aria-label={t("effects.transition.remove")} title={t("effects.transition.remove")} onClick={() => { tKey.current = undefined; setTransition(null); }}>
        <Icon name="trash" size={16} />
      </button>
    </div>
  ) : null;

  return (
    <div className="fx" data-testid="effects" ref={root} data-bare={effects.length === 0 && picking && !clipboardState.effects ? "" : undefined}>
      {part !== "transition" && <>
      <ul className="fx-list" aria-label={t("effects.listLabel")}>
        {effects.map((e, i) => {
          const m = byId.get(e.effect);
          const name = m?.name ?? e.effect;
          const on = e.enabled !== false; // absent = on (the file writes `enabled` only when off)
          const isOpen = openId === e.id || (openId !== null && i === effects.length - 1 && !effects.some((x) => x.id === openId)); // the open one went (pasted over, removed): the last opens
          const keyed = (e.values ?? []).some((v) => (v.keys?.length ?? 0) > 0);
          return (
            <li key={e.id} className="fx-card fx-foldable" data-testid={`fx-card-${i}`} data-effect-id={e.id} data-off={!on || undefined} data-open={isOpen || undefined}>
              {/* Lane R (FD4-6): a folded effect is one 44 px row, so a stack of 3 or 4 stays in view with Add effect and Presets below it; one is open at a time. */}
              <div className="fx-head">
                <button type="button" className="fx-fold" data-testid={`fx-fold-${i}`} aria-expanded={isOpen} title={t(isOpen ? "effects.fold" : "effects.unfold", { name })} onClick={() => setOpenId(isOpen ? null : e.id)}>
                  <span className="fx-chev" aria-hidden="true"><Icon name="chevronDown" size={16} /></span>
                  <span className="fx-name" data-testid={`fx-name-${i}`}>{name}</span>
                  {keyed && <span className="fx-keyed" title={t("effects.animated")}><Diamond filled /><span className="sr-only">{t("effects.animated")}</span></span>}
                </button>
                <button type="button" className="fx-btn" aria-pressed={on} data-testid={`fx-on-${i}`} disabled={readOnly} aria-label={t("effects.toggle", { name })} title={t("effects.toggle", { name })} onClick={() => { send(enableEffectOp(clip.id, e.id, !on), t("effects.undo.toggle")); announce(t(on ? "effects.say.off" : "effects.say.on", { name }), "polite"); }}>
                  <Icon name={on ? "check" : "minus"} size={16} />
                </button>
                <button type="button" className="fx-btn" data-testid={`fx-remove-${i}`} disabled={readOnly} aria-label={t("effects.remove", { name })} title={t("effects.remove", { name })} onClick={() => { send(removeEffectOp(clip.id, e.id), t("effects.undo.remove", { name })); announce(t("effects.say.removed", { name }), "polite"); }}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
              {isOpen && <>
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
                {allClips.length > 1 && (
                  <button type="button" className="fx-main fx-all" data-testid={`fx-all-${i}`} disabled={readOnly} title={t("effects.all.hint")} onClick={() => effectToAll(e, name)}>
                    <Icon name="copy" size={16} />
                    <span>{t("effects.all.clips")}</span>
                  </button>
                )}
                {effects.length > 1 && (
                  <div className="fx-order">
                    <button type="button" className="fx-main fx-small" data-testid={`fx-up-${i}`} disabled={readOnly || i === 0} onClick={() => send(moveEffectOp(clip.id, e.id, i - 1), t("effects.undo.move"))}>
                      <span className="fx-flip"><Icon name="chevronDown" size={16} /></span>
                      <span>{t("effects.upShort")}</span><span className="sr-only"> {name}</span>
                    </button>
                    <button type="button" className="fx-main fx-small" data-testid={`fx-down-${i}`} disabled={readOnly || i === effects.length - 1} onClick={() => send(moveEffectOp(clip.id, e.id, i + 1), t("effects.undo.move"))}>
                      <Icon name="chevronDown" size={16} />
                      <span>{t("effects.downShort")}</span><span className="sr-only"> {name}</span>
                    </button>
                  </div>
                )}
              </>}
            </li>
          );
        })}
      </ul>
      {effects.length === 0 && !picking && <p className="fx-note" data-testid="fx-empty">{t("effects.empty")}</p>}
      <div className="fx-row fx-addrow">
        <button type="button" className="fx-main fx-grow" data-testid="fx-add" aria-expanded={picking} disabled={readOnly || effects.length >= MAX_EFFECTS || catalog.length === 0} onClick={() => setPicking((p) => !p)}>
          {/* Audit 2 L6: with the list open below (often under the fold of a half-height sheet) the button said "Add effect" and a tap CLOSED the list,
              so it seemed to do nothing. Open, it says what a tap does: hide the list. */}
          {picking ? <span className="fx-flip"><Icon name="chevronDown" size={16} /></span> : <Icon name="plus" size={16} />}
          <span>{t(picking ? "effects.hideList" : "effects.add")}</span>
        </button>
        {/* M4 UX rethink: copy and paste sit with the stack they copy (they were in a "More" tab, and before that palette-only, FP5-6). */}
        <button type="button" className="fx-main" data-testid="fx-copy" disabled={effects.length === 0} aria-label={t("fxtool.more.copy")} title={t("fxtool.more.copy")} onClick={() => fire("copy")}>
          <Icon name="copy" size={20} />
        </button>
        <button type="button" className="fx-main" data-testid="fx-paste" disabled={readOnly || !clipboardState.effects} aria-label={t("fxtool.more.paste")} title={t("fxtool.more.paste")} onClick={() => fire("paste")}>
          <Icon name="paste" size={20} />
        </button>
      </div>
      {picking && <EffectPicker catalog={catalog} onPick={add} focusSearch={focusSearch} media={project?.media.find((x) => x.id === clip.media) ?? null} at={frameUnderPlayhead(project?.media.find((x) => x.id === clip.media), clip, rel)} />}
      {/* FP4-10 (lane R): nothing to save and nothing saved: no Presets block at all. Otherwise the empty list says what a preset is for. */}
      {(effects.length > 0 || ownPresets.length > 0) && <div className="fx-sub" data-testid="fx-presets">
        <h4>{t("effects.presets")}</h4>
        {naming === null ? (
          <button type="button" className="fx-main" data-testid="fx-save-preset" disabled={effects.length === 0} onClick={() => setNaming("")}>{t("effects.preset.save")}</button>
        ) : (
          <form className="fx-name-form" onSubmit={(ev) => { ev.preventDefault(); savePreset(naming); }}>
            <input dir="auto" type="text" className="fx-text" data-testid="fx-preset-name" aria-label={t("effects.preset.name")} placeholder={t("effects.preset.name")} maxLength={60} autoFocus value={naming} onChange={(ev) => setNaming(ev.currentTarget.value)} />
            <button type="submit" className="fx-main" data-testid="fx-preset-ok" disabled={!naming.trim()}>{t("effects.preset.ok")}</button>
            <button type="button" className="fx-main" onClick={() => setNaming(null)}>{t("effects.preset.cancel")}</button>
          </form>
        )}
        {ownPresets.length === 0 ? <p className="fx-note" data-testid="fx-presets-none">{t("effects.preset.none")}</p> : (
          <ul className="fx-presets">
            {ownPresets.map((p) => (
              <li key={p.id} className="fx-preset" data-testid={`fx-preset-${p.name}`}>
                <button type="button" className="fx-main fx-grow" disabled={readOnly || p.effects.length === 0} onClick={() => { const got: { first?: string } = {}; const mint = () => { const id = newId(); got.first ??= id; return id; }; send(replaceWithPresetOps(clip, p, mint), t("effects.undo.preset", { name: p.name })); setOpenId(got.first ?? null); if (got.first) focusAfter(firstControlOf(got.first)); announce(t("effects.preset.applied", { name: p.name }), "polite"); }}>{p.name}</button>
                <PresetRename name={p.name} onRename={(n) => renamePreset(p.id, n)} />
                <button type="button" className="fx-btn" aria-label={t("effects.preset.delete", { name: p.name })} title={t("effects.preset.delete", { name: p.name })} onClick={() => dropPreset(p.id)}><Icon name="trash" size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>}
      </>}
      {part !== "effects" && catalog.some((m) => m.kind === "transition") && (
        <div className="fx-sub fx-trans" data-testid="fx-transition">
          {/* M4 UX rethink: what is set comes first (its name, Duration, Ease, Remove), the list to change it follows, always open: no "Choose",
              "Close the list" or fold to learn, and Duration is never below 20 cards. The first clip of a cut works on the cut after it, or (one tap) on its own start: a fade in from nothing (EP-15). */}
          {next && (
            <div className="fx-trans-at" role="group" aria-label={t("effects.transition.at")} data-testid="fx-transition-first">
              <button type="button" className="fx-chip" aria-pressed={!atStart} data-testid="fx-transition-into" onClick={() => { tKey.current = undefined; setAtStart(false); }}>{t("effects.transition.atNext")}</button>
              <button type="button" className="fx-chip" aria-pressed={atStart} data-testid="fx-transition-start" onClick={() => { tKey.current = undefined; setAtStart(true); }}>{t("effects.transition.atStart")}</button>
            </div>
          )}
          {/* M5F-3 (lane Z): the picked transition's name, "Apply to all cuts" and Remove are pinned with Duration (inside the picker's sticky
              block) so they stay in sight after a pick; read-only has no picker, so there they sit in the flow. */}
          {transition ? (readOnly ? transHead : null) : <p className="fx-note" data-testid="fx-transition-none">{t(into ? "effects.transition.pickNext" : cut ? "effects.transition.pick" : next ? "effects.transition.fromNothing" : "effects.transition.hint")}</p>}
          {cut && transition && handle < transition.duration && <p className="fx-note" data-testid="fx-transition-handle">{t(handle === 0 ? "effects.transition.held" : "effects.transition.handle", { seconds: (handle / TICKS_PER_SECOND).toFixed(1) })}</p>}
          {!readOnly && <TransitionPicker key={target.id} catalog={[...catalog]} initial={transition ? choiceOfTransition(transition) : undefined} onChange={chose} focusSearch={focusSearch} head={transition ? transHead : undefined} onBegin={() => { tKey.current = undefined; }} mediaTo={project?.media.find((x) => x.id === target.media) ?? null} mediaFrom={(() => { const prev = touchingBefore(project, target); return prev ? project?.media.find((x) => x.id === prev.media) ?? null : null; })()} />}
        </div>
      )}
    </div>
  );
}

const CHROMA_KEY = "overcut.chroma-key";

/**
 * "Pick from picture" (UX-6): while it runs the effect is switched off so the picture shows the screen's own colour, the person clicks it in the
 * preview, and the effect comes back on with that colour. Switching off, picking and the new colour are one undo step.
 */
function PickButton({ clipId, effect, slot, name, readOnly, send }: { clipId: string; effect: EffectInstance; slot: number; name: string; readOnly: boolean; send: ControlsProps["send"] }): ReactNode {
  const { t } = useI18n();
  const picking = usePicking();
  const can = useCanPick();
  const was = useRef(true);
  const mine = useRef(false);
  useEffect(() => () => { if (mine.current) cancelPick(); }, []);
  const run = async () => {
    if (picking) return void cancelPick();
    const undo = t("effects.pick.undo", { name });
    const key = newGestureKey();
    was.current = effect.enabled !== false;
    if (was.current) send(enableEffectOp(clipId, effect.id, false), undo, key);
    mine.current = true;
    const rgb = await startPick();
    mine.current = false;
    const ops: Op[] = [];
    if (was.current) ops.push(enableEffectOp(clipId, effect.id, true));
    if (rgb) ops.push(setValueOp(clipId, effect.id, slot, { value: rgb[0] }), setValueOp(clipId, effect.id, slot + 1, { value: rgb[1] }), setValueOp(clipId, effect.id, slot + 2, { value: rgb[2] }));
    if (ops.length) send({ op: "batch", ops }, undo, key);
    announce(t(rgb ? "effects.pick.done" : "effects.pick.failed", { name }), "polite");
  };
  return (
    <button type="button" className="fx-main fx-pickbtn" data-testid={`fx-pick-colour-${effect.id}`} aria-pressed={picking} disabled={readOnly || (!can && !picking)} onClick={() => void run()}>
      <Icon name="eyedropper" size={16} />
      <span>{t(picking ? "effects.pick.cancel" : "effects.pick.start")}</span>
    </button>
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
  const slide = useRef<Parameters<typeof touchSlide>[0]["current"]>(null); // a touch drag along a slider track (inspector/touchSlide.ts, M5P-4)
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
      <button type="button" className="fx-btn fx-diamond" data-testid={`fx-key-${effect.id}-${slot}`} aria-pressed={on} disabled={readOnly || !onClip} aria-label={t(on ? "effects.removeKey" : "effects.addKey", { name })} title={t(on ? "effects.removeKey" : "effects.addKey", { name })} onClick={() => { put(slot, toggledKey(value(slot), rel, tol)); announce(t(on ? "keyframe.say.removed" : "keyframe.say.added", { name }), "polite"); }}>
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
      <div className="fx-field" key={slot} data-animated={animated || undefined} {...(readOnly ? {} : touchSlide(slide, { begin: () => { gesture.current = newGestureKey(); }, set: (x) => typed(slot, x / scale), end: () => { gesture.current = undefined; } }))}>
        <span className="fx-label">{name}</span>
        <input
          type="range" className="fx-slider" data-testid={`fx-slider-${effect.id}-${slot}`} aria-label={name} disabled={readOnly}
          min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)} value={clamped * scale}
          style={{ "--p": `${max > min ? ((clamped - min) / (max - min)) * 100 : 0}%` } as CSSProperties}
          {...press}
          onChange={(ev) => typed(slot, Number(ev.currentTarget.value) / scale)}
        />
        <NumberField
          className="fx-num" data-testid={`fx-num-${effect.id}-${slot}`} aria-label={t("effects.valueOf", { name })} disabled={readOnly}
          min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)}
          value={Number((v * scale).toFixed(3))}
          {...press}
          onCommit={(n) => typed(slot, Math.min(max, Math.max(min, n / scale)))}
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
            const keyed = manifest.id === CHROMA_KEY; // a key colour has no opacity (FP4-9), and it can be picked from the picture (UX-6)
            return (
              <div className="fx-field fx-field-colour" key={slot} data-keyed={keyed || undefined}>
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
                {keyed ? <PickButton clipId={clipId} effect={effect} slot={slot} name={p.name} readOnly={readOnly} send={send} /> : number(slot + 3, t("effects.alpha"), 0, 1, 0.01, 100, "%")}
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
