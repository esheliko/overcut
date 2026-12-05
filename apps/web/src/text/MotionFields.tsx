import type { ReactNode } from "react";
import type { MotionPreset, MotionUnit, TextContent } from "@app/engine-client";
import { useI18n } from "../i18n";
import { MOTION_PRESETS, MOTION_SECONDS, MOTION_SLOTS, MOTION_UNITS, motionHasUnit, motionSeconds, type MotionSlot, type TextEdit } from "./textModel";

/**
 * The Text tab's animations (M3 T2-01): In, Out and Loop, each a preset (none, fade, slide up, pop, typewriter, word by word), what moves for
 * fade / slide / pop (all at once, word by word, letter by letter) and how long it takes. Native selects and a number field: keyboard and
 * touch alike, 44 px targets.
 */
export function MotionFields({ content, readOnly, apply, onEnd }: { content: TextContent; readOnly: boolean; apply: (e: TextEdit, coalesce?: boolean) => void; onEnd: () => void }): ReactNode {
  const { t } = useI18n();
  const slot = (s: MotionSlot) => {
    const m = content.motion?.[s] ?? undefined;
    return (
      <fieldset className="text-motion" key={s} data-testid={`text-motion-${s}`}>
        <legend>{t(`text.motion.${s}`)}</legend>
        <label className="insp-field text-select">
          <span>{t("text.motion.preset")}</span>
          <select value={m?.preset ?? ""} disabled={readOnly} data-testid={`text-motion-${s}-preset`}
            onChange={(e) => { const v = e.currentTarget.value; apply({ k: "motion", slot: s, preset: v ? (v as MotionPreset) : null }, false); }}>
            <option value="">{t("text.motion.none")}</option>
            {MOTION_PRESETS.map((p) => <option key={p} value={p}>{t(`text.motion.${p}`)}</option>)}
          </select>
        </label>
        {m && motionHasUnit(m.preset) && (
          <label className="insp-field text-select">
            <span>{t("text.motion.by")}</span>
            <select value={m.by ?? "whole"} disabled={readOnly} data-testid={`text-motion-${s}-by`}
              onChange={(e) => apply({ k: "motion", slot: s, by: e.currentTarget.value as MotionUnit }, false)}>
              {MOTION_UNITS.map((u) => <option key={u} value={u}>{t(`text.motion.by.${u}`)}</option>)}
            </select>
          </label>
        )}
        {m && (
          <label className="insp-field text-num">
            <span>{t(s === "loop" ? "text.motion.period" : "text.motion.length")}</span>
            <input type="number" inputMode="decimal" min={MOTION_SECONDS.min} max={MOTION_SECONDS.max} step={0.1} value={motionSeconds(m, s)} disabled={readOnly} data-testid={`text-motion-${s}-seconds`}
              onFocus={onEnd} onBlur={onEnd} onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v) && v > 0) apply({ k: "motion", slot: s, seconds: v }); }} />
            <em>s</em>
          </label>
        )}
      </fieldset>
    );
  };
  return (
    <div className="text-motions" role="group" aria-label={t("text.motion")} data-testid="text-motions">
      <span className="text-motions-label">{t("text.motion")}</span>
      {MOTION_SLOTS.map(slot)}
    </div>
  );
}
