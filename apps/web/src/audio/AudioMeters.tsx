import { useEffect, useRef } from "react";
import { useI18n } from "../i18n";
import { masterTap, onMasterTap, type MeterReading } from "./meterTap";
import "./meters.css";

/** Lowest level the bars show (dBFS); the scale is linear in dB from here to 0. */
export const FLOOR_DB = -60;
export const levelOf = (db: number): number => (db <= FLOOR_DB ? 0 : db >= 0 ? 1 : 1 - db / FLOOR_DB);
/** Readout text of a loudness value: one decimal, a real minus sign; a dash until there is enough sound. */
export const lufsText = (v: number, locale?: string): string => (Number.isFinite(v) ? new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v).replace("-", "−") : "–");

/**
 * Stereo peak meters with hold and a loudness readout (short-term and integrated LUFS) under the preview (T2-04, PV-05, `docs/features/loudness.md`).
 * It shows what is heard: the readings come from the master bus after the limiter (`preview/audio.ts`). Each animation frame writes styles straight
 * to four elements and the text at most 5 times a second; React renders this once. The loop runs only while there is sound or a falling bar.
 */
export function AudioMeters() {
  const { t, locale } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const holds = useRef<(HTMLSpanElement | null)[]>([]);
  const st = useRef<HTMLSpanElement>(null);
  const it = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let raf = 0;
    let textAt = 0;
    let cost = 0;
    let frames = 0;
    let stopTap: (() => void) | undefined;
    const paint = (r: MeterReading, now: number) => {
      for (let ch = 0; ch < 2; ch++) {
        const b = bars.current[ch];
        const h = holds.current[ch];
        const level = levelOf(r.peak[ch]!);
        if (b) {
          b.style.transform = `scaleX(${level})`;
          b.dataset.over = r.peak[ch]! > -1.05 ? "true" : "false";
        }
        if (h) h.style.transform = `translateX(${(levelOf(r.hold[ch]!) * 100).toFixed(2)}cqi)`;
      }
      if (now - textAt >= 200 || !r.active) {
        textAt = now;
        if (st.current) st.current.textContent = lufsText(r.shortTerm, locale);
        if (it.current) it.current.textContent = lufsText(r.integrated, locale);
        const el = root.current;
        if (el) {
          // For the smoke tests and assistive tech: the loudest channel in whole dB (empty when silent).
          const peak = Math.max(r.peak[0], r.peak[1]);
          el.dataset.peak = Number.isFinite(peak) ? String(Math.round(peak)) : "";
          el.dataset.integrated = Number.isFinite(r.integrated) ? r.integrated.toFixed(1) : "";
          // Full UX pass: the row shows while sound moves it; at rest it is a quiet strip of "–" that said nothing (meters.css fades it out).
          if (r.active) el.dataset.live = ""; else delete el.dataset.live;
          // The meters' own main-thread cost per animation frame (read + paint), microseconds on average: PERFORMANCE.md "Audio meters".
          if (frames > 0) el.dataset.costUs = String(Math.round((cost / frames) * 1000));
        }
      }
    };
    const frame = () => {
      raf = 0;
      const m = masterTap();
      if (!m) return;
      const t0 = performance.now();
      const r = m.tap.read(m.now());
      paint(r, t0);
      cost += performance.now() - t0;
      frames++;
      if (r.active) raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const attach = () => {
      const m = masterTap();
      if (!m || stopTap) return;
      stopTap = m.tap.onActive(wake);
      wake();
    };
    attach();
    const stopWait = onMasterTap(attach);
    return () => {
      stopWait();
      stopTap?.();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [locale]);

  return (
    <div className="au-meters" ref={root} role="group" aria-label={t("audio.meters")} data-testid="audio-meters">
      <div className="au-bars" aria-hidden="true">
        {[0, 1].map((ch) => (
          <span key={ch} className="au-track">
            <span className="au-fill" ref={(e) => { bars.current[ch] = e; }} />
            <span className="au-hold" ref={(e) => { holds.current[ch] = e; }} />
          </span>
        ))}
      </div>
      <span className="au-lufs" title={t("audio.lufs.title")}>
        <abbr title={t("audio.shortTerm")}>{t("audio.shortTerm.short")}</abbr> <span ref={st} data-testid="audio-short-term">{"–"}</span>
        <span className="au-sep" aria-hidden="true">·</span>
        <abbr title={t("audio.integrated")}>{t("audio.integrated.short")}</abbr> <span ref={it} data-testid="audio-integrated">{"–"}</span>
        <span className="au-unit">{t("audio.lufs")}</span>
      </span>
    </div>
  );
}
