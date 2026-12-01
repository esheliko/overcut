import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Clip, Easing, Op, Rational, TransformProp } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useProjectStore, useStore } from "../store/projectStore";
import { EasingMenu } from "../inspector/EasingMenu";
import { easingId, relativeTicks, ticksPerFrame } from "../inspector/keyframeModel";
import { newGestureKey, valuesOf } from "../inspector/transformModel";
import { TICKS_PER_SECOND } from "../preview/timing";
import { FIELD_RANGE, GRAPH_FIELDS, copyKeys, pasteKeyOps, propsOfField, type GraphField, type KeyClipboard } from "./clipboard";
import { clampKeyTime, curvePath, dragHandle, fitView, fromX, fromY, handlesOf, hitTest, panTime, toX, toY, zoomTime, type Handle, type View } from "./graphModel";
import "./graph.css";

/**
 * The keyframe graph (M2-048 rest, `docs/features/keyframes.md`): one property of the selected clip as value over time. Keys drag in time and value,
 * the selected key's bezier handles shape its segments, the toolbar fits / zooms, sets a preset easing, deletes, copies and pastes keys. Every change is an
 * edit op (`move_keyframe`, `set_easing`, `set_keyframe`, `delete_keyframe`; ADR 0006); one drag is one undo step (one coalescing key), one paste one batch.
 * The math is in `graphModel.ts`, copy / paste in `clipboard.ts`.
 */

const H = 180;
const PAD = 14;
const HIT = 22; // 44 px touch target around every key and handle
/** Value range a flat curve is shown with, and one arrow-key step, per field (engine units). */
const MIN_SPAN: Record<GraphField, number> = { position_x: 0.5, position_y: 0.5, scale_x: 0.5, rotation: 90, opacity: 1, crop_left: 0.5, crop_top: 0.5, crop_right: 0.5, crop_bottom: 0.5 };
const STEP: Record<GraphField, number> = { position_x: 0.01, position_y: 0.01, scale_x: 0.05, rotation: 1, opacity: 0.05, crop_left: 0.01, crop_top: 0.01, crop_right: 0.01, crop_bottom: 0.01 };
const LABEL: Record<GraphField, string> = {
  position_x: "inspector.x",
  position_y: "inspector.y",
  scale_x: "inspector.scale",
  rotation: "inspector.rotation",
  opacity: "inspector.opacity",
  crop_left: "inspector.cropLeft",
  crop_top: "inspector.cropTop",
  crop_right: "inspector.cropRight",
  crop_bottom: "inspector.cropBottom",
};
const shown = (f: GraphField, v: number): string => (f === "rotation" ? `${Math.round(v * 10) / 10}°` : `${Math.round(v * 1000) / 10}%`);
const round4 = (v: number): number => Math.round(v * 1e4) / 1e4;

// The copied keys live for the session (any clip can paste them); the Paste button follows them.
let clipboard: KeyClipboard | null = null;
const listeners = new Set<() => void>();
const setClipboard = (c: KeyClipboard | null): void => { clipboard = c; listeners.forEach((l) => l()); };
const useClipboard = (): KeyClipboard | null => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, () => clipboard);
/** The field last shown, kept while the selection changes (the inspector remounts per selection). */
let lastField: GraphField | null = null;

type Drag = { kind: "key"; i: number; t: number; props: readonly TransformProp[]; key: number; view: View } | { kind: "handle"; h: Handle; key: number; view: View };

