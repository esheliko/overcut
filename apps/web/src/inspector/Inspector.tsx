import { useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { nestCommand } from "../nested/NestBar";
import type { BlendMode, Clip, ClipTransform, Fit, Op, Project } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useProjectStore, useStore } from "../store/projectStore";
import { blankColourOf } from "../timeline/blank";
import { BlankSwatches } from "../timeline/BlankSwatches";
import { intentOf, slideValue, touchSlide } from "./touchSlide";
import { cornerPlacement, isIdentity, newGestureKey, setField, setFields, setFit, toggleFlip, valuesOf, RESET, rangeOf, type Corner, type NumKey, fullyOff } from "./transformModel";
import { pictureSize } from "../media/pictureSizes";
import { announce } from "../a11y/announcer";
import { SpeedSection } from "./Speed";
import { AudioControls } from "./AudioControls";
import { pickedClips, selectionCount, selectionText } from "./detailsModel";
import { speedTarget } from "./speedModel";
import { PROPS_OF, TRANSFORM_GROUP, easingId, easingOps, groupKeyOps, keyNear, keyState, neighbourKey, relativeTicks, setKeyOps, ticksPerFrame, ticksToFrame, toggleKeyOps } from "./keyframeModel";
import { withKey } from "../commands/keymap";
import { canvasSummary } from "../canvas";
import { clipCount, timelineEnd } from "../media/plan";
import { TICKS_PER_SECOND, timecodeHMS } from "../preview/timing";
import { EasingMenu } from "./EasingMenu";
import { KeyframeGraph } from "../keyframes/KeyframeGraph";
import { requestEffects } from "../effects/effectsTool";
import { useEffectCatalog } from "../effects/catalog";
import { LengthRow } from "./LengthRow";
import { ProxyRow } from "./ProxyRow";
import "./inspector.css";

/** The one selected video clip, or null (nothing, several, or an audio clip). */
/** Blend modes in the order the picker lists them (T1-07). */
const BLEND_MODES: BlendMode[] = ["normal", "multiply", "screen", "overlay", "darken", "lighten", "add", "soft_light", "difference"];

/** The diamond's tooltip; opacity's also names the keyboard command (`clip.keyframeAtPlayhead`). */
const diamondTitle = (field: string, text: string): string => (field === "opacity" ? withKey(text, "clip.keyframeAtPlayhead") : text);

export function selectedVideoClip(project: Project | null, selection: ReadonlySet<string>): Clip | null {
  if (!project || selection.size === 0) return null;
  const seq = project.sequences[0];
  if (!seq) return null;
  let found: Clip | null = null;
  for (const tr of seq.tracks) {
    if (tr.kind !== "video" && tr.kind !== "text") continue; // a title moves, scales and fades like a picture (M3 T1-03)
    for (const c of tr.clips) {
      if (!selection.has(c.id)) continue;
      if (found) return null;
      found = c;
    }
  }
  return found;
}

/**
 * Sends the edit of a whole transform for `clip` (`set_clip_transform`); edits that share a `key` are one undo step. A number that changed
 * on an animated property is not written as its static value but as a keyframe at the playhead (so a handle drag or field edit on an
 * animated clip updates the key there, M2-004).
 */
export function useTransformEdit() {
  const store = useStore();
  const { t } = useI18n();
  return (clip: string, next: ClipTransform, key?: number, label?: string) => { // label: what history calls the step (M2.1-UX-14: "clip position" for a handle drag), else "clip transform"
    const s = store.getState();
    const c = selectedVideoClip(s.project, new Set([clip]));
    const rate = s.project?.sequences[0]?.frame_rate;
    const cur = c?.transform;
    const animated = c && rate && cur ? NUM_KEYS.filter((k) => cur[k]?.keys?.length && next[k]?.value !== cur[k]?.value) : [];
    if (!c || !rate || animated.length === 0) return void store.apply({ op: "set_clip_transform", clip, transform: next }, key, label ?? t("inspector.undoLabel"));
    const rel = relativeTicks(c, s.playhead, rate);
    const keyed: ClipTransform = { ...next };
    const ops: Op[] = [];
    for (const k of animated) {
      keyed[k] = cur![k];
      ops.push(...setKeyOps(clip, cur, [k], rel, next[k]!.value, ticksPerFrame(rate) / 2));
    }
    const rest = JSON.stringify(keyed) !== JSON.stringify(cur);
    void store.apply(rest ? [{ op: "set_clip_transform", clip, transform: keyed }, ...ops] : ops, key, label ?? t("inspector.undoLabel"));
  };
}

