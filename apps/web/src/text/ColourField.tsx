import { useEffect, useId, useState, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { parseHex, SWATCHES } from "./textModel";

/**
 * A title colour (M3 W1A-3): the native colour well, a hex field and a short row of swatches (white, yellow, black, red, blue), so an exact colour
 * is set by keyboard and the usual caption colours are one tap. A full `#rrggbb` applies as it is typed; `#rgb` applies on Enter or when the field
 * is left. Anything else shows an inline error and changes nothing.
 */
export function ColourField({ label, value, disabled, testid, onPick, onEnd }: { label: string; value: string; disabled: boolean; testid: string; onPick(hex: string): void; onEnd(): void }): ReactNode {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  // The colour changed elsewhere (well, swatch, undo): the field shows it, unless the person is typing in it.
  useEffect(() => { setBad(false); }, [value]);
  const text = draft ?? value;
  const commit = () => {
    onEnd();
    if (draft === null) return;
    const hex = parseHex(draft);
    if (!hex) return setBad(true);
    setBad(false);
    setDraft(null);
    if (hex !== value) onPick(hex);
  };
  return (
    <div className="text-colour-field" role="group" aria-label={label} data-testid={`${testid}-field`}>
      <label className="insp-field text-colour">
        <span>{label}</span>
        <input type="color" value={value} disabled={disabled} data-testid={testid} aria-label={label} onFocus={onEnd} onBlur={onEnd} onChange={(e) => { setDraft(null); setBad(false); onPick(e.currentTarget.value); }} />
        <input type="text" className="text-hex" value={text} disabled={disabled} data-testid={`${testid}-hex`} aria-label={t("text.colour.hex", { name: label })} aria-invalid={bad || undefined} aria-describedby={bad ? `${id}-err` : undefined}
          inputMode="text" autoCapitalize="off" autoComplete="off" spellCheck={false} maxLength={7} dir="ltr"
          onFocus={onEnd} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape" && draft !== null) { e.stopPropagation(); setDraft(null); setBad(false); } }}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setDraft(v);
            setBad(false);
            const hex = /^#?[0-9a-f]{6}$/i.test(v.trim()) ? parseHex(v) : null;
            if (hex && hex !== value) onPick(hex);
          }} />
      </label>
      {bad && <p className="text-hex-err" id={`${id}-err`} role="alert" data-testid={`${testid}-error`}>{t("text.colour.bad")}</p>}
      <div className="text-swatches" role="group" aria-label={t("text.colour.swatches", { name: label })}>
        {SWATCHES.map((s) => (
          <button key={s.hex} type="button" className="text-swatch" style={{ background: s.hex }} disabled={disabled} aria-pressed={value === s.hex} data-testid={`${testid}-swatch-${s.id}`}
            aria-label={t(`text.colour.${s.id}`)} title={`${t(`text.colour.${s.id}`)} ${s.hex}`} onClick={() => { onEnd(); setDraft(null); setBad(false); onPick(s.hex); }} />
        ))}
      </div>
    </div>
  );
}