export function KeyframeGraph({ clip, rate }: { clip: Clip; rate: Rational }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const readOnly = useProjectStore((s) => s.readOnly);
  const rel = useProjectStore((s) => relativeTicks(clip, s.playhead, rate));
  const tr = clip.transform;
  const [field, setFieldState] = useState<GraphField>(() => (lastField && tr?.[lastField]?.keys?.length ? lastField : GRAPH_FIELDS.find((f) => tr?.[f]?.keys?.length) ?? lastField ?? "opacity"));
  const setField = (f: GraphField) => { lastField = f; setFieldState(f); setSel(new Set()); setSpan(null); };
  const [sel, setSel] = useState<ReadonlySet<number>>(new Set()); // selected keys by time
  const [span, setSpan] = useState<{ t0: number; t1: number } | null>(null); // time zoom; null = the whole clip
  const [w, setW] = useState(320);
  const [note, setNote] = useState("");
  const [frozen, setFrozen] = useState<View | null>(null); // the view does not refit under the pointer during a drag
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const cb = useClipboard();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(Math.max(160, Math.round(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (!note) return; const id = setTimeout(() => setNote(""), 2500); return () => clearTimeout(id); }, [note]);

  const keys = tr?.[field]?.keys ?? [];
  const props = propsOfField(field);
  const frame = ticksPerFrame(rate);
  const [lo, hi] = FIELD_RANGE[field];
  const staticV = valuesOf(tr)[field];
  const fitted = fitView(keys, clip.duration, staticV, MIN_SPAN[field], w, H, PAD);
  const vw: View = frozen ?? (span ? { ...fitted, ...span } : fitted);
  const one = sel.size === 1 ? keys.findIndex((k) => sel.has(k.t)) : -1;
  const handles = one >= 0 ? handlesOf(vw, keys, one) : [];
  const name = t(LABEL[field]);
  const label = t("inspector.graph.undoLabel");
  const apply = (ops: Op[], key?: number, l = label) => { if (ops.length) void store.apply(ops, key, l); };
  /** The props of the field that have a key at `at` (scale_y may lack one the uniform scale has). */
  const keyedProps = (at: number) => props.filter((p) => tr?.[p]?.keys?.some((k) => k.t === at));

  // A drag keeps the props it started with: the store answers asynchronously, so `tr` may still show the key at its previous time.
  const moveKey = (i: number, from: number, to: number, value: number, key?: number, on: readonly TransformProp[] = keyedProps(from)) => {
    if (to !== from && keys.some((k, j) => j !== i && k.t === to)) return from;
    apply(on.map((prop) => ({ op: "move_keyframe" as const, clip: clip.id, prop, from, to, value: round4(Math.min(hi, Math.max(lo, value))) })), key);
    if (to !== from) setSel(new Set([to]));
    return to;
  };
  const setEasing = (at: readonly number[], easing: Easing, key?: number, l = t("inspector.easingLabel")) =>
    apply(at.flatMap((time) => keyedProps(time).map((prop) => ({ op: "set_easing" as const, clip: clip.id, prop, t: time, easing }))), key, l);
  const deleteKeys = (at: ReadonlySet<number>) => {
    if (at.size === 0) return;
    const left = keys.filter((k) => !at.has(k.t));
    if (left.length === 0) {
      // Removing every key leaves the property static at its first key's value (no jump, as the diamond does).
      const next = { ...(tr ?? {}) };
      for (const p of props) next[p] = { value: tr?.[p]?.keys?.[0]?.v ?? staticV };
      apply([{ op: "set_clip_transform", clip: clip.id, transform: next }]);
    } else apply([...at].flatMap((time) => keyedProps(time).map((prop) => ({ op: "delete_keyframe" as const, clip: clip.id, prop, t: time }))));
    setSel(new Set());
  };
  const copy = () => {
    const c = copyKeys(tr, field, sel);
    if (!c) return;
    setClipboard(c);
    setNote(t("inspector.graph.copied", { n: String(c.keys.length) }));
  };
  const paste = () => {
    if (!cb) return;
    const at = Math.min(clip.duration, Math.max(0, Math.round(rel)));
    const op = pasteKeyOps(clip.id, field, cb, at, clip.duration);
    if (!op) return;
    apply([op], undefined, t("inspector.graph.pasteLabel"));
    setSel(new Set(cb.keys.map((k) => Math.round(at + k.t)).filter((x) => x <= clip.duration)));
    setNote(t("inspector.graph.pasted", { n: String(cb.keys.length) }));
  };
  const zoom = (factor: number) => {
    const at = one >= 0 ? keys[one]!.t : rel >= vw.t0 && rel <= vw.t1 ? rel : (vw.t0 + vw.t1) / 2;
    const z = zoomTime(vw, factor, at, clip.duration, 4 * frame);
    setSpan(z.t1 - z.t0 >= clip.duration ? null : { t0: z.t0, t1: z.t1 });
  };

  const local = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.focus({ preventScroll: true });
    const [x, y] = local(e);
    const hit = hitTest(vw, keys, handles, x, y, HIT);
    if (!hit) { if (!e.shiftKey) setSel(new Set()); return; }
    if (hit.kind === "key") {
      const k = keys[hit.i]!;
      if (e.shiftKey) { setSel((s) => { const n = new Set(s); if (n.has(k.t)) n.delete(k.t); else n.add(k.t); return n; }); return; }
      setSel(new Set([k.t]));
      if (readOnly) return;
      drag.current = { kind: "key", i: hit.i, t: k.t, props: keyedProps(k.t), key: newGestureKey(), view: vw };
    } else {
      if (readOnly) return;
      drag.current = { kind: "handle", h: hit.h, key: newGestureKey(), view: vw };
    }
    setFrozen(vw);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = local(e);
    if (d.kind === "key") {
      const to = clampKeyTime(keys, d.i, fromX(d.view, x), frame, clip.duration);
      d.t = moveKey(d.i, d.t, to, fromY(d.view, y), d.key, d.props);
    } else {
      const ez = dragHandle(d.view, keys, d.h.seg, d.h.end, fromX(d.view, x), fromY(d.view, y));
      if (ez) setEasing([keys[d.h.seg]!.t], ez, d.key, label);
    }
  };
  const onUp = () => { drag.current = null; setFrozen(null); };
  const onDouble = (e: React.MouseEvent<SVGSVGElement>) => {
    if (readOnly) return;
    const r = e.currentTarget.getBoundingClientRect();
    const at = Math.round(Math.min(clip.duration, Math.max(0, Math.round(fromX(vw, e.clientX - r.left) / frame) * frame)));
    if (keys.some((k) => k.t === at)) return;
    const v = round4(Math.min(hi, Math.max(lo, fromY(vw, e.clientY - r.top))));
    apply(props.map((prop) => ({ op: "set_keyframe" as const, clip: clip.id, prop, key: { t: at, v, easing: { kind: "linear" as const } } })));
    setSel(new Set([at]));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const big = e.shiftKey ? 10 : 1;
    let done = true;
    if (mod && e.key.toLowerCase() === "c") copy();
    else if (mod && e.key.toLowerCase() === "v") { if (!readOnly) paste(); }
    else if (mod) done = false;
    else if (e.key === "[" || e.key === "]") {
      const cur = one >= 0 ? one : e.key === "]" ? -1 : keys.length;
      const k = keys[cur + (e.key === "]" ? 1 : -1)];
      if (k) setSel(new Set([k.t]));
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && one >= 0 && !readOnly) {
      const k = keys[one]!;
      const to = clampKeyTime(keys, one, k.t + (e.key === "ArrowLeft" ? -1 : 1) * big * frame, frame, clip.duration);
      if (to !== k.t) moveKey(one, k.t, to, k.v);
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && one >= 0 && !readOnly) {
      const k = keys[one]!;
      moveKey(one, k.t, k.t, k.v + (e.key === "ArrowUp" ? 1 : -1) * big * STEP[field]);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (span) { const p = panTime(vw, (e.key === "ArrowLeft" ? -1 : 1) * (vw.t1 - vw.t0) * 0.1 * big, clip.duration); setSpan({ t0: p.t0, t1: p.t1 }); }
    } else if ((e.key === "Delete" || e.key === "Backspace") && !readOnly) deleteKeys(sel);
    else if (e.key === "+" || e.key === "=") zoom(2);
    else if (e.key === "-") zoom(0.5);
    else if (e.key === "0") setSpan(null);
    else if (e.key === "Escape" && sel.size) setSel(new Set());
    else done = false;
    if (done) { e.preventDefault(); e.stopPropagation(); }
  };

  const selKey = one >= 0 ? keys[one] : undefined;
  const px = (n: number) => Math.round(n * 100) / 100;
  const playX = rel >= vw.t0 && rel <= vw.t1 ? toX(vw, rel) : null;
  const secs = (ticks: number) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;
  return (
    <div className="kf" data-testid="kf-panel">
      <div className="kf-bar">
        <label className="kf-field">
          <span className="sr-only">{t("inspector.graph.field")}</span>
          <select data-testid="kf-field" value={field} onChange={(e) => setField(e.currentTarget.value as GraphField)} aria-label={t("inspector.graph.field")}>
            {GRAPH_FIELDS.map((f) => (
              <option key={f} value={f}>{(tr?.[f]?.keys?.length ? "◆ " : "") + t(LABEL[f])}</option>
            ))}
          </select>
        </label>
        <button type="button" className="insp-kbtn" data-testid="kf-zoom-out" aria-label={t("inspector.graph.zoomOut")} title={t("inspector.graph.zoomOut")} disabled={!span} onClick={() => zoom(0.5)}><Icon name="minus" size={18} /></button>
        <button type="button" className="insp-kbtn" data-testid="kf-zoom-in" aria-label={t("inspector.graph.zoomIn")} title={t("inspector.graph.zoomIn")} onClick={() => zoom(2)}><Icon name="plus" size={18} /></button>
        <button type="button" className="insp-kbtn" data-testid="kf-fit" aria-label={t("inspector.graph.fit")} title={t("inspector.graph.fit")} disabled={!span} onClick={() => setSpan(null)}><Icon name="fit" size={18} /></button>
      </div>
      <div className="kf-box" ref={box}>
        <svg
          className="kf-svg"
          data-testid="kf-graph"
          data-field={field}
          width={w}
          height={H}
          viewBox={`0 0 ${w} ${H}`}
          tabIndex={0}
          role="application"
          aria-roledescription={t("inspector.graph")}
          aria-label={t("inspector.graph.label", { name })}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onLostPointerCapture={onUp}
          onDoubleClick={onDouble}
          onKeyDown={onKey}
        >
          <rect className="kf-bg" x={0.5} y={0.5} width={w - 1} height={H - 1} rx={6} />
          {[0.25, 0.5, 0.75].map((q) => <line key={q} className="kf-grid" x1={PAD} x2={w - PAD} y1={px(PAD + q * (H - 2 * PAD))} y2={px(PAD + q * (H - 2 * PAD))} />)}
          {playX !== null && <line className="kf-play" x1={px(playX)} x2={px(playX)} y1={0} y2={H} />}
          <path className="kf-curve" data-testid="kf-curve" d={curvePath(vw, keys, staticV)} />
          {handles.map((h) => (
            <g key={h.end} className="kf-handle">
              <line x1={px(toX(vw, h.fromT))} y1={px(toY(vw, h.fromV))} x2={px(toX(vw, h.t))} y2={px(toY(vw, h.v))} />
              <rect data-testid={`kf-handle-${h.end}`} x={px(toX(vw, h.t) - 5)} y={px(toY(vw, h.v) - 5)} width={10} height={10} rx={2} />
            </g>
          ))}
          {keys.map((k, i) => (
            <path
              key={k.t}
              className="kf-key"
              data-testid={`kf-key-${i}`}
              data-t={k.t}
              data-v={k.v}
              data-selected={sel.has(k.t) || undefined}
              d={`M${px(toX(vw, k.t))} ${px(toY(vw, k.v) - 7)}l7 7-7 7-7-7z`}
            />
          ))}
        </svg>
        <span aria-live="off" className="kf-readout" data-testid="kf-readout">{selKey ? `${secs(selKey.t)} · ${shown(field, selKey.v)}` : sel.size > 1 ? t("inspector.graph.selected", { n: String(sel.size) }) : name}</span>
        {keys.length === 0 && <p className="kf-empty" data-testid="kf-empty">{t("inspector.graph.empty")}</p>}
      </div>
      <div className="kf-bar">
        <span className="kf-spacer" />
        {selKey && keys[one + 1] && (
          <EasingMenu testId="kf-ease" value={easingId(selKey.easing)} disabled={readOnly} onPick={(e) => setEasing([selKey.t], e)} />
        )}
        <button type="button" className="insp-kbtn" data-testid="kf-delete" aria-label={t("inspector.graph.delete")} title={t("inspector.graph.delete")} disabled={readOnly || sel.size === 0} onClick={() => deleteKeys(sel)}><Icon name="trash" size={18} /></button>
        <button type="button" className="insp-kbtn" data-testid="kf-copy" aria-label={t("inspector.graph.copy")} title={t("inspector.graph.copy")} disabled={keys.length === 0} onClick={copy}><Icon name="copy" size={18} /></button>
        <button type="button" className="insp-kbtn" data-testid="kf-paste" aria-label={t("inspector.graph.paste")} title={t("inspector.graph.paste")} disabled={readOnly || !cb} onClick={paste}><Icon name="paste" size={18} /></button>
      </div>
      <span className="kf-note" role="status" aria-live="polite" data-testid="kf-note">{note}</span>
    </div>
  );
}
