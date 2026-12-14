import { useState, useSyncExternalStore, type ReactNode } from "react";
import { newId } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useProjectStore, useStore } from "../store/projectStore";
import { announce } from "../a11y/announcer";
import { applyLookOps, deleteStyle, NAME_MAX, renameStyle, saveStyle, selectedTexts, styleStore, type SavedStyle } from "./styles";

/**
 * Saved styles (M3 T3-01): "Save style" names the selected title's look and keeps it on this device; "Apply" gives that look to every selected
 * title (one undo step); each style can be renamed or deleted. Shown in the Text tool and on the Text tab. Plain buttons and fields, 44 px.
 */
export function SavedStyles(): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const readOnly = useProjectStore((s) => s.readOnly);
  const styles = useSyncExternalStore(styleStore.subscribe, styleStore.get, styleStore.get);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const picked = selectedTexts(project, selection);
  const one = picked.length === 1 ? picked[0]! : null;
  const save = () => {
    if (!one?.text) return;
    const next = saveStyle(styleStore.get(), newId(), name, one.text, t("text.styles.unnamed"));
    styleStore.set(next);
    setName("");
    announce(t("text.styles.saved", { name: next[0]!.name }));
  };
  const apply = (s: SavedStyle) => {
    const ops = applyLookOps(project, selection, s.look);
    if (!ops.length) return;
    void store.apply(ops, undefined, t("text.styles.applyUndo")).then(() => announce(t("text.styles.applied", { name: s.name })));
  };
  const rename = () => {
    if (renaming) styleStore.set(renameStyle(styleStore.get(), renaming.id, renaming.name));
    setRenaming(null);
  };
  return (
    <section className="text-styles" aria-label={t("text.styles")} data-testid="text-styles">
      <span className="text-styles-label">{t("text.styles")}</span>
      <form className="text-style-save" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="text-style-name">
          <span className="sr-only">{t("text.styles.name")}</span>
          <input dir="auto" type="text" value={name} maxLength={NAME_MAX} placeholder={t("text.styles.name")} disabled={readOnly || !one} data-testid="text-style-name" onChange={(e) => setName(e.currentTarget.value)} />
        </label>
        <button type="submit" disabled={readOnly || !one} data-testid="text-style-save">{t("text.styles.save")}</button>
      </form>
      {!styles.length && <p className="text-hint">{t("text.styles.empty")}</p>}
      <ul className="text-style-list">
        {styles.map((s) => (
          <li key={s.id} className="text-style" data-testid="text-style">
            {renaming?.id === s.id ? (
              <form className="text-style-save" onSubmit={(e) => { e.preventDefault(); rename(); }}>
                <label className="text-style-name">
                  <span className="sr-only">{t("text.styles.rename")}</span>
                  <input dir="auto" type="text" autoFocus value={renaming.name} maxLength={NAME_MAX} data-testid="text-style-rename-name" onChange={(e) => setRenaming({ id: s.id, name: e.currentTarget.value })}
                    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setRenaming(null); } }} />
                </label>
                <button type="submit" data-testid="text-style-rename-ok">{t("text.styles.renameOk")}</button>
              </form>
            ) : (
              <>
                <button type="button" className="text-style-apply" disabled={readOnly || !picked.length} data-testid="text-style-apply" aria-label={t("text.styles.apply", { name: s.name })} onClick={() => apply(s)}>
                  <span className="text-style-sample" aria-hidden="true" style={{ color: `rgb(${(s.look.colour ?? [255, 255, 255]).join(",")})`, background: s.look.background ? `rgba(${s.look.background.colour.join(",")},${s.look.background.opacity})` : undefined }}>{t("text.preset.sample")}</span>
                  <span className="text-style-title">{s.name}</span>
                </button>
                <button type="button" className="text-style-icon" data-testid="text-style-rename" aria-label={t("text.styles.renameOf", { name: s.name })} onClick={() => setRenaming({ id: s.id, name: s.name })}>{t("text.styles.rename")}</button>
                <button type="button" className="text-style-icon" data-testid="text-style-delete" aria-label={t("text.styles.deleteOf", { name: s.name })} onClick={() => { styleStore.set(deleteStyle(styleStore.get(), s.id)); announce(t("text.styles.deleted", { name: s.name })); }}>{t("text.styles.delete")}</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
