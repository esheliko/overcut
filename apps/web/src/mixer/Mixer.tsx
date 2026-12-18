import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { announce } from "../a11y/announcer";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { touchSlide } from "../inspector/touchSlide";
import { masterTap, onMasterTap } from "../audio/meterTap";
import { AUDIO_PRESETS } from "../inspector/audioModel";
import type { AudioPreset } from "@app/engine-client";
import { clampDb, DEFAULT_DUCK_DB, DUCK_DEPTHS, duckOp, FX_AMOUNTS, fxOp, formatDb, gainOp, GAIN_STEP, MAX_TRACK_GAIN_DB, meterFraction, MIN_TRACK_GAIN_DB, mixerStrips, parseDb, type Strip } from "./mixerModel";
export { MIXER_EVENT, openMixer } from "./mixerModel";
import "../audio/meters.css";
import "./mixer.css";

/**
 * The mixer (M3 AU-02, `docs/features/mixer.md`): a strip per audio track (name, Mute, Solo, a dB field, the fader and a post-fader peak meter, and
 * "Duck under voice" with its depth: M3 T2-02) and
 * the master strip (the stereo meter after the -1 dBTP limiter, and how much the limiter is turning the mix down). One fader drag or one typing
 * session is one undo step; double-click puts a fader back to 0 dB. The meters are painted straight from an animation-frame loop that runs only
 * while there is sound.
 */
export function Mixer(): ReactNode {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const readOnly = useProjectStore((s) => s.readOnly);
  const strips = mixerStrips(project);
  const root = useRef<HTMLDivElement>(null);
  useMeters(root);
  if (!project) return null;
  return (
    <div className="mx" ref={root} data-testid="mixer">
      {strips.length === 0 && <p className="insp-empty" data-testid="mixer-none">{t("mixer.none")}</p>}
      {strips.map((s) => <TrackStrip key={s.id} strip={s} readOnly={readOnly} />)}
      <MasterStrip />
    </div>
  );
}

