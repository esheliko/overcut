import { useState, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { useRovingTabindex } from "../a11y/roving";
import "./sheet.css";

/**
 * M5 B0-3 / B0-16 / B0-17: a long tool split into parts on a phone. In a phone tool sheet (`.library[data-detent]`) a row of sub-tabs shows one part
 * at a time, so no part is much taller than the sheet (Colour was one 1535 px scroll through a 209 px window). Everywhere else (the docked panel on a
 * tablet or desktop) the row is not drawn and every part shows, in the same order as before: this changes nothing there (sheet.css).
 */
export function useSheetParts<P extends string>(parts: readonly P[], first: P): { part: P; setPart(p: P): void; on(p: P): { "data-sheet-part": P; "data-on": "" | undefined } } {
  const [cur, setPart] = useState<P>(first);
  const part = parts.includes(cur) ? cur : parts[0]!;
  return { part, setPart, on: (p) => ({ "data-sheet-part": p, "data-on": p === part ? "" : undefined }) };
}

/** The sub-tab row (drawn only in a phone sheet). `label` names the group for screen readers; each part's visible name is `names[p]`. */
export function SheetPartTabs<P extends string>({ parts, part, onPart, names, label, testId }: { parts: readonly P[]; part: P; onPart(p: P): void; names: Record<P, string>; label: string; testId: string }): ReactNode {
  const { dir } = useI18n();
  const roving = useRovingTabindex(parts.length, { rtl: dir === "rtl", onMove: (i) => onPart(parts[i]!) });
  if (parts.length < 2) return null;
  return (
    <div className="segmented sheet-parts" role="tablist" aria-label={label} data-testid={testId}>
      {parts.map((p, i) => (
        <button key={p} type="button" role="tab" aria-selected={p === part} data-testid={`${testId}-${p}`} {...roving.itemProps(i)} onClick={() => onPart(p)}>{names[p]}</button>
      ))}
    </div>
  );
}
