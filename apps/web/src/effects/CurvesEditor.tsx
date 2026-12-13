import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { CURVE_CHANNELS, CURVE_X, IDENTITY_CURVE, curvePath, curveSlot, isIdentityCurve, type CurveChannel } from "./curvesModel";
import "./curves.css";

const SIZE = 240;
const STROKE: Record<CurveChannel, string> = { m: "currentColor", r: "#e5484d", g: "#30a46c", b: "#3e63dd" };

export interface CurvesEditorProps {
  /** The value in the flat list at `slot` (0..1). */
  shown: (slot: number) => number;
  /** Writes `v` at `slot` (a keyframe when the value is animated); `key` joins a drag into one undo step. */
  typed: (slot: number, v: number) => void;
  readOnly: boolean;
  gesture: { current: number | undefined };
  newGesture: () => number;
}

/**
 * The curves editor (T1-03b): a square with one curve at a time (master, red, green or blue) and four handles to drag up and down. A handle is a
 * slider for the keyboard (arrow keys 1%, with shift 10%) and a 44 px touch target; the numbers behind them are the effect's values.
 */
export function CurvesEditor({ shown, typed, readOnly, gesture, newGesture }: CurvesEditorProps): ReactNode {
  const { t } = useI18n();
  const [channel, setChannel] = useState<CurveChannel>("m");
  const box = useRef<SVGSVGElement>(null);
  const ys = (c: CurveChannel) => CURVE_X.map((_, i) => shown(curveSlot(c, i)));
  const move = (i: number, v: number) => typed(curveSlot(channel, i), Math.min(1, Math.max(0, v)));
  const drag = (i: number, ev: PointerEvent<SVGCircleElement>) => {
    if (!ev.currentTarget.hasPointerCapture(ev.pointerId) || readOnly) return;
    const r = box.current?.getBoundingClientRect();
    if (!r || r.height === 0) return;
    move(i, 1 - (ev.clientY - r.top) / r.height);
  };
  const key = (i: number, ev: KeyboardEvent<SVGCircleElement>) => {
    const step = ev.shiftKey ? 0.1 : 0.01;
    const dir = ev.key === "ArrowUp" || ev.key === "ArrowRight" ? 1 : ev.key === "ArrowDown" || ev.key === "ArrowLeft" ? -1 : 0;
    if (!dir || readOnly) return;
    ev.preventDefault();
    gesture.current ??= newGesture();
    move(i, shown(curveSlot(channel, i)) + dir * step);
  };
  const reset = () => {
    gesture.current = newGesture();
    IDENTITY_CURVE.forEach((v, i) => typed(curveSlot(channel, i), v));
    gesture.current = undefined;
  };
  const current = ys(channel);
  return (
    <div className="cv" data-testid="curves-editor">
      <div className="cv-tabs" role="group" aria-label={t("curves.channels")}>
        {CURVE_CHANNELS.map((c) => (
          <button key={c} type="button" className="fx-main cv-tab" data-testid={`curves-tab-${c}`} aria-pressed={channel === c} data-edited={!isIdentityCurve(ys(c)) || undefined} onClick={() => setChannel(c)}>
            {t(`curves.channel.${c}`)}
          </button>
        ))}
      </div>
      <svg ref={box} className="cv-box" viewBox={`0 0 ${SIZE} ${SIZE}`} role="group" aria-label={t("curves.curve", { channel: t(`curves.channel.${channel}`) })}>
        <rect x="0" y="0" width={SIZE} height={SIZE} className="cv-bg" />
        {[1, 2, 3].map((n) => (
          <g key={n} className="cv-grid">
            <line x1={(n * SIZE) / 4} y1="0" x2={(n * SIZE) / 4} y2={SIZE} />
            <line x1="0" y1={(n * SIZE) / 4} x2={SIZE} y2={(n * SIZE) / 4} />
          </g>
        ))}
        <line x1="0" y1={SIZE} x2={SIZE} y2="0" className="cv-diag" />
        <path d={curvePath(current, SIZE)} className="cv-line" stroke={STROKE[channel]} data-testid="curves-path" />
        {CURVE_X.map((x, i) => {
          const v = current[i] ?? 0;
          return (
            <circle
              key={i} cx={x * SIZE} cy={(1 - v) * SIZE} r={11} className="cv-handle" tabIndex={0} role="slider" data-testid={`curves-handle-${i}`}
              aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}
              aria-label={t("curves.point", { channel: t(`curves.channel.${channel}`), n: i + 1 })}
              onPointerDown={(ev) => { ev.currentTarget.setPointerCapture(ev.pointerId); gesture.current = newGesture(); }}
              onPointerMove={(ev) => drag(i, ev)}
              onPointerUp={() => { gesture.current = undefined; }}
              onPointerCancel={() => { gesture.current = undefined; }}
              onKeyDown={(ev) => key(i, ev)}
              onKeyUp={() => { gesture.current = undefined; }}
              onBlur={() => { gesture.current = undefined; }}
            />
          );
        })}
      </svg>
      <button type="button" className="fx-main" data-testid="curves-reset" disabled={readOnly || isIdentityCurve(current)} onClick={reset}>{t("curves.reset", { channel: t(`curves.channel.${channel}`) })}</button>
    </div>
  );
}
