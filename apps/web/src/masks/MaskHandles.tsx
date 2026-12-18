import { tapKey } from "../touchWords";
import { useEffect, useRef, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import type { Clip, Mask } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { ticksPerFrame } from "../inspector/keyframeModel";
import { useProjectStore } from "../store/projectStore";
import { MAX_POINTS, clampNum, numberOf, pictureBox, setMaskOp, toMaskLocal, toPicture, withNumber, withPoint, type NumKey, type PictureBox } from "./maskModel";
import { patchActiveMask, type ActiveMask } from "./activeMask";
import "./masks.css";

type Mode = "move" | "size" | "rotate" | "point";
interface Drag { mode: Mode; key: number; start: { x: number; y: number }; v: Record<NumKey, number>; point?: number; box: PictureBox; rect: DOMRect }

interface Props {
  clip: Clip;
  canvas: { width: number; height: number };
  picture?: { width: number; height: number };
  boxRef: { current: HTMLElement | null };
  /** Playhead in ticks from the clip's start. */
  rel: number;
  active: ActiveMask;
}

const KEYS: NumKey[] = ["x", "y", "width", "height", "rotation", "feather", "opacity"];
const valuesOf = (m: Mask, rel: number): Record<NumKey, number> => Object.fromEntries(KEYS.map((k) => [k, numberOf(m, k, rel)])) as Record<NumKey, number>;

/**
 * The selected mask drawn over the preview, with handles: drag the shape to move it, a corner to resize, the round handle to turn it, a polygon's
 * square corner to reshape it. Targets are 44 px. Every handle is focusable and the arrow keys do the same (1 %, Shift 10 %; rotation 1 degree,
 * Shift 15). While a freehand outline is drawn, a tap on the picture adds a corner. One drag is one undo step (one coalescing key).
 */
export function MaskHandles({ clip, canvas, picture, boxRef, rel, active }: Props): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const rate = useProjectStore((s) => s.project?.sequences[0]?.frame_rate);
  const tol = rate ? ticksPerFrame(rate) / 2 : 1;
  const drag = useRef<Drag | null>(null);
  const burst = useRef<{ key: number; timer: number } | null>(null);
  useEffect(() => () => { if (burst.current) window.clearTimeout(burst.current.timer); }, []);
  const box = pictureBox(clip, rel, canvas, picture);
  const m = (clip.masks ?? []).find((x) => x.id === active.mask) ?? null;
  const pc = (x: number, total: number) => `${(x / total) * 100}%`;
  const label = t("masks.undo.change");
  const frame = { left: pc(box.cx, canvas.width), top: pc(box.cy, canvas.height), width: pc(box.w, canvas.width), height: pc(box.h, canvas.height), transform: `translate(-50%, -50%) rotate(${box.angle}rad)` };

  /** A pointer position as a point of the picture (0..1). */
  const pictureAt = (e: { clientX: number; clientY: number }, b: PictureBox, rect: DOMRect) =>
    toPicture(b, ((e.clientX - rect.left) / rect.width) * canvas.width, ((e.clientY - rect.top) / rect.height) * canvas.height);

  if (active.drawing) {
    const pts = active.drawing;
    const add = (e: RPointerEvent<HTMLElement>) => {
      const rect = boxRef.current?.getBoundingClientRect();
      if (!rect || e.button > 0 || pts.length >= MAX_POINTS) return;
      e.preventDefault();
      e.stopPropagation();
      const p = pictureAt(e, box, rect);
      patchActiveMask({ drawing: [...pts, { x: Math.min(1.5, Math.max(-0.5, p.x)), y: Math.min(1.5, Math.max(-0.5, p.y)) }] });
    };
    return (
      <div className="mh" style={frame} data-testid="mask-draw-layer">
        <div className="mh-draw" role="button" tabIndex={0} aria-label={t(tapKey("masks.drawLabel", "masks.drawLabel.touch"))} data-testid="mask-draw-surface" onPointerDown={add} />
        <svg className="mh-outline" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} style={{ fill: "none" }} /></svg>
        {pts.map((p, i) => <span key={i} className="mh-dot" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} />)}
      </div>
    );
  }
  if (!m) return null;

  const v = valuesOf(m, rel);
  const send = (next: Mask, key: number) => void store.apply(setMaskOp(clip.id, next), key, label);
  const numbers = (patch: Partial<Record<NumKey, number>>, from: Mask = m) => (Object.entries(patch) as [NumKey, number][]).reduce((acc, [k, val]) => withNumber(acc, k, clampNum(k, val), rel, tol), from);

  const begin = (mode: Mode, point?: number) => (e: RPointerEvent<HTMLElement>) => {
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect || e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (mode === "move") e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (point !== undefined) patchActiveMask({ corner: point });
    drag.current = { mode, key: newGestureKey(), start: pictureAt(e, box, rect), v, point, box, rect };
  };
  const move = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = pictureAt(e, d.box, d.rect);
    if (d.mode === "move") {
      send(numbers({ x: d.v.x + (p.x - d.start.x), y: d.v.y + (p.y - d.start.y) }), d.key);
    } else if (d.mode === "size") {
      const a = (d.v.rotation * Math.PI) / 180;
      const dx = (p.x - d.v.x) * d.box.w, dy = (p.y - d.v.y) * d.box.h;
      const lx = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)), ly = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a));
      let w = (2 * lx) / d.box.w, h = (2 * ly) / d.box.h;
      if (e.shiftKey && d.v.width > 0 && d.v.height > 0) {
        const k = Math.max(w / d.v.width, h / d.v.height);
        w = d.v.width * k; h = d.v.height * k;
      }
      send(numbers({ width: w, height: h }), d.key);
    } else if (d.mode === "rotate") {
      const dx = (p.x - d.v.x) * d.box.w, dy = (p.y - d.v.y) * d.box.h;
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (deg > 180) deg -= 360;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      send(numbers({ rotation: deg }), d.key);
    } else if (d.point !== undefined) {
      send(withPoint(m, d.point, toMaskLocal(d.v, { w: d.box.w, h: d.box.h }, p)), d.key);
    }
  };
  const end = () => { drag.current = null; };
  const evt = { onPointerMove: move, onPointerUp: end, onPointerCancel: end };

  /** An arrow burst is one undo step: the key lives until a short pause. */
  const gestureKey = (): number => {
    const b = burst.current ?? (burst.current = { key: newGestureKey(), timer: 0 });
    window.clearTimeout(b.timer);
    b.timer = window.setTimeout(() => { burst.current = null; }, 600);
    return b.key;
  };
  const arrow = (e: RKeyboardEvent<HTMLElement>): { dx: number; dy: number; big: boolean } | null => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return null;
    e.preventDefault();
    e.stopPropagation(); // the transport (arrows step the playhead) and the timeline must not also act
    return { dx: d[0]!, dy: d[1]!, big: e.shiftKey };
  };
  const keyMove = (e: RKeyboardEvent<HTMLElement>) => {
    const a = arrow(e);
    if (a) send(numbers({ x: v.x + a.dx * (a.big ? 0.1 : 0.01), y: v.y + a.dy * (a.big ? 0.1 : 0.01) }), gestureKey());
  };
  const keySize = (e: RKeyboardEvent<HTMLElement>) => {
    const a = arrow(e);
    if (a) send(numbers({ width: v.width + a.dx * (a.big ? 0.1 : 0.01), height: v.height - a.dy * (a.big ? 0.1 : 0.01) }), gestureKey());
  };
  const keyRotate = (e: RKeyboardEvent<HTMLElement>) => {
    const a = arrow(e);
    if (!a) return;
    let deg = v.rotation + (a.dx + a.dy) * (a.big ? 15 : 1);
    if (deg > 180) deg -= 360;
    if (deg < -180) deg += 360;
    send(numbers({ rotation: deg }), gestureKey());
  };
  const keyPoint = (i: number) => (e: RKeyboardEvent<HTMLElement>) => {
    const a = arrow(e);
    if (!a || m.shape.kind !== "polygon") return;
    const p = m.shape.points[i]!;
    const step = a.big ? 0.1 : 0.02;
    send(withPoint(m, i, [p[0]! + a.dx * step, p[1]! + a.dy * step]), gestureKey());
  };

  const poly = m.shape.kind === "polygon" ? m.shape.points : null;
  const name = t(`masks.shape.${m.shape.kind}`);
  const shapeStyle = { left: `${v.x * 100}%`, top: `${v.y * 100}%`, width: `${v.width * 100}%`, height: `${v.height * 100}%`, transform: `translate(-50%, -50%) rotate(${v.rotation}deg)` };
  return (
    <div className="mh" style={frame} data-testid="mask-handles">
      <div className="mh-shape" style={shapeStyle}>
        <div className="mh-box" />
        <svg className="mh-outline" viewBox="-0.5 -0.5 1 1" preserveAspectRatio="none" aria-hidden="true">
          {m.shape.kind === "rectangle" && <rect x="-0.5" y="-0.5" width="1" height="1" />}
          {m.shape.kind === "ellipse" && <ellipse cx="0" cy="0" rx="0.5" ry="0.5" />}
          {poly && <polygon points={poly.map((p) => `${p[0]},${p[1]}`).join(" ")} />}
        </svg>
        <div className="mh-body" data-testid="mask-body" role="group" tabIndex={0} aria-label={t("masks.handle.move", { name })} onKeyDown={keyMove} onPointerDown={begin("move")} {...evt} />
        {(["nw", "ne", "se", "sw"] as const).map((k) => (
          <span key={k} className={`mh-h mh-${k}`} data-testid={`mask-size-${k}`} role="button" tabIndex={0} aria-label={t("masks.handle.size", { name })} onKeyDown={keySize} onPointerDown={begin("size")} {...evt} />
        ))}
        <span className="mh-rot" data-testid="mask-rotate" role="button" tabIndex={0} aria-label={t("masks.handle.rotate", { name })} onKeyDown={keyRotate} onPointerDown={begin("rotate")} {...evt} />
        {poly?.map((p, i) => (
          <span key={i} className="mh-pt" data-testid={`mask-point-${i}`} data-on={active.corner === i || undefined} role="button" tabIndex={0} aria-label={t("masks.handle.corner", { n: String(i + 1) })}
            style={{ left: `${(p[0]! + 0.5) * 100}%`, top: `${(p[1]! + 0.5) * 100}%` }} onFocus={() => patchActiveMask({ corner: i })} onKeyDown={keyPoint(i)} onPointerDown={begin("point", i)} {...evt} />
        ))}
      </div>
    </div>
  );
}