function TrackStrip({ strip, readOnly }: { strip: Strip; readOnly: boolean }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const key = useRef<number | undefined>(undefined);
  const dragging = useRef(false); // a pointer drag clicks into 0 dB; keyboard steps never snap (0.5 dB up from 0 must stay 0.5)
  const slide = useRef<Parameters<typeof touchSlide>[0]["current"]>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const off = readOnly || strip.locked;
  const name = strip.name;
  const readout = formatDb(strip.gainDb, t("mixer.inf"));
  const set = (db: number, snap = false) => void store.apply(gainOp(strip.id, clampDb(db, snap)), key.current, t("mixer.undoLabel", { name }));
  const toggle = (part: "muted" | "solo") => {
    const on = !strip[part];
    void store.apply({ op: "set_track_props", track: strip.id, [part]: on }, undefined, t(part === "muted" ? "mixer.muteUndo" : "mixer.soloUndo", { name }));
    announce(t(`timeline.say.track.${part === "muted" ? "mute" : "solo"}.${on ? "on" : "off"}`, { name }), "polite");
  };
  const reset = () => { key.current = undefined; set(0); };
  const duckDb = strip.duck?.amount_db ?? null;
  const setDuck = (db: number | null) => {
    void store.apply(duckOp(strip.id, db, strip.duck), undefined, t(db === null ? "mixer.duck.offUndo" : "mixer.duck.undo", { name }));
    announce(t(db === null ? "mixer.duck.saidOff" : "mixer.duck.saidOn", { name, db: formatDb(db ?? 0) }), "polite");
  };
  const depths: number[] = duckDb === null || (DUCK_DEPTHS as readonly number[]).includes(duckDb) ? [...DUCK_DEPTHS] : [...DUCK_DEPTHS, duckDb].sort((a, b) => b - a);
  const fxAmount = strip.fx?.amount ?? 1;
  const amounts: number[] = (FX_AMOUNTS as readonly number[]).includes(fxAmount) ? [...FX_AMOUNTS] : [...FX_AMOUNTS, fxAmount].sort((a, b) => b - a);
  const setFx = (preset: AudioPreset | null, amount = fxAmount) => {
    void store.apply(fxOp(strip.id, preset, amount), undefined, t("mixer.fx.undo", { name }));
    announce(preset ? t("audio.fx.saidOn", { preset: t(`audio.fx.preset.${preset}`) }) : t("audio.fx.saidOff"), "polite");
  };
  const p = (clampDb(strip.gainDb) - MIN_TRACK_GAIN_DB) / (MAX_TRACK_GAIN_DB - MIN_TRACK_GAIN_DB);
  return (
    <div className="mx-strip" role="group" aria-label={t("mixer.strip", { name })} data-testid={`mixer-strip-${name}`} data-track={strip.id} data-gain={strip.gainDb} data-live={strip.live || undefined}>
      <div className="mx-head">
        <span className="mx-name" title={name}>{name}{strip.holds && <small className="mx-holds" data-testid={`mixer-holds-${name}`}> · {t(`mixer.holds.${strip.holds}`)}</small>}</span>
        <button type="button" className="mx-sw" data-part="mute" aria-pressed={strip.muted} aria-label={t("mixer.mute", { name })} title={t("mixer.mute", { name })} disabled={readOnly} data-testid={`mixer-mute-${name}`} onClick={() => toggle("muted")}>{t("mixer.m")}</button>
        <button type="button" className="mx-sw" data-part="solo" aria-pressed={strip.solo} aria-label={t("mixer.solo", { name })} title={t("mixer.solo", { name })} disabled={readOnly} data-testid={`mixer-solo-${name}`} onClick={() => toggle("solo")}>{t("mixer.s")}</button>
        <input
          className="mx-db"
          dir="ltr"
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          spellCheck={false}
          aria-label={t("mixer.gain", { name })}
          data-testid={`mixer-db-${name}`}
          disabled={off}
          value={typed ?? readout}
          onFocus={(e) => { key.current = newGestureKey(); setTyped(readout); e.currentTarget.select(); }}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setTyped(v);
            const db = parseDb(v);
            if (db === null) return;
            const raw = Number(v.replace(/\u2212/g, "-").replace(",", ".").replace(/\s*db$/i, ""));
            setNote(Number.isFinite(raw) && (raw > MAX_TRACK_GAIN_DB || raw < MIN_TRACK_GAIN_DB) ? t("mixer.clamped", { min: formatDb(MIN_TRACK_GAIN_DB, t("mixer.inf")), max: formatDb(MAX_TRACK_GAIN_DB) }) : "");
            set(db);
          }}
          onBlur={() => { key.current = undefined; setTyped(null); setNote(""); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
          onDoubleClick={reset}
        />
      </div>
      <div className="mx-fader" {...(off ? {} : touchSlide(slide, { begin: () => { key.current = newGestureKey(); }, set: (x) => set(x, true), end: () => { key.current = undefined; } }))}>
        <input
          type="range"
          className="insp-slider"
          data-testid={`mixer-fader-${name}`}
          data-detent={0} // a finger drag sticks at 0 dB (touchSlide.ts)
          aria-label={t("mixer.fader", { name })}
          aria-valuetext={readout}
          disabled={off}
          min={MIN_TRACK_GAIN_DB}
          max={MAX_TRACK_GAIN_DB}
          step={GAIN_STEP}
          value={clampDb(strip.gainDb)}
          style={{ "--p": `${(p * 100).toFixed(2)}%`, "--z": `${((-MIN_TRACK_GAIN_DB / (MAX_TRACK_GAIN_DB - MIN_TRACK_GAIN_DB)) * 100).toFixed(2)}%` } as CSSProperties}
          onPointerDown={() => { key.current = newGestureKey(); dragging.current = true; }}
          onPointerUp={() => { key.current = undefined; dragging.current = false; }}
          onPointerCancel={() => { key.current = undefined; dragging.current = false; }}
          onKeyDown={() => { key.current ??= newGestureKey(); }}
          onKeyUp={() => { key.current = undefined; }}
          onDoubleClick={reset}
          onChange={(e) => set(Number(e.currentTarget.value), dragging.current)}
        />
        <span className="mx-meter" aria-hidden="true" data-meter={strip.id}><span className="au-fill" /><span className="au-hold" /></span>
      </div>
      <div className="mx-duck" data-on={duckDb !== null || undefined}>
        <button type="button" className="mx-duck-sw" aria-pressed={duckDb !== null} title={t("mixer.duck.title")} disabled={off} data-testid={`mixer-duck-${name}`} onClick={() => setDuck(duckDb === null ? DEFAULT_DUCK_DB : null)}>
          {t("mixer.duck")}
        </button>
        {duckDb !== null && (
          <select className="mx-duck-db" aria-label={t("mixer.duck.depth", { name })} disabled={off} data-testid={`mixer-duck-db-${name}`} value={duckDb} onChange={(e) => setDuck(Number(e.currentTarget.value))}>
            {depths.map((d) => <option key={d} value={d}>{formatDb(d)}</option>)}
          </select>
        )}
      </div>
      <div className="mx-duck mx-fx" data-on={strip.fx !== null || undefined}>
        <select className="mx-duck-db mx-fx-pick" aria-label={t("mixer.fx.label", { name })} title={t("mixer.fx.title")} disabled={off} data-testid={`mixer-fx-${name}`} value={strip.fx?.preset ?? ""} onChange={(e) => { const v = e.currentTarget.value; setFx((AUDIO_PRESETS as readonly string[]).includes(v) ? (v as AudioPreset) : null); }}>
          <option value="">{t("mixer.fx")}: {t("audio.fx.none")}</option>
          {AUDIO_PRESETS.map((pr) => <option key={pr} value={pr}>{t(`audio.fx.preset.${pr}`)}</option>)}
        </select>
        {strip.fx && (
          <select className="mx-duck-db" aria-label={t("mixer.fx.amount", { name })} disabled={off} data-testid={`mixer-fx-amount-${name}`} value={fxAmount} onChange={(e) => setFx(strip.fx!.preset, Number(e.currentTarget.value))}>
            {amounts.map((a) => <option key={a} value={a}>{Math.round(a * 100)}%</option>)}
          </select>
        )}
      </div>
      <span className="insp-note mx-note" role="status" aria-live="polite">{note}</span>
    </div>
  );
}

