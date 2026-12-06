import { useEffect, useState, type ReactNode } from "react";
import type { Clip } from "@app/engine-client";
import type { Command } from "../commands/registry";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useRovingTabindex } from "../a11y/roving";
import { useProjectStore, useStore } from "../store/projectStore";
import { selectedVideoClip } from "../inspector/Inspector";
import { ticksPerFrame } from "../inspector/keyframeModel";
import { ColourSection } from "../colour/ColourSection";
import { EffectsSection } from "./EffectsSection";
import { MultiEffects } from "./MultiEffects";
import { useAddAdjustment, useNest } from "../nested/useNestedCommands";
import { MasksSection } from "../masks/MasksSection";
import { RampSection } from "../speed/RampSection";
import { COMMAND_EVENT } from "../commands/palette";
import "./effects.css";
import { EFFECTS_EVENT, EFFECTS_TABS, clipToOffer, takeEffectsRequest, type EffectsRequest, type EffectsTab } from "./effectsTool";

/**
 * The Effects tool (M4 UX-2, `docs/features/effects.md`): one entry in the rail and the phone strip for everything that changes how a clip looks.
 * Tabs: Effects (the stack and the searchable catalogue), Transition (into this clip) and Colour and looks, each the same component Details shows,
 * so there is one way to edit and two ways in. Several pictures selected: the shared Effects panel. Nothing selected: what to do, and a button
 * that selects the clip at the playhead.
 */
export function EffectsTool(): ReactNode {
  const { t, dir } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const playhead = useProjectStore((s) => s.playhead);
  const [req, setReq] = useState<(EffectsRequest & { n: number }) | null>(() => { const r = takeEffectsRequest(); return r ? { ...r, n: 1 } : null; });
  const [tab, setTab] = useState<EffectsTab>(req?.tab ?? "effects");
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<EffectsRequest>).detail;
      takeEffectsRequest();
      setTab(d.tab);
      setReq((r) => ({ ...d, n: (r?.n ?? 0) + 1 })); // a new key: the section opens again as asked
    };
    window.addEventListener(EFFECTS_EVENT, on);
    return () => window.removeEventListener(EFFECTS_EVENT, on);
  }, []);
  const addAdjustment = useAddAdjustment();
  const clip = selectedVideoClip(project, selection);
  // An adjustment layer (M4 T2-03) has no transition of its own: its effects reach what is below it.
  const tabs = clip?.adjustment ? EFFECTS_TABS.filter((x) => x !== "transition") : EFFECTS_TABS;
  const roving = useRovingTabindex(tabs.length, { rtl: dir === "rtl", onMove: (i) => setTab(tabs[i]!) });
  const seq = project?.sequences[0];
  const pictures = seq?.tracks.filter((tr) => tr.kind === "video" || tr.kind === "text").flatMap((tr) => tr.clips.filter((c) => selection.has(c.id))) ?? [];

  if (pictures.length > 1) return <div className="fxt" data-testid="fx-tool"><MultiEffects clips={pictures} /></div>;
  if (!clip) {
    const offer = clipToOffer(project, seq ? playhead * ticksPerFrame(seq.frame_rate) : 0);
    return (
      <div className="fxt" data-testid="fx-tool">
        <div className="insp-state fxt-empty" data-testid="fx-tool-empty">
          <span className="insp-state-ic" aria-hidden="true"><Icon name="effects" size={22} /></span>
          <strong>{t("fxtool.empty.title")}</strong>
          <p>{t(offer ? "fxtool.empty" : "fxtool.empty.noClips")}</p>
          {offer && <button type="button" className="fx-main" data-testid="fx-tool-select" onClick={() => store.setSelection(new Set([offer.id]))}>{t(offer.at === "playhead" ? "fxtool.selectAtPlayhead" : "fxtool.selectFirst")}</button>}
          {offer && <button type="button" className="fx-main" data-testid="fx-tool-adjust" onClick={() => void addAdjustment()} title={t("nested.adjust.hint")}>{t("nested.adjust.add")}</button>}
        </div>
      </div>
    );
  }
  // What opens by itself: the catalogue while the clip has no effect, the transition list while it has none (a request says otherwise).
  const shown: EffectsTab = tabs.includes(tab) ? tab : "effects";
  const asked = req && req.tab === shown ? req : null;
  const open = asked?.open ?? (shown === "effects" ? (clip.effects?.length ?? 0) === 0 : shown === "transition" ? !clip.transition : false);
  const key = `${clip.id}:${asked?.n ?? 0}`;
  return (
    <div className="fxt" data-testid="fx-tool">
      <div className="segmented" role="tablist" aria-label={t("fxtool.tabs")}>
        {tabs.map((id, i) => (
          <button key={id} type="button" role="tab" aria-selected={shown === id} data-testid={`fx-tab-${id}`} {...roving.itemProps(i)} onClick={() => setTab(id)}>{t(`fxtool.tab.${id}`)}</button>
        ))}
      </div>
      <div className="panel-body fxt-body" role="tabpanel" aria-label={t(`fxtool.tab.${shown}`)}>
        {shown === "colour" ? <ColourSection clip={clip} /> : shown === "more" ? <MoreTools clip={clip} /> : <EffectsSection key={`${shown}:${key}`} clip={clip} part={shown} open={open} focusSearch={asked?.focus} />}
      </div>
    </div>
  );
}

/**
 * The "More" tab (lane T, FD5-4 / FP5-4 / FP5-5 / FP5-6): what used to be a palette command or a section below the fold, in the tool where
 * someone looks for how a clip looks: copy and paste effects, make or open a nested clip, masks, and the speed ramp, each at one tap from the rail.
 */
function MoreTools({ clip }: { clip: Clip }): ReactNode {
  const { t } = useI18n();
  const nest = useNest();
  const readOnly = useProjectStore((s) => s.readOnly);
  const fire = (detail: Command): void => { window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail })); };
  return (
    <div className="fx-more" data-testid="fx-more">
      <div className="fx-sub">
        <h4>{t("fxtool.more.clip")}</h4>
        <div className="fx-row">
          <button type="button" className="fx-main" data-testid="fx-more-copy" disabled={(clip.effects?.length ?? 0) === 0} onClick={() => fire({ c: "fxClipboard", act: "copy" })}>{t("fxtool.more.copy")}</button>
          <button type="button" className="fx-main" data-testid="fx-more-paste" disabled={readOnly} onClick={() => fire({ c: "fxClipboard", act: "paste" })}>{t("fxtool.more.paste")}</button>
        </div>
        <div className="fx-row">
          <button type="button" className="fx-main" data-testid="fx-more-nest" disabled={readOnly} onClick={() => void nest("make")}>{t("fxtool.more.nest")}</button>
          {clip.nested && <button type="button" className="fx-main" data-testid="fx-more-open-nest" onClick={() => void nest("open")}>{t("fxtool.more.openNest")}</button>}
        </div>
      </div>
      <div className="fx-sub" data-testid="fx-more-masks">
        <h4>{t("masks.title")}</h4>
        <MasksSection clip={clip} />
      </div>
      <div className="fx-sub" data-testid="fx-more-ramp">
        <h4>{t("ramp.title")}</h4>
        <RampSection clip={clip} />
      </div>
    </div>
  );
}
