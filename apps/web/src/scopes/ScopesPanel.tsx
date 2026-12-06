import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { useProjectStore } from "../store/projectStore";
import { chroma709, summarise, type ScopeFrame } from "./scopeMath";
import { requestScope, setScopeKind, setScopesOpen, useScopeView, type ScopeKind } from "./scopeSource";
import "./scopes.css";

/** Scopes refresh at most this often while playing; paused, a change shows at once (the first request after a quiet moment is immediate). */
export const SCOPE_MIN_MS = 66;
const KINDS: readonly ScopeKind[] = ["waveform", "vector", "histogram"];
const PRIMARIES: readonly { id: string; rgb: readonly [number, number, number] }[] = [
  { id: "red", rgb: [1, 0, 0] }, { id: "yellow", rgb: [1, 1, 0] }, { id: "green", rgb: [0, 1, 0] },
  { id: "cyan", rgb: [0, 1, 1] }, { id: "blue", rgb: [0, 0, 1] }, { id: "magenta", rgb: [1, 0, 1] },
];

/**
 * The scopes panel (M4 T2-05, `docs/features/scopes.md`): a docked card on wide screens and a bottom sheet on phones, off by default. While it is
 * open it asks the preview Worker for the scopes of the presented frame (`scopeSource.ts`), at most 15 times a second; closed, nothing runs.
 */
export function ScopesPanel(): ReactNode {
  const view = useScopeView();
  return view.open ? <Open kind={view.kind} /> : null;
}

/** FD5-2 / FT5-12 (lane T): on a wide screen the panel floats in a corner and a button moves it round, so a colour change and its scope can be seen together. */
type Corner = "top-right" | "top-left" | "bottom-right" | "bottom-left";
const NEXT: Record<Corner, Corner> = { "top-right": "bottom-right", "bottom-right": "bottom-left", "bottom-left": "top-left", "top-left": "top-right" };
const CORNER_KEY = "overcut.scopes.corner";
const readCorner = (): Corner => { try { const c = sessionStorage.getItem(CORNER_KEY); if (c && c in NEXT) return c as Corner; } catch { /* no storage */ } return "top-right"; };

function Open({ kind }: { kind: ScopeKind }): ReactNode {
  const { t } = useI18n();
  const [frame, setFrame] = useState<ScopeFrame | null>(null);
  const [asked, setAsked] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const [corner, setCorner] = useState<Corner>(readCorner);
  const project = useProjectStore((s) => s.project);
  const playhead = useProjectStore((s) => s.playhead);
  const dirty = useRef(0);
  const pump = useRef<() => void>(() => undefined);

  // The refresh loop: one request in flight, at most one every SCOPE_MIN_MS, the latest change always gets a final request.
  useEffect(() => {
    let alive = true, busy = false, last = 0, timer: ReturnType<typeof setTimeout> | undefined, seen = -1;
    const run = async () => {
      timer = undefined;
      if (!alive || document.hidden) return;
      if (busy) return;
      const wait = SCOPE_MIN_MS - (performance.now() - last);
      if (wait > 0) { timer = setTimeout(() => void run(), wait); return; }
      busy = true; last = performance.now(); seen = dirty.current;
      const f = await requestScope();
      busy = false;
      if (!alive) return;
      setAsked(true);
      setFrame(f);
      if (dirty.current !== seen) void run(); // something changed while it was measuring
    };
    pump.current = () => { dirty.current++; if (!timer && !busy) void run(); };
    pump.current();
    return () => { alive = false; if (timer) clearTimeout(timer); pump.current = () => undefined; };
  }, []);
  useEffect(() => { pump.current(); }, [project, playhead]);

  // Keyboard: Escape closes; focus starts on the active scope button and goes back where it was.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    announce(t("scopes.opened"), "polite");
    rootRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    return () => { announce(t("scopes.closed"), "polite"); if (prev && document.contains(prev)) prev.focus({ preventScroll: true }); };
  }, [t]);
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setScopesOpen(false); } };

  const sum = frame ? summarise(frame.stats) : null;
  return (
    <section ref={rootRef} className="scopes" role="region" aria-label={t("scopes.title")} data-testid="scopes" data-kind={kind} data-corner={corner} onKeyDown={onKey}>
      <header className="scopes-head">
        <h3>{t("scopes.title")}</h3>
        <div className="scopes-kinds" role="group" aria-label={t("scopes.kind")}>
          {KINDS.map((k) => (
            <button key={k} type="button" className="scopes-kind" aria-pressed={kind === k} data-testid={`scopes-${k}`} onClick={() => setScopeKind(k)}>{t(`scopes.${k}`)}</button>
          ))}
        </div>
        <button type="button" className="icon-btn scopes-move" aria-label={t("scopes.move", { where: t(`scopes.corner.${NEXT[corner]}`) })} title={t("scopes.move", { where: t(`scopes.corner.${NEXT[corner]}`) })} data-testid="scopes-move" onClick={() => { const c = NEXT[corner]; setCorner(c); try { sessionStorage.setItem(CORNER_KEY, c); } catch { /* private mode: it just resets next time */ } }}><Icon name="move" size={20} /></button>
        <button type="button" className="icon-btn" aria-label={t("scopes.close")} title={t("scopes.close.hint")} data-testid="scopes-close" onClick={() => setScopesOpen(false)}><Icon name="close" size={20} /></button>
      </header>
      <div className="scopes-view" data-testid="scopes-view" role="img" aria-label={t(`scopes.${kind}.label`)}>
        {frame && kind === "waveform" && <Trace img={frame.waveform} className="scopes-wave" grid={<WaveGrid />} />}
        {frame && kind === "vector" && <Trace img={frame.vector} className="scopes-vec" grid={<VecGrid />} />}
        {frame && kind === "histogram" && <Histogram hist={frame.hist} />}
        {!frame && <p className="scopes-empty" data-testid="scopes-empty">{asked ? t("scopes.empty") : ""}</p>}
      </div>
      <p className="scopes-summary" data-testid="scopes-summary">{sum ? t("scopes.summary", { highlights: sum.highlights, shadows: sum.shadows, brightness: sum.brightness, saturation: sum.saturation }) : " "}</p>
    </section>
  );
}