const NUM_KEYS: NumKey[] = ["position_x", "position_y", "scale_x", "scale_y", "rotation", "opacity", "crop_left", "crop_top", "crop_right", "crop_bottom"];
const PCT = 100;
/** `smin`/`smax`: the slider's everyday range in display units (the number field still accepts the whole engine range). */
interface FieldDef { key: NumKey; label: string; unit: "%" | "°"; mul: number; step: number; smin: number; smax: number }
const FIELDS: FieldDef[] = [
  { key: "position_x", label: "inspector.x", unit: "%", mul: PCT, step: 1, smin: -100, smax: 100 },
  { key: "position_y", label: "inspector.y", unit: "%", mul: PCT, step: 1, smin: -100, smax: 100 },
  { key: "scale_x", label: "inspector.scale", unit: "%", mul: PCT, step: 5, smin: 1, smax: 400 },
  { key: "rotation", label: "inspector.rotation", unit: "°", mul: 1, step: 1, smin: -180, smax: 180 },
  { key: "opacity", label: "inspector.opacity", unit: "%", mul: PCT, step: 5, smin: 0, smax: 100 },
];
const CROPS: FieldDef[] = [
  { key: "crop_left", label: "inspector.cropLeft", unit: "%", mul: PCT, step: 1, smin: 0, smax: 95 },
  { key: "crop_top", label: "inspector.cropTop", unit: "%", mul: PCT, step: 1, smin: 0, smax: 95 },
  { key: "crop_right", label: "inspector.cropRight", unit: "%", mul: PCT, step: 1, smin: 0, smax: 95 },
  { key: "crop_bottom", label: "inspector.cropBottom", unit: "%", mul: PCT, step: 1, smin: 0, smax: 95 },
];
const FITS: Fit[] = ["contain", "cover", "stretch"];