function MasterStrip(): ReactNode {
  const { t } = useI18n();
  return (
    <div className="mx-strip mx-master" role="group" aria-label={t("mixer.master")} data-testid="mixer-master">
      <div className="mx-head">
        <span className="mx-name">{t("mixer.master")}</span>
        <span className="mx-limiter" title={t("mixer.limiter.title")}>{t("mixer.limiter")} <span className="mx-gr" data-gr="" data-testid="mixer-gr">{t("mixer.gr.none")}</span></span>
      </div>
      <span className="mx-bars" aria-hidden="true">
        {[0, 1].map((ch) => <span key={ch} className="mx-meter" data-meter={`master:${ch}`}><span className="au-fill" /><span className="au-hold" /></span>)}
      </span>
    </div>
  );
}

/** One animation-frame loop for every meter of the mixer: track bars from the track tap, the master from the preview meter's last reading. */
function useMeters(root: { current: HTMLElement | null }): void {
  const { t } = useI18n();
  useEffect(() => {
    let raf = 0;
    let cost = 0;
    let frames = 0;
    let textAt = 0;
    let stopTap: (() => void) | undefined;
    const bar = (el: Element | null | undefined, peak: number, hold: number) => {
      if (!el) return;
      const fill = el.firstElementChild as HTMLElement | null;
      const mark = el.lastElementChild as HTMLElement | null;
      if (fill) { fill.style.transform = `scaleX(${meterFraction(peak)})`; fill.dataset.over = peak > -1.05 ? "true" : "false"; }
      if (mark) mark.style.transform = `translateX(${(meterFraction(hold) * 100).toFixed(2)}cqi)`;
    };
    const frame = () => {
      raf = 0;
      const m = masterTap();
      const el = root.current;
      if (!m || !el) return;
      const t0 = performance.now();
      const now = m.now();
      const r = m.tracks?.read(now);
      let active = !!r?.active;
      if (r) {
        for (const [track, lv] of r.levels) {
          const meter = el.querySelector(`[data-meter="${track}"]`);
          bar(meter, lv.peak, lv.hold);
          const strip = meter?.closest<HTMLElement>(".mx-strip");
          if (strip && t0 - textAt >= 200) strip.dataset.peak = Number.isFinite(lv.peak) ? String(Math.round(lv.peak)) : "";
        }
      }
      const last = m.tap.lastRead;
      if (last) {
        for (let ch = 0; ch < 2; ch++) bar(el.querySelector(`[data-meter="master:${ch}"]`), last.peak[ch]!, last.hold[ch]!);
        if (last.active) active = true;
      }
      if (t0 - textAt >= 200 || !active) {
        textAt = t0;
        const gr = el.querySelector<HTMLElement>(".mx-gr");
        const red = r?.reductionDb ?? 0;
        if (gr) { gr.textContent = red >= 0.05 ? `−${red.toFixed(1)} dB` : t("mixer.gr.none"); gr.dataset.gr = red >= 0.05 ? red.toFixed(1) : ""; }
        if (frames > 0) el.dataset.costUs = String(Math.round((cost / frames) * 1000));
      }
      cost += performance.now() - t0;
      frames++;
      if (active) raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const attach = () => {
      const m = masterTap();
      if (!m || stopTap) return;
      const a = m.tap.onActive(wake);
      const b = m.tracks?.onActive(wake);
      stopTap = () => { a(); b?.(); };
      wake();
    };
    attach();
    const stopWait = onMasterTap(attach);
    return () => {
      stopWait();
      stopTap?.();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [root, t]);
}
