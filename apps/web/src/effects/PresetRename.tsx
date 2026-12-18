import { useState } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";

/** A saved preset or look can be renamed in place (FD5-15): a pencil button, then a small field; Enter keeps the new name, Escape drops it. 44 px targets on touch via .fx-btn. */
export function PresetRename({ name, onRename }: { name: string; onRename(next: string): void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return <button type="button" className="fx-btn" aria-label={t("effects.preset.rename", { name })} title={t("effects.preset.rename", { name })} data-testid="preset-rename" onClick={() => setDraft(name)}><Icon name="pencil" size={16} /></button>;
  }
  const done = (keep: boolean) => { if (keep && draft.trim()) onRename(draft); setDraft(null); };
  return (
    <input dir="auto" type="text" className="fx-text" autoFocus maxLength={60} value={draft} data-testid="preset-rename-field" aria-label={t("effects.preset.name")}
      onChange={(e) => setDraft(e.currentTarget.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); done(true); } else if (e.key === "Escape") { e.stopPropagation(); done(false); } }} />
  );
}
