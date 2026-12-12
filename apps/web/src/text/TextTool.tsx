import type { ReactNode } from "react";
import { newId } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useProjectStore, useStore } from "../store/projectStore";
import { announce } from "../a11y/announcer";
import { requestDetails } from "../layout/toolStrip";
import type { ClipTransform, TextContent } from "@app/engine-client";
import { addTextOps, presetContent, textTicks, type TextPreset } from "./textModel";
import { applyLookOps, lookOf, selectedTexts } from "./styles";
import { templateContent, templateTransform, TEMPLATES, type TemplateId } from "./templates";
import { SavedStyles } from "./SavedStyles";
import { ShapesPanel } from "../shapes/ShapesPanel";
import { requestWordsFocus } from "./focusWords";
import "./text.css";

const PRESETS: TextPreset[] = ["plain", "outline", "box"];
const TICKS = 705_600_000;

/**
 * The Text tool's panel (M3 T1-03): add a title at the playhead, plain, in a ready style or from a template (T3-01), and the saved styles. The new title
 * is selected, Details opens on its Text tab and focus is in its words. With a title (or cue) selected, the quick style tiles restyle it instead of
 * adding a second one (FD-4, one undo step); templates always add.
 */
export function TextTool(): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const readOnly = useProjectStore((s) => s.readOnly);
  const selection = useProjectStore((s) => s.selection);
  const restyling = selectedTexts(project, selection).length > 0;
  const add = (preset: TextPreset) => addTitle(presetContent(preset, t("text.default")));
  const pickPreset = async (preset: TextPreset) => {
    const st = store.getState();
    const ops = applyLookOps(st.project, st.selection, lookOf(presetContent(preset, "")), true);
    if (!ops.length) return add(preset);
    await store.apply(ops, undefined, t("text.restyle"));
    announce(t("text.styles.applied", { name: t(`text.preset.${preset}`) }));
  };
  const addTemplate = (id: TemplateId) => addTitle(templateContent(id, t(`text.template.${id}.words`)), templateTransform(id));
  const addTitle = async (content: TextContent, transform?: ClipTransform) => {
    const st = store.getState();
    const p = st.project;
    const rate = p?.sequences[0]?.frame_rate;
    if (!p || !rate) return;
    const at = Math.round((st.playhead * TICKS * rate.den) / rate.num);
    const { ops, clip } = addTextOps(p, at, textTicks(rate), content, newId, (n) => t("text.track", { n: String(n) }), transform);
    await store.apply(ops, undefined, t("text.add"));
    store.setSelection(new Set([clip]));
    // Verify r10 (N1): a template that slides or fades in is invisible on its first frame, so a title added at the playhead showed nothing at all.
    // The playhead steps to where its entrance ends, so the settled title is what the person sees and edits.
    const inTicks = content.motion?.in?.duration ?? 0;
    if (inTicks > 0) store.setPlayhead(st.playhead + Math.ceil((inTicks * rate.num) / (TICKS * rate.den)));
    announce(t("text.added"));
    requestWordsFocus(clip, true); // W1A-2: the placeholder is selected, so typing replaces it
    requestDetails({ tab: "text" });
  };
  return (
    <div className="text-tool" data-testid="text-tool">
      <button type="button" className="text-add" disabled={!project || readOnly} data-testid="text-add" data-guide="text" onClick={() => void add("plain")}>
        <Icon name="text" size={22} />
        <span>{t("text.add")}</span>
      </button>
      <p className="text-hint" id="text-presets-hint">{t(restyling ? "text.restyle.hint" : "text.add.hint")}</p>
      {/* FD-3: each tile is named by its visible words (axe label-content-name-mismatch); what a tile does is the group's name and the hint. */}
      <div className="text-presets" role="group" aria-label={t(restyling ? "text.restyle" : "text.add")} aria-describedby="text-presets-hint" data-mode={restyling ? "restyle" : "add"} data-testid="text-presets">
        {PRESETS.map((x) => (
          <button key={x} type="button" className={`text-preset text-preset-${x}`} disabled={!project || readOnly} data-testid={`text-preset-${x}`} onClick={() => void pickPreset(x)}>
            <span className="text-preset-sample" aria-hidden="true">{t("text.preset.sample")}</span>
            <span>{t(`text.preset.${x}`)}</span>
          </button>
        ))}
      </div>
      <div className="text-templates-label" id="text-templates-label">{t("text.templates")}</div>
      <div className="text-templates" role="group" aria-labelledby="text-templates-label" data-testid="text-templates">
        {TEMPLATES.map((x) => (
          <button key={x} type="button" className={`text-template text-template-${x}`} disabled={!project || readOnly} data-testid={`text-template-${x}`} onClick={() => void addTemplate(x)}>
            <span className="text-template-sample" aria-hidden="true">{t(`text.template.${x}.sample`)}</span>
            <span>{t(`text.template.${x}`)}</span>
          </button>
        ))}
      </div>
      <ShapesPanel />
      <SavedStyles />
    </div>
  );
}