/** One diamond outline / filled; `state` decides which (the colour and the aria state say the same in words). */
function Diamond({ filled }: { filled: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M12 3 21 12 12 21 3 12Z" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

/** Details of the selected clip: collapsible sections (Transform, Opacity, Crop & flip, Speed), each value a slider plus a scrubbable number with its keyframe diamond. Every field editing session (focus to blur, or one slider drag) is one undo step. */
export function Inspector(): ReactNode {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const clip = selectedVideoClip(project, selection);
  if (clip && project) return <InspectorFields clip={clip} rate={project.sequences[0]!.frame_rate} />;
  const picked = pickedClips(project, selection);
  if (picked.length > 0) {
    // Not one picture: several clips (or one sound). The words and the number are the toolbar chip's (`selectionText`), so the two always agree.
    const sounds = project?.sequences[0]?.tracks.flatMap((tr) => tr.clips.filter((c) => selection.has(c.id) && tr.kind === "audio")) ?? [];
    const allSound = sounds.length === picked.length;
    const pictures = project?.sequences[0]?.tracks.filter((tr) => tr.kind === "video" || tr.kind === "text").flatMap((tr) => tr.clips.filter((c) => selection.has(c.id))) ?? [];
    if (picked.length > 1) return <><EmptyCard testId="insp-multi" icon="duplicate" title={selectionText(t, selectionCount(picked))} text={t(allSound ? "inspector.multiAudio" : "inspector.multiHint")} />{allSound && <AudioControls clips={sounds} />}{pictures.length > 1 && <FxLink />}</>;
    return <><EmptyCard testId="insp-audio" icon="audio" title={t("inspector.audio")} text={t("inspector.audioHint")} /><AudioControls clips={sounds} /></>;
  }
  return <>{project ? <ProjectInfo project={project} /> : <p className="insp-empty">{t("inspector.none")}</p>}</>;
}

function EmptyCard({ icon, title, text, testId }: { icon: "duplicate" | "audio"; title: string; text: string; testId: string }): ReactNode {
  return (
    <div className="insp-state" data-testid={testId}>
      <span className="insp-state-ic" aria-hidden="true"><Icon name={icon} size={24} /></span>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}

/** Opens the canvas dialog (size, frame rate, background) that the preview's ratio chip opens; App listens. */
export const CANVAS_EVENT = "overcut:open-canvas";
const openCanvas = (): void => { window.dispatchEvent(new Event(CANVAS_EVENT)); };

/** Nothing selected: what the project is, so the Details panel is never an empty column. */
function ProjectInfo({ project }: { project: Project }) {
  const { t } = useI18n();
  const seq = project.sequences[0];
  if (!seq) return null;
  const frames = Math.round((timelineEnd(project) * seq.frame_rate.num) / (TICKS_PER_SECOND * seq.frame_rate.den));
  return (
    <>
    {/* r15 (customer: "why is it there if I can't change anything"): say what selecting does, and let the project rows that CAN change open their editor. */}
    <div className="insp-pick insp-nothing" data-testid="insp-nothing">
      <strong>{t(clipCount(project) === 0 ? "inspector.noneEmpty.title" : "inspector.none.title")}</strong>
      <p className="insp-empty">{t(clipCount(project) === 0 ? "inspector.noneEmpty" : "inspector.none")}</p>
      {/* M4 UX-2: where effects, transitions and looks are (the audit's first-timers never found them from here). */}
      {clipCount(project) > 0 && <button type="button" className="insp-info-edit insp-fx-hint" data-testid="insp-fx-hint" onClick={() => requestEffects({ tab: "effects" })}><Icon name="effects" size={16} /><span>{t("inspector.fxHint")}</span><Icon name="chevronRight" size={16} /></button>}
    </div>
    <dl className="insp-info" data-testid="insp-project-info">
      <div><dt>{t("inspector.info.canvas")}</dt><dd><button type="button" className="insp-info-edit" onClick={openCanvas} data-testid="insp-canvas-edit"><bdi dir="ltr">{canvasSummary(seq.resolution, seq.frame_rate)}</bdi><Icon name="chevronRight" size={16} /></button></dd></div>
      <div><dt>{t("inspector.info.background")}</dt><dd data-testid="insp-background"><button type="button" className="insp-info-edit" onClick={openCanvas}>{t(`canvas.bg.${seq.background?.mode ?? "black"}`)}<Icon name="chevronRight" size={16} /></button></dd></div>
      <div><dt>{t("inspector.info.length")}</dt><dd>{timecodeHMS(frames, seq.frame_rate)}</dd></div>
      <div><dt>{t("inspector.info.clips")}</dt><dd>{clipCount(project)}</dd></div>
    </dl>
    </>
  );
}

/** The fields. Only this part follows the playhead, and only as the clip-relative time clamped to just outside the clip: while the playhead is elsewhere nothing here re-renders. */
/** R6: the typed text stays while it is not a number yet ("-", "1.") or still says the value shown; a clamp, undo or scrub shows the real value. */
function keepDraft(text: string, shown: string | number, step: number | string | undefined): boolean {
  const n = Number(text);
  if (text === "" || !Number.isFinite(n)) return true;
  return Math.abs(n - Number(shown)) <= (Number(step) || 1);
}

const CORNERS: readonly Corner[] = ["tl", "tr", "bl", "br"];

function InspectorFields({ clip, rate }: { clip: NonNullable<ReturnType<typeof selectedVideoClip>>; rate: Project["sequences"][number]["frame_rate"] }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const readOnly = useProjectStore((s) => s.readOnly);
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const pad = 2 * ticksPerFrame(rate); // two frames of margin keep the "on a key" tolerance exact next to the clip
  // Follows the playhead frame by frame only when a property is animated (its value, key state and neighbours change with time). Otherwise the fields only
  // need "is the playhead on the clip", so the selector answers 0 / -1 and the form stays put during playback (a key click reads the exact time itself).
  const animated = Object.values(PROPS_OF).flat().some((p) => clip.transform?.[p]?.keys?.length);
  const rel = useProjectStore((s) => {
    const r = relativeTicks(clip, s.playhead, rate);
    return animated ? Math.min(clip.duration + pad, Math.max(-pad, r)) : r >= 0 && r < clip.duration ? 0 : -1;
  });
  const edit = useTransformEdit();
  const key = useRef<number | undefined>(undefined);
  const fine = useRef<{ x: number; v: number } | null>(null); // a Shift-drag along a slider (M5P-35)
  const drag = useRef<{ x: number; y: number; v: number; moved: boolean; touch: boolean; off(): void } | null>(null); // a drag-scrub in progress (`off` removes its Escape listener)
  const slide = useRef<Parameters<typeof touchSlide>[0]["current"]>(null); // a touch drag along a slider track (touchSlide.ts)
  // R6 (editing polish audit 2): what is typed stays as typed until the field is left, so "-" (a value not yet a number) is not wiped and "-38" stays -38.
  const [draft, setDraft] = useState<{ key: NumKey; text: string } | null>(null);
  const [clamped, setClamped] = useState<{ key: NumKey; text: string } | null>(null); // F-01: the field a typed number was limited on, and why
  const tr = clip.transform;
  // Audit 3 (G1): an overlay (a picture above the main track) gets one-tap corner places, the logo / face-cam spot.
  const seq = project?.sequences[0];
  const firstVideo = seq?.tracks.find((x) => x.kind === "video");
  const overlay = !!seq && seq.tracks.some((x) => x.kind === "video" && x !== firstVideo && x.clips.some((c) => c.id === clip.id));
  const seqSize = seq?.resolution ?? { width: 1920, height: 1080 };
  const placedAnimated = ["position_x", "position_y", "scale_x", "scale_y", "rotation"].some((p) => tr?.[p as NumKey]?.keys?.length);
  const tol = ticksPerFrame(rate) / 2;
  const onClip = rel >= 0 && rel < clip.duration;
  const v = valuesOf(tr, rel);
  const off = fullyOff(v); // M2.1-UX-25: the clip is entirely outside the picture; Position X / Y are tinted and say so
  const goToClip = () => store.setPlayhead(Math.max(0, ticksToFrame(clip.start, rate)));
  const gesture = () => key.current ?? (key.current = newGestureKey());
  const label = t("inspector.undoLabel");
  const set = (f: FieldDef, value: number) => {
    const props = PROPS_OF[f.key]!;
    if (tr?.[props[0]!]?.keys?.length) {
      // An animated property: the edit sets (or updates) the key at the playhead.
      const [lo, hi] = rangeOf(f.key, v);
      const clamped = Math.min(hi, Math.max(lo, value));
      void store.apply(setKeyOps(clip.id, tr, props, rel, clamped, tol), gesture(), label);
      return;
    }
    // Scale is uniform here: both axes move together (the handles also scale uniformly).
    let next = setField(tr, f.key, value);
    if (f.key === "scale_x") next = setField(next, "scale_y", value);
    edit(clip.id, next, gesture());
  };
  const step = (f: FieldDef, dir: -1 | 1) => {
    const to = neighbourKey(tr?.[PROPS_OF[f.key]![0]!], rel, tol, dir);
    if (to !== undefined) store.setPlayhead(Math.max(0, ticksToFrame(clip.start + to, rate)));
  };
  const field = (f: FieldDef) => {
    const props = PROPS_OF[f.key]!;
    const anim = tr?.[props[0]!];
    const state = keyState(anim, rel, tol);
    const near = keyNear(anim, rel, tol);
    const [lo, hi] = rangeOf(f.key, v);
    const name = t(f.label);
    const shown = Math.round(v[f.key] * f.mul * 100) / 100;
    const atDefault = Math.abs(v[f.key] - DEFAULT_OF[f.key]) < 1e-9;
    // Typing past the range limits the value; say so next to the field (live region) instead of silently changing the number.
    const typed = (raw: number) => {
      const [a, b] = [lo * f.mul, hi * f.mul];
      setClamped(raw > b ? { key: f.key, text: t("inspector.clamp.max", { value: String(b), unit: f.unit }) } : raw < a ? { key: f.key, text: t("inspector.clamp.min", { value: String(a), unit: f.unit }) } : null);
      set(f, raw / f.mul);
    };
    // Drag the label OR the number sideways to scrub the value: 4 px = one step, Shift x10, Alt x0.1, Escape puts the old value back. One drag is one undo step.
    // On the number the drag only starts while the field is not being typed in (a focused field keeps its caret and text selection); a plain click still focuses it.
    const cancel = () => {
      const d = drag.current;
      if (!d) return;
      d.off();
      if (d.moved) typed(d.v);
      key.current = undefined;
      drag.current = null;
    };
    const scrub = (onNumber: boolean) => ({
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (readOnly || e.button !== 0 || (onNumber && document.activeElement === e.currentTarget)) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); } };
        window.addEventListener("keydown", esc, true);
        drag.current = { x: e.clientX, y: e.clientY, v: shown, moved: false, touch: e.pointerType === "touch", off: () => window.removeEventListener("keydown", esc, true) };
        key.current = newGestureKey();
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        if (!d.moved) {
          // A finger must go clearly sideways before it scrubs; a swipe that goes vertical first scrolls the panel and edits nothing.
          const intent = d.touch ? intentOf(e.clientX - d.x, e.clientY - d.y) : Math.abs(e.clientX - d.x) < 3 ? "pending" : "edit";
          if (intent === "scroll") { d.off(); drag.current = null; key.current = undefined; e.currentTarget.releasePointerCapture(e.pointerId); return; }
          if (intent === "pending") return;
        }
        d.moved = true;
        const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
        // M5P-36: the value lands on a multiple of the step (35 or 35.5 for a half step), never 35.5 on a whole-number field; Alt (x0.1) is the fine grid.
        const unit = f.step * Math.min(1, mult);
        typed(Math.round((Math.round((d.v + ((e.clientX - d.x) / 4) * f.step * mult) / unit) * unit) * 1e6) / 1e6);
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d) return;
        d.off();
        key.current = undefined;
        if (onNumber && !d.moved) { drag.current = null; e.currentTarget.focus(); (e.currentTarget as HTMLInputElement).select(); } // a tap: type a value
      },
      onPointerCancel: cancel,
      onLostPointerCapture: () => { if (drag.current && !drag.current.moved) { drag.current.off(); drag.current = null; } },
      onClick: (e: React.MouseEvent) => { if (drag.current?.moved) e.preventDefault(); drag.current = null; }, // a drag is not a click: do not focus the field
    });
    return (
      <div
        key={f.key}
        className="insp-field"
        data-keystate={state}
        data-off={(f.key === "position_x" || f.key === "position_y") && off ? "" : undefined}
        {...(readOnly ? {} : touchSlide(slide, { begin: () => { key.current = newGestureKey(); }, set: (x) => typed(x), end: () => { key.current = undefined; } }))}
      >
        <label className="insp-fl">
          <span className="insp-name" {...scrub(false)}>{name}</span>
          <input
            type="number"
            inputMode={lo < 0 ? undefined : "decimal"} // iOS's decimal pad has no minus key; a plain number field's keyboard does
            disabled={readOnly}
            data-testid={`insp-${f.key}`}
            step={f.step}
            min={lo * f.mul}
            max={hi * f.mul}
            value={draft?.key === f.key && keepDraft(draft.text, shown, f.step) ? draft.text : shown}
            {...scrub(true)}
            onMouseDown={(e) => { if (document.activeElement !== e.currentTarget) e.preventDefault(); }} // no caret flash before we know whether this is a tap or a scrub
            onKeyDown={(e) => {
              // Arrows nudge by the step; Shift x10, Alt x0.1 (the browser's own stepping ignores both).
              if ((e.key === "ArrowUp" || e.key === "ArrowDown") && (e.shiftKey || e.altKey)) {
                e.preventDefault();
                const dir = e.key === "ArrowUp" ? 1 : -1;
                typed(Math.round((Number(e.currentTarget.value) + dir * f.step * (e.shiftKey ? 10 : 0.1)) * 100) / 100);
              }
            }}
            onFocus={() => (key.current = newGestureKey())}
            onBlur={() => { key.current = undefined; setClamped(null); setDraft(null); }}
            onChange={(e) => {
              const text = e.currentTarget.value;
              const typing = typeof (e.nativeEvent as InputEvent).inputType === "string"; // spinner and arrow steps are not typing
              setDraft(typing ? { key: f.key, text } : null);
              if (text !== "" && Number.isFinite(Number(text))) typed(Number(text));
            }}
          />
          <em>{f.unit}</em>
        </label>
        <button
          type="button"
          className="insp-kbtn insp-fieldreset"
          data-testid={`insp-resetfield-${f.key}`}
          aria-label={t("inspector.resetField", { name })}
          title={t("inspector.resetField", { name })}
          style={atDefault ? { visibility: "hidden" } : undefined}
          tabIndex={atDefault ? -1 : 0}
          disabled={readOnly || atDefault}
          onClick={() => { setClamped(null); set(f, DEFAULT_OF[f.key]); }}
        >
          <Icon name="reset" size={16} />
        </button>
        <button
          type="button"
          className="insp-kbtn insp-diamond"
          data-testid={`insp-key-${f.key}`}
          aria-pressed={state === "on"}
          aria-label={t(state === "on" ? "inspector.removeKey" : "inspector.addKey", { name })}
          title={diamondTitle(f.key, t(state === "on" ? "inspector.removeKey" : "inspector.addKey", { name }))}
          disabled={readOnly || !onClip}
          onClick={() => { void store.apply(toggleKeyOps(clip.id, tr, props, relativeTicks(clip, store.getState().playhead, rate), tol, DEFAULT_OF[f.key]), undefined, label); announce(t(state === "on" ? "keyframe.say.removed" : "keyframe.say.added", { name }), "polite"); }}
        >
          <Diamond filled={state === "on"} />
        </button>
        <input
          type="range"
          className="insp-slider"
          data-testid={`insp-slider-${f.key}`}
          data-detent={DEFAULT_OF[f.key] * f.mul} // a finger drag sticks at the default (touchSlide.ts)
          aria-label={name}
          disabled={readOnly}
          min={f.smin}
          max={f.smax}
          step={f.step >= 5 ? 1 : f.step}
          value={Math.min(f.smax, Math.max(f.smin, shown))}
          style={{ "--p": `${((Math.min(f.smax, Math.max(f.smin, shown)) - f.smin) / (f.smax - f.smin)) * 100}%`, "--z": `${((0 - f.smin) / (f.smax - f.smin)) * 100}%` } as CSSProperties}
          // One drag (or one key press) is one undo step: edits share a gesture key from press to release.
          onPointerDown={(e) => {
            key.current = newGestureKey();
            // M5P-35: the slider is short in a one-row value, so Shift-drag is the fine way: a tenth of the distance, from where the value is (no jump to the pointer).
            if (e.shiftKey && e.pointerType !== "touch" && e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); fine.current = { x: e.clientX, v: Number(e.currentTarget.value) }; }
          }}
          onPointerMove={(e) => {
            const d = fine.current;
            if (!d) return;
            const el = e.currentTarget, w = el.getBoundingClientRect().width;
            typed(slideValue(d.v, ((e.clientX - d.x) * (e.shiftKey ? 0.1 : 1)), w, Number(el.min), Number(el.max), Number(el.step) || 1));
          }}
          onPointerUp={() => { key.current = undefined; fine.current = null; }}
          onPointerCancel={() => { key.current = undefined; fine.current = null; }}
          onKeyDown={(e) => {
            key.current = newGestureKey();
            // M5P-36: Shift + arrow is x10 on the slider, as it is in the number field.
            if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown")) {
              e.preventDefault();
              const el = e.currentTarget, dir = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 1, st = Number(el.step) || 1;
              typed(Math.min(Number(el.max), Math.max(Number(el.min), Math.round((Number(el.value) + dir * st * 10) * 1e6) / 1e6)));
            }
          }}
          title={t("inspector.sliderFine")}
          onKeyUp={() => { key.current = undefined; }}
          onBlur={() => { key.current = undefined; setClamped(null); }}
          onChange={(e) => typed(Number(e.currentTarget.value))}
        />
        <span className="insp-note" role="status" aria-live="polite" data-testid={`insp-note-${f.key}`}>{clamped?.key === f.key ? clamped.text : f.key === "position_y" && off ? t("inspector.offCanvas") : ""}</span>
        {state !== "none" && (
          <div className="insp-sub">
            <button type="button" className="insp-kbtn" data-testid={`insp-prevkey-${f.key}`} aria-label={t("inspector.prevKey", { name })} title={t("inspector.prevKey", { name })} disabled={neighbourKey(anim, rel, tol, -1) === undefined} onClick={() => step(f, -1)}><Icon name="chevronLeft" size={20} /></button>
            {near ? (
              <EasingMenu
                testId={`insp-ease-${f.key}`}
                value={easingId(near.easing)}
                disabled={readOnly}
                onPick={(pick) => void store.apply(easingOps(clip.id, tr, props, rel, tol, pick), undefined, t("inspector.easingLabel"))}
              />
            ) : (
              <span className="insp-between">{t("inspector.betweenKeys")}</span>
            )}
            <button type="button" className="insp-kbtn" data-testid={`insp-nextkey-${f.key}`} aria-label={t("inspector.nextKey", { name })} title={t("inspector.nextKey", { name })} disabled={neighbourKey(anim, rel, tol, 1) === undefined} onClick={() => step(f, 1)}><Icon name="chevronRight" size={20} /></button>
          </div>
        )}
      </div>
    );
  };
  const byKey = (k: NumKey) => FIELDS.find((f) => f.key === k) ?? CROPS.find((f) => f.key === k)!;
  const atDef = (keys: NumKey[]) => keys.every((k) => Math.abs(v[k] - DEFAULT_OF[k]) < 1e-9);
  const resetKeys = (keys: NumKey[], extra?: Partial<ClipTransform>) => {
    let n: ClipTransform = tr ?? {};
    for (const k of keys) n = setField(n, k, DEFAULT_OF[k]);
    if (keys.includes("scale_x")) n = setField(n, "scale_y", 1);
    setClamped(null);
    edit(clip.id, { ...n, ...extra });
  };
  const animatedAny = [...FIELDS, ...CROPS].some((f) => tr?.[PROPS_OF[f.key]![0]!]?.keys?.length);
  const cropKeys = CROPS.map((f) => f.key);
  // An adjustment layer (M4 T2-03) covers the whole frame: only its opacity and blend count.
  const adjust = !!clip.adjustment;
  const TRANSFORM_KEYS: NumKey[] = adjust ? ["opacity"] : ["position_x", "position_y", "scale_x", "rotation", "opacity"];
  const groupOn = TRANSFORM_GROUP.every((p) => keyNear(tr?.[p], rel, tol));
  const speed = speedTarget(project, selection);
  const blankColour = blankColourOf(project?.media.find((m) => m.id === clip.media)?.name); // M5 lane AG: a blank clip offers its colours
  return (
    <div className="insp insp-sections" data-testid="inspector-fields" data-anim={animatedAny || undefined}>
      {clip.nested && <div className="insp-row"><button type="button" data-testid="insp-open-nest" onClick={() => nestCommand("open")}>{t("nested.open")}</button></div>}
      {/* EP-17 / EP-18: Fit / Fill / Stretch at the top (they were in the closed "Crop & flip" section: after a change of shape, Fill is one tap, not
          Scale 317 worked out by hand), and the clip's length at the end of the same row, one tap from typing an exact length. */}
      {blankColour && <BlankSwatches clip={clip.id} current={blankColour} disabled={readOnly} />}
      <div className="insp-toprow">
        {!adjust && (
          <div className="insp-row insp-fitrow" role="group" aria-label={t("inspector.fit")}>
            {FITS.map((f) => (
              <button key={f} aria-pressed={(tr?.fit ?? "contain") === f} disabled={readOnly} onClick={() => edit(clip.id, setFit(tr, f))} data-testid={`insp-fit-${f}`}>{t(`inspector.fit.${f}`)}</button>
            ))}
          </div>
        )}
        <LengthRow ticks={clip.duration} disabled={readOnly} bare />
      </div>
      <Section
        id="transform"
        title={t("inspector.sec.transform")}
        onReset={() => resetKeys(TRANSFORM_KEYS)}
        resetOff={readOnly || atDef(TRANSFORM_KEYS)}
        extra={
          <button
            type="button"
            className="insp-kbtn insp-sec-key"
            data-testid="insp-key-transform"
            aria-pressed={groupOn}
            aria-label={t(groupOn ? "inspector.removeGroupKey" : "inspector.addGroupKey")}
            title={t(groupOn ? "inspector.removeGroupKey" : "inspector.addGroupKey")}
            disabled={readOnly || !onClip}
            onClick={() => { void store.apply(groupKeyOps(clip.id, tr, TRANSFORM_GROUP, relativeTicks(clip, store.getState().playhead, rate), tol), undefined, label); announce(t(groupOn ? "keyframe.say.removed" : "keyframe.say.added", { name: t("keyframe.say.transform") }), "polite"); }}
          >
            <Diamond filled={groupOn} />
          </button>
        }
      >
        {overlay && (
          <div className="insp-row insp-corners" role="group" aria-label={t("inspector.corner")} data-testid="insp-corners">
            {CORNERS.map((c) => (
              <button key={c} type="button" disabled={readOnly || placedAnimated} aria-label={t(`inspector.corner.${c}`)} title={t(`inspector.corner.${c}`)} data-testid={`insp-corner-${c}`}
                onClick={() => { edit(clip.id, setFit(setFields(tr, cornerPlacement(c, seqSize, pictureSize(clip.media))), "contain")); announce(t("inspector.corner.said", { where: t(`inspector.corner.${c}`) }), "polite"); }}>
                <span aria-hidden="true" className={`insp-corner-mark insp-corner-mark-${c}`} />
              </button>
            ))}
            <span className="insp-corner-label">{t("inspector.corner")}</span>
          </div>
        )}
        {TRANSFORM_KEYS.map((k) => field(byKey(k)))}
        <label className="insp-blend">
          <span>{t("inspector.blend")}</span>
          <select data-testid="insp-blend" disabled={readOnly} value={clip.blend ?? "normal"} onChange={(ev) => void store.apply({ op: "set_clip_blend", clip: clip.id, blend: ev.currentTarget.value as BlendMode }, undefined, t("inspector.blend.undo"))}>
            {BLEND_MODES.map((m) => <option key={m} value={m}>{t(`inspector.blend.${m}`)}</option>)}
          </select>
        </label>
      </Section>
      {!adjust && <Section id="crop" title={t("inspector.more")} testId="insp-more" startClosed onReset={() => resetKeys(cropKeys, { fit: "contain", flip_h: false, flip_v: false })} resetOff={readOnly || (atDef(cropKeys) && !tr?.flip_h && !tr?.flip_v && (tr?.fit ?? "contain") === "contain")}>
        {CROPS.map(field)}
        <div className="insp-row">
          <button aria-pressed={!!tr?.flip_h} disabled={readOnly} onClick={() => edit(clip.id, toggleFlip(tr, "h"))} data-testid="insp-flip-h">{t("inspector.flipH")}</button>
          <button aria-pressed={!!tr?.flip_v} disabled={readOnly} onClick={() => edit(clip.id, toggleFlip(tr, "v"))} data-testid="insp-flip-v">{t("inspector.flipV")}</button>
        </div>
      </Section>}
      {/* M4 UX rethink: effects, transition, colour and masks are edited in one place, the Effects tool; Details says what the clip has and leads there. */}
      <FxLink clip={clip} />
      {/* M2-048 rest: the keyframe graph (value over time, bezier handles, copy / paste keys). Closed by default; closed sections cost nothing. */}
      <Section id="graph" title={t("inspector.graph")} testId="insp-graph" startClosed>
        <KeyframeGraph clip={clip} rate={rate} />
      </Section>
      {speed && !speed.still && !clip.adjustment && !clip.nested && (
        <Section id="speed" title={t("details.tab.speed")} startClosed>
          <SpeedSection />
        </Section>
      )}
      {!clip.adjustment && !clip.nested && clip.media && <ProxyRow media={clip.media} />}
      <div className="insp-row">
        <button disabled={readOnly || isIdentity(tr)} onClick={() => edit(clip.id, RESET)} data-testid="insp-reset">{t("inspector.reset")}</button>
      </div>
      {/* r16 (DESK-13): the playhead note rides at the bottom edge of the panel (sticky), so it appearing or leaving never pushes a control up or down. */}
      {!onClip && (
        <div className="insp-hint" data-testid="insp-offclip" role="status">
          <span>{t("inspector.offClip")}</span>
          <button type="button" onClick={goToClip} data-testid="insp-goto-clip">{t("inspector.goToClip")}</button>
        </div>
      )}
    </div>
  );
}

