import { useState, type InputHTMLAttributes, type KeyboardEvent } from "react";

/**
 * FH3-1 (lane U): the one number field for the inspector, effects, masks, transitions and speed. It keeps what the person types as text and
 * commits a value only on blur or Enter (Enter keeps the cursor in the field; Escape drops the draft), so "0.7" typed key by key stays "0.7" and no half-typed value is applied or
 * rewritten under the cursor. Spinner clicks and the Up/Down keys are not typing, so they commit at once.
 */
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "type"> & {
  value: number;
  /** Called with a finite number only; the caller clamps. */
  onCommit(next: number): void;
};

export function NumberField({ value, onCommit, onBlur, onKeyDown, ...rest }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    const n = Number(text);
    if (text.trim() !== "" && Number.isFinite(n)) onCommit(n);
  };
  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    // M4 sim 8: Enter commits and the cursor stays in the field (it used to blur, so the next Delete or Backspace reached the timeline and
    // deleted the selected clip). The text is selected, so the next number typed replaces it.
    if (e.key === "Enter") { if (draft !== null) { commit(draft); setDraft(null); } e.currentTarget.select(); }
    else if (e.key === "Escape" && draft !== null) { setDraft(null); e.currentTarget.blur(); }
  };
  return (
    <input
      {...rest}
      type="number"
      inputMode="decimal"
      value={draft ?? String(value)}
      onChange={(e) => {
        const text = e.currentTarget.value;
        const typing = typeof (e.nativeEvent as InputEvent).inputType === "string";
        if (typing) setDraft(text);
        else commit(text);
      }}
      onKeyDown={keyDown}
      onBlur={(e) => {
        if (draft !== null) { commit(draft); setDraft(null); }
        onBlur?.(e);
      }}
    />
  );
}
