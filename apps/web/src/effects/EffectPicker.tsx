import { type ReactNode } from "react";
import type { EffectManifest } from "@app/engine-client";
import { useI18n } from "../i18n";
import { groupByCategory } from "./effectsModel";

const KNOWN = new Set(["blur", "colour", "light", "look", "stylize"]);

/** The effect list, grouped under a heading per manifest `category`. */
export function EffectPicker({ catalog, onPick }: { catalog: readonly EffectManifest[]; onPick: (m: EffectManifest) => void }): ReactNode {
  const { t } = useI18n();
  const groups = groupByCategory(catalog);
  return (
    <div className="fx-picker" role="group" aria-label={t("effects.pickerLabel")} data-testid="fx-picker">
      {groups.map((g) => (
        <section key={g.category} className="fx-group" data-testid={`fx-group-${g.category}`}>
          <h4 className="fx-group-title">{KNOWN.has(g.category) ? t(`effects.category.${g.category}`) : g.category.charAt(0).toUpperCase() + g.category.slice(1)}</h4>
          <ul className="fx-group-list">
            {g.items.map((m) => (
              <li key={m.id}>
                <button type="button" className="fx-pick" data-testid={`fx-pick-${m.id}`} onClick={() => onPick(m)}>
                  <span className="fx-pick-name">{m.name}</span>
                  {m.description && <span className="fx-pick-desc">{m.description}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