/**
 * One row for how the clip looks (M4 UX rethink, `docs/m4/ux-rethink.md`): what it has ("2 effects · Dissolve in · 1 mask") and a way to the
 * Effects tool, which is the only place they are edited. It replaced three collapsed sections (Effects, Masks, Colour) that repeated the tool.
 */
function FxLink({ clip }: { clip?: Clip }): ReactNode {
  const { t } = useI18n();
  const catalog = useEffectCatalog();
  const parts: string[] = [];
  const n = clip?.effects?.length ?? 0;
  if (n > 0) parts.push(n === 1 ? t("fxtool.summary.effect") : t("fxtool.summary.effects", { n: String(n) }));
  if (clip?.transition) parts.push(t("fxtool.summary.transition", { name: catalog.find((m) => m.id === clip.transition!.effect)?.name ?? "" }).trim());
  const m = clip?.masks?.length ?? 0;
  if (m > 0) parts.push(m === 1 ? t("fxtool.summary.mask") : t("fxtool.summary.masks", { n: String(m) }));
  return (
    <button type="button" className="insp-fx-link" data-testid="insp-fx-link" onClick={() => requestEffects({ tab: "effects" })}>
      <Icon name="effects" size={20} />
      <span className="insp-fx-text">
        <span>{t("fxtool.summary")}</span>
        {clip && <small data-testid="insp-fx-summary">{parts.length ? parts.join(" · ") : t("fxtool.summary.none")}</small>}
      </span>
      <Icon name="chevronRight" size={16} />
    </button>
  );
}

