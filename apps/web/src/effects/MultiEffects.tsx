import { useState, type ReactNode } from "react";
import { newId, type Clip } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { useProjectStore, useStore } from "../store/projectStore";
import { useEffectCatalog } from "./catalog";
import { EffectPicker } from "./EffectPicker";
import { addToClipsOps, clearClipsOps, presetToClipsOps } from "./effectsModel";
import { loadPresets } from "./presets";
import "./effects.css";

/** Effects for a selection of several pictures or titles: add an effect, apply a preset or clear the effects on all of them at once (one undo step). Tuning a value stays one clip at a time. */
export function MultiEffects({ clips }: { clips: readonly Clip[] }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const catalog = useEffectCatalog();
  const readOnly = useProjectStore((s) => s.readOnly);
  const [picking, setPicking] = useState(false);
  const presets = loadPresets().filter((p) => !p.tag && p.effects.length > 0);
  const total = clips.reduce((n, c) => n + (c.effects?.length ?? 0), 0);
  const run = (ops: Parameters<typeof store.apply>[0], undo: string, said: string) => {
    if (Array.isArray(ops) && ops.length === 0) return;
    void store.apply(ops, undefined, undo);
    announce(said, "polite");
  };
  return (
    <div className="fx" data-testid="effects-multi">
      <p className="fx-note">{t("effects.multi.hint", { n: clips.length })}</p>
      <div className="fx-row">
        <button type="button" className="fx-main" data-testid="fxm-add" aria-expanded={picking} disabled={readOnly || catalog.length === 0} onClick={() => setPicking((p) => !p)}>
          <Icon name="plus" size={16} />
          <span>{t("effects.multi.add", { n: clips.length })}</span>
        </button>
        <button type="button" className="fx-main" data-testid="fxm-clear" disabled={readOnly || total === 0} onClick={() => run(clearClipsOps(clips), t("effects.multi.undo.clear"), t("effects.multi.cleared", { n: clips.length }))}>
          {t("effects.multi.clear")}
        </button>
      </div>
      {picking && (
        <EffectPicker
          catalog={catalog}
          onPick={(m) => { setPicking(false); run(addToClipsOps(clips, m, newId), t("effects.multi.undo.add", { name: m.name, n: clips.length }), t("effects.multi.added", { name: m.name, n: clips.length })); }}
        />
      )}
      {presets.length > 0 && (
        <div className="fx-sub" data-testid="fxm-presets">
          <h4>{t("effects.presets")}</h4>
          <ul className="fx-presets">
            {presets.map((p) => (
              <li key={p.id} className="fx-preset">
                <button type="button" className="fx-main fx-grow" data-testid={`fxm-preset-${p.name}`} disabled={readOnly} onClick={() => run(presetToClipsOps(clips, p, newId), t("effects.undo.preset", { name: p.name }), t("effects.multi.presetApplied", { name: p.name, n: clips.length }))}>{p.name}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
