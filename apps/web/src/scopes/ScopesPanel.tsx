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
const KINDS: readonly ScopeKind[] = ["waveform", "parade", "vector", "histogram"];
const PRIMARIES: readonly { id: string; rgb: readonly [number, number, number] }[] = [
  { id: "red", rgb: [1, 0, 0] }, { id: "yellow", rgb: [1, 1, 0] }, { id: "green", rgb: [0, 1, 0] },
  { id: "cyan", rgb: [0, 1, 1] }, { id: "blue", rgb: [0, 0, 1] }, { id: "magenta", rgb: [1, 0, 1] },
];

/**
 * The scopes (M4 T2-05, `docs/features/scopes.md`), off by default. M4 UX rethink: they sit at the top of the Effects tool (rail panel or phone
 * sheet), above the colour controls they judge, instead of a card floating over the timeline, Details or the whole phone sheet (FD5-2, FP5-3,
 * FH3-2), so a slider and its scope are always seen together and nothing is covered. While open they ask the preview Worker for the scopes of the
 * presented frame (`scopeSource.ts`), at most 15 times a second; closed, nothing runs.
 */
export function ScopesPanel(): ReactNode {
  const view = useScopeView();
  const { t } = useI18n();
  // The card is drawn again when the Effects tool changes what it shows (a new selection, a tab): only a real close says so and gives focus back.
  useEffect(() => {
    if (view.open || !shown) return;
    shown = false;
    announce(t("scopes.closed"), "polite");
    if (before && document.contains(before)) before.focus({ preventScroll: true });
    before = null;
  }, [view.open, t]);
  return view.open ? <Open kind={view.kind} /> : null;
}
/** Whether the open scopes have been announced (and focused) already, and where focus was before they opened. */
let shown = false;
let before: HTMLElement | null = null;

function Open({ kind }: { kind: ScopeKind }): ReactNode {
  const { t } = useI18n();
  const [frame, setFrame] = useState<ScopeFrame | null>(null);
  const [asked, setAsked] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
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
  // FD5-1: the preview draws a change a moment after the project changes, so a paused change asks again once it has settled.
  useEffect(() => { pump.current(); const later = setTimeout(() => pump.current(), 350); return () => clearTimeout(later); }, [project, playhead]);

  // Keyboard: Escape closes; focus starts on the active scope button when they open and goes back where it was when they close.
  useEffect(() => {
    if (shown) return;
    shown = true;
    before = document.activeElement as HTMLElement | null;
    announce(t("scopes.opened"), "polite");
    rootRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, [t]);
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setScopesOpen(false); } };

  const sum = frame ? summarise(frame.stats) : null;
  return (
    <section ref={rootRef} className="scopes" role="region" aria-label={t("scopes.title")} data-testid="scopes" data-kind={kind} onKeyDown={onKey}>
      <header className="scopes-head">
        <h3>{t("scopes.title")}</h3>
        <div className="scopes-kinds" role="group" aria-label={t("scopes.kind")}>
          {KINDS.map((k) => (
            <button key={k} type="button" className="scopes-kind" aria-pressed={kind === k} data-testid={`scopes-${k}`} onClick={() => setScopeKind(k)}>{t(`scopes.${k}`)}</button>
          ))}
        </div>
        <button type="button" className="icon-btn" aria-label={t("scopes.close")} title={t("scopes.close.hint")} data-testid="scopes-close" onClick={() => setScopesOpen(false)}><Icon name="close" size={20} /></button>
      </header>
      <div className="scopes-view" data-testid="scopes-view" role="img" aria-label={t(`scopes.${kind}.label`)}>
        {frame && kind === "waveform" && <Trace img={frame.waveform} className="scopes-wave" grid={<WaveGrid />} />}
        {frame && kind === "parade" && <Trace img={frame.parade} className="scopes-wave" grid={<WaveGrid />} />}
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
