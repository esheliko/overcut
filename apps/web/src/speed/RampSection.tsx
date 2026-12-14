import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Clip, SpeedRamp } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useProjectStore, useStore } from "../store/projectStore";
import { announce } from "../a11y/announcer";
import { speedTarget } from "../inspector/speedModel";
import { addPoint, AT_ONE, isValidRamp, MAX_PACE, MAX_POINTS, MIN_PACE, paceAt, presetOf, RAMP_PRESETS, removePoint, rampOps, setPoint } from "./rampModel";
import { reducedMotion } from "../timeline/commitCue";
import "./ramp.css";

const W = 300, H = 120;
const LOG = Math.log(MAX_PACE / MIN_PACE);
const yOf = (speed: number): number => 1 - Math.log(speed / MIN_PACE) / LOG;
const speedOfY = (f: number): number => MIN_PACE * Math.exp((1 - f) * LOG);
const fmt = (speed: number): string => `${Number((speed / 1000).toFixed(2))}×`;
const coarse = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
let session = 9000; // one undo step per drag or per run of arrow keys (store.apply coalesces by key)

/** The curve of a clip's speed over its own time (T3-03): presets, a graph with 2 to 4 points to drag (or arrow-key, or type below), and
 *  "Remove ramp". The clip keeps its length and window; only the pace inside changes. Its sound plays through the ramp, pitch kept (a reversed clip stays silent). */
