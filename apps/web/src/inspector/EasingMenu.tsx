import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Easing } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { EASING_CHOICES, type EasingId } from "./keyframeModel";

/** Curve glyphs (20x20) for the easing choices: what the motion between two keys looks like. */
const CURVES: Record<EasingId, string> = {
  linear: "M3 17 17 3",
  "ease-in": "M3 17C8.9 17 17 17 17 3",
  "ease-out": "M3 17C3 3 11.1 3 17 3",
  "ease-in-out": "M3 17C8.9 17 11.1 3 17 3",
  hold: "M3 17H10V3H17",
  custom: "M3 17C6 5 10 19 17 3",
};
export function Curve({ id }: { id: EasingId }): ReactNode {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
      <path d={CURVES[id]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The easing of the key at the playhead: one button showing the curve and its name; it opens a row of curve choices (not a native select). */
export function EasingMenu({ value, disabled, onPick, testId }: { value: EasingId; disabled: boolean; onPick: (e: Easing) => void; testId: string }): ReactNode {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc, true); };
  }, [open]);
  const name = (id: EasingId) => t(`inspector.ease.${id}` as `inspector.ease.${EasingId}`);
  return (
    <div className="insp-ease" ref={root}>
      <button type="button" className="insp-ease-btn" data-testid={testId} data-value={value} aria-haspopup="menu" aria-expanded={open} aria-label={`${t("inspector.easing")}: ${name(value)}`} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <Curve id={value} />
        <span>{name(value)}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div className="insp-ease-pop" role="menu" aria-label={t("inspector.easing")}>
          {EASING_CHOICES.map((c) => (
            <button key={c.id} type="button" role="menuitemradio" aria-checked={value === c.id} data-testid={`${testId}-${c.id}`} title={name(c.id)} aria-label={name(c.id)} onClick={() => { setOpen(false); onPick(c.easing); }}>
              <Curve id={c.id} />
              <span>{name(c.id)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
