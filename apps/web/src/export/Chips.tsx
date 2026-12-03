/** A row of choice chips (one pressed), the export dialog's own picker in place of a native select (W3-5): every option visible, 44 px targets,
 *  arrow keys move the choice (a radio group), the pressed chip is the only tab stop. */
import { useRef, type KeyboardEvent, type ReactNode } from "react";

/** `glyph`: a small picture above the label (the Canvas dialog's ratio shapes); `tile`: the row shows tiles (`ex-tiles`) instead of pills. */
export interface ChipOption<V extends string | number> { value: V; label: string; title?: string; disabled?: boolean; glyph?: ReactNode }

export function Chips<V extends string | number>({ label, options, value, onChange, testid, tiles = false, rowTestid }: { label: string; options: readonly ChipOption<V>[]; value: V; onChange(v: V): void; testid: string; tiles?: boolean; rowTestid?: string }) {
  const row = useRef<HTMLDivElement>(null);
  const key = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const n = options.length;
    const dir = e.key === "Home" ? 1 : e.key === "End" ? -1 : step;
    let to = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : step ? (i + step + n) % n : -1;
    if (to < 0) return;
    // A disabled chip (the Canvas dialog's "Match first clip" once a picture is in) is skipped, as a native select skips a disabled option.
    for (let k = 0; k < n && options[to]!.disabled; k++) to = (to + dir + n) % n;
    if (options[to]!.disabled) return;
    e.preventDefault();
    onChange(options[to]!.value);
    row.current?.querySelectorAll<HTMLButtonElement>("button")[to]?.focus();
  };
  return (
    <div className="ex-chips-field" data-testid={rowTestid}>
      <span className="ex-chips-label" id={`${testid}-l`}>{label}</span>
      <div ref={row} className={tiles ? "ex-chips ex-tiles" : "ex-chips"} role="radiogroup" aria-labelledby={`${testid}-l`} data-testid={testid} data-value={String(value)}>
        {options.map((o, i) => (
          <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} disabled={o.disabled} tabIndex={o.value === value ? 0 : -1} className={tiles ? "ex-chip ex-tile" : "ex-chip"} title={o.title ?? o.label}
            onClick={() => onChange(o.value)} onKeyDown={(e) => key(e, i)} data-testid={`${testid}-${o.value}`}>
            {o.glyph}{tiles ? <span>{o.label}</span> : o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