export function RampSection({ clip }: { clip: Clip }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const readOnly = useProjectStore((s) => s.readOnly);
  const [draft, setDraft] = useState<SpeedRamp | null>(null);
  const [message, setMessage] = useState("");
  const key = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  // Audit 3 (O10): a preset picked low in a phone sheet drew its graph under the fold; the graph scrolls into view once it is there.
  const reveal = useRef(false);
  useEffect(() => {
    if (!reveal.current || !box.current) return;
    reveal.current = false;
    box.current.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" }); // M5 lane AN: no glide when motion is reduced
  });
  const target = speedTarget(project, selection);
  if (!target || target.still) return null;
  const committed = clip.ramp ?? null;
  const ramp = draft ?? committed;
  const group = target.group;

  const commit = async (next: SpeedRamp | null, announceText: string, coalesce?: number): Promise<void> => {
    if (next && !isValidRamp(next)) return void setMessage(t("ramp.invalid"));
    try {
      await store.apply(rampOps(group, next), coalesce, t("ramp.undoLabel"));
      setMessage("");
      announce(announceText);
    } catch {
      setMessage(t("ramp.failed"));
    }
  };
  const choose = (id: string): void => {
    const pre = RAMP_PRESETS.find((x) => x.id === id);
    if (pre) reveal.current = !committed;
    if (pre) void commit({ points: pre.points.map((x) => ({ ...x })) }, t("ramp.announcePreset", { name: t(`ramp.preset.${id}`) }));
  };
  const edit = (next: SpeedRamp | null): void => { if (next) void commit(next, t("ramp.announceEdit")); };
  const keyed = (next: SpeedRamp): void => {
    if (!key.current) key.current = ++session;
    void commit(next, t("ramp.announceEdit"), key.current);
  };

  const fromPointer = (e: PointerEvent, i: number, base: SpeedRamp): SpeedRamp => {
    const r = box.current!.getBoundingClientRect();
    const u = (e.clientX - r.left) / Math.max(1, r.width);
    const f = (e.clientY - r.top) / Math.max(1, r.height);
    return setPoint(base, i, { at: u * AT_ONE, speed: speedOfY(Math.min(1, Math.max(0, f))) });
  };
  const down = (e: PointerEvent<HTMLButtonElement>): void => { e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent<HTMLButtonElement>, i: number): void => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !ramp) return;
    setDraft(fromPointer(e, i, draft ?? ramp));
  };
  const up = (e: PointerEvent<HTMLButtonElement>): void => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const d = draft;
    setDraft(null);
    if (d) edit(d);
  };
  const arrow = (e: KeyboardEvent, i: number): void => {
    if (!ramp || readOnly) return;
    const big = e.shiftKey;
    const pt = ramp.points[i]!;
    let next: SpeedRamp | null = null;
    if (e.key === "ArrowLeft") next = setPoint(ramp, i, { at: pt.at - (big ? 50 : 10) });
    else if (e.key === "ArrowRight") next = setPoint(ramp, i, { at: pt.at + (big ? 50 : 10) });
    else if (e.key === "ArrowUp") next = setPoint(ramp, i, { speed: pt.speed * (big ? 1.5 : 1.1) + 1 });
    else if (e.key === "ArrowDown") next = setPoint(ramp, i, { speed: pt.speed / (big ? 1.5 : 1.1) - 1 });
    else if ((e.key === "Delete" || e.key === "Backspace") && removePoint(ramp, i)) next = removePoint(ramp, i);
    if (next) { e.preventDefault(); keyed(next); }
  };

  const path = ramp ? Array.from({ length: 61 }, (_, k) => `${k ? "L" : "M"}${((k / 60) * W).toFixed(1)} ${(yOf(Math.max(MIN_PACE, paceAt(ramp, k / 60) * 1000)) * H).toFixed(1)}`).join("") : "";
  const current = presetOf(ramp);
  return (
    <div className="insp ramp" data-testid="ramp-section" role="group" aria-labelledby="ramp-title">
      <h4 id="ramp-title" className="ramp-title">{t("ramp.title")}</h4>
      <div className="insp-row ramp-presets" role="group" aria-label={t("ramp.presets")}>
        {RAMP_PRESETS.map((x) => (
          <button key={x.id} type="button" aria-pressed={current === x.id} disabled={readOnly} data-testid={`ramp-preset-${x.id}`} onClick={() => choose(x.id)}>{t(`ramp.preset.${x.id}`)}</button>
        ))}
      </div>
      {!ramp && <p className="insp-help" data-testid="ramp-hint">{t("ramp.hint")}</p>}
      {ramp && (
        <>
          <div className="ramp-graph" ref={box} data-testid="ramp-graph">
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
              <line x1="0" x2={W} y1={yOf(1000) * H} y2={yOf(1000) * H} className="ramp-avg" />
              <path d={path} className="ramp-line" vectorEffect="non-scaling-stroke" />
            </svg>
            {ramp.points.map((q, i) => (
              <button
                key={i}
                type="button"
                className="ramp-pt"
                style={{ left: `${(q.at / AT_ONE) * 100}%`, top: `${yOf(q.speed) * 100}%` }}
                disabled={readOnly}
                data-testid={`ramp-point-${i}`}
                aria-label={t("ramp.pointLabel", { n: String(i + 1), at: String(Math.round(q.at / 10)), speed: fmt(q.speed) })}
                onPointerDown={down}
                onPointerMove={(e) => move(e, i)}
                onPointerUp={up}
                onPointerCancel={() => setDraft(null)}
                onKeyDown={(e) => arrow(e, i)}
                onBlur={() => { key.current = 0; }}
              />
            ))}
            <span className="ramp-axis ramp-axis-top">{fmt(MAX_PACE)}</span>
            <span className="ramp-axis ramp-axis-bottom">{fmt(MIN_PACE)}</span>
          </div>
          <p className="insp-help" data-testid="ramp-keys">{t(coarse() ? "ramp.touch" : "ramp.keys")}</p>
          <ul className="ramp-rows" aria-label={t("ramp.rows")}>
            {ramp.points.map((q, i) => {
              const end = i === 0 || i === ramp.points.length - 1;
              return (
                <li key={i} className="ramp-row">
                  <span className="ramp-n">{i + 1}</span>
                  <label className="insp-fl"><span>{t("ramp.at")}</span>
                    <input type="number" inputMode="decimal" disabled={readOnly || end} data-testid={`ramp-at-${i}`} min={0} max={100} step={1} key={`at${q.at}`} defaultValue={q.at / 10}
                      onBlur={(e) => e.currentTarget.value !== "" && edit(setPoint(ramp, i, { at: Number(e.currentTarget.value) * 10 }))}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /><em>%</em></label>
                  <label className="insp-fl"><span>{t("ramp.pace")}</span>
                    <input type="number" inputMode="decimal" disabled={readOnly} data-testid={`ramp-pace-${i}`} min={MIN_PACE / 1000} max={MAX_PACE / 1000} step={0.1} key={`sp${q.speed}`} defaultValue={Number((q.speed / 1000).toFixed(2))}
                      onBlur={(e) => e.currentTarget.value !== "" && edit(setPoint(ramp, i, { speed: Number(e.currentTarget.value) * 1000 }))}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /><em>×</em></label>
                  {i < ramp.points.length - 1 && (
                    <label className="insp-check ramp-smooth"><input type="checkbox" checked={!!q.smooth} disabled={readOnly} data-testid={`ramp-smooth-${i}`} onChange={(e) => edit(setPoint(ramp, i, { smooth: e.currentTarget.checked }))} /><span>{t("ramp.smooth")}</span></label>
                  )}
                  {!end && <button type="button" className="ramp-del" disabled={readOnly} data-testid={`ramp-remove-${i}`} aria-label={t("ramp.removePoint", { n: String(i + 1) })} onClick={() => edit(removePoint(ramp, i))}>×</button>}
                </li>
              );
            })}
          </ul>
          <div className="insp-row">
            <button type="button" disabled={readOnly || ramp.points.length >= MAX_POINTS} data-testid="ramp-add" onClick={() => edit(addPoint(ramp))}>{t("ramp.add")}</button>
            <button type="button" disabled={readOnly} data-testid="ramp-clear" onClick={() => void commit(null, t("ramp.announceClear"))}>{t("ramp.clear")}</button>
          </div>
          {clip.reverse && <p className="insp-help" data-testid="ramp-silent">{t("ramp.silent")}</p>}
        </>
      )}
      {message && <p className="insp-help" role="alert" data-testid="ramp-message">{message}</p>}
    </div>
  );
}