/** One rendered trace image on a canvas the size of the image (CSS stretches it to the card). */
function Trace({ img, className, grid }: { img: { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> }; className: string; grid: ReactNode }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    if (c.width !== img.width || c.height !== img.height) { c.width = img.width; c.height = img.height; }
    g.putImageData(new ImageData(img.rgba, img.width, img.height), 0, 0);
  }, [img]);
  return <div className={className}>{grid}<canvas ref={ref} aria-hidden="true" /></div>;
}

function WaveGrid(): ReactNode {
  return (
    <svg className="scopes-grid" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {[0, 25, 50, 75, 100].map((v) => <line key={v} x1="0" x2="100" y1={100 - v} y2={100 - v} vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

function VecGrid(): ReactNode {
  const { t } = useI18n();
  return (
    <>
      <svg className="scopes-grid" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="40" vectorEffect="non-scaling-stroke" /><circle cx="50" cy="50" r="20" vectorEffect="non-scaling-stroke" />
        <line x1="0" x2="100" y1="50" y2="50" vectorEffect="non-scaling-stroke" /><line x1="50" x2="50" y1="0" y2="100" vectorEffect="non-scaling-stroke" />
      </svg>
      {PRIMARIES.map((p) => {
        const { cb, cr } = chroma709(p.rgb[0] * 191, p.rgb[1] * 191, p.rgb[2] * 191);
        return <span key={p.id} className="scopes-target" style={{ insetInlineStart: `${(cb + 0.5) * 100}%`, insetBlockStart: `${(0.5 - cr) * 100}%` }} aria-hidden="true">{t(`scopes.${p.id}`)}</span>;
      })}
    </>
  );
}

const path = (bins: Uint32Array, top: number): string => {
  let d = "";
  for (let i = 0; i < bins.length; i++) d += `${i === 0 ? "M" : "L"}${i} ${(100 - Math.min(100, (bins[i]! / top) * 100)).toFixed(1)}`;
  return d;
};

function Histogram({ hist }: { hist: ScopeFrame["hist"] }): ReactNode {
  // The scale ignores the two end bins (a black or white edge would flatten everything else); they are drawn clipped at the top.
  let top = 1;
  for (const b of [hist.r, hist.g, hist.b, hist.luma]) for (let i = 1; i < 255; i++) if (b[i]! > top) top = b[i]!;
  return (
    <div className="scopes-hist">
      <svg className="scopes-grid" viewBox="0 0 255 100" preserveAspectRatio="none" aria-hidden="true">
        {[0, 25, 50, 75, 100].map((v) => <line key={v} x1={(v / 100) * 255} x2={(v / 100) * 255} y1="0" y2="100" vectorEffect="non-scaling-stroke" />)}
        <path className="h-l" d={path(hist.luma, top)} vectorEffect="non-scaling-stroke" />
        <path className="h-r" d={path(hist.r, top)} vectorEffect="non-scaling-stroke" />
        <path className="h-g" d={path(hist.g, top)} vectorEffect="non-scaling-stroke" />
        <path className="h-b" d={path(hist.b, top)} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