// Which sections the person opened or closed, kept while the selection changes (module state: the panel remounts on every new selection).
const openState = new Map<string, boolean>();

/** A collapsible group of values: a sticky header (title, optional reset, chevron) over its fields. Closed sections are not rendered, so they cost nothing. */
export function Section({ id, title, testId, startClosed, onReset, resetOff, extra, children }: { id: string; title: string; testId?: string; startClosed?: boolean; onReset?: () => void; resetOff?: boolean; extra?: ReactNode; children: ReactNode }): ReactNode {
  const { t } = useI18n();
  const [open, setOpenState] = useState(() => openState.get(id) ?? !startClosed);
  const body = useId();
  const toggle = () => setOpenState((o) => { openState.set(id, !o); return !o; });
  return (
    <section className="insp-sec" data-open={open} data-testid={`insp-sec-${id}`}>
      <header className="insp-sec-h">
        <button type="button" className="insp-sec-t" aria-expanded={open} aria-controls={body} data-testid={testId} onClick={toggle}>
          <Icon name="chevronDown" size={16} />
          <span>{title}</span>
        </button>
        {extra}
        {onReset && (
          <button type="button" className="insp-kbtn insp-sec-reset" data-testid={`insp-secreset-${id}`} aria-label={t("inspector.sec.reset", { name: title })} title={t("inspector.sec.reset", { name: title })} disabled={resetOff} onClick={onReset}>
            <Icon name="reset" size={16} />
          </button>
        )}
      </header>
      {open && <div id={body} className="insp-sec-b">{children}</div>}
    </section>
  );
}

const DEFAULT_OF: Record<NumKey, number> = { position_x: 0, position_y: 0, scale_x: 1, scale_y: 1, rotation: 0, opacity: 1, crop_left: 0, crop_top: 0, crop_right: 0, crop_bottom: 0 };
