import { tapKey } from "../touchWords";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useRovingTabindex } from "../a11y/roving";
import { useProjectStore, useStore } from "../store/projectStore";
import { selectedVideoClip } from "../inspector/Inspector";
import { ticksPerFrame } from "../inspector/keyframeModel";
import { ColourSection } from "../colour/ColourSection";
import { EffectsSection } from "./EffectsSection";
import { MultiEffects } from "./MultiEffects";
import { useAddAdjustment } from "../nested/useNestedCommands";
import { MasksSection } from "../masks/MasksSection";
import { ScopesPanel } from "../scopes/ScopesPanel";
import "./effects.css";
import { EFFECTS_EVENT, EFFECTS_TABS, clipToOffer, takeEffectsRequest, type EffectsRequest, type EffectsTab } from "./effectsTool";

/**
 * The Effects tool (M4 UX-2, `docs/features/effects.md`): the one home for how a clip looks (M4 UX rethink, `docs/m4/ux-rethink.md`).
 * Tabs: Effects (the stack and the searchable catalogue), Transition (into this clip), Colour (looks, colour tools, scopes) and Mask. Details
 * keeps a single row that leads here; speed ramps live with Speed, nesting in the clip menu. The tab row is the panel's header (its title is
 * for screen readers), so a phone sheet's first view is spent on the clip, not on two title rows. Several pictures selected: the shared Effects
 * panel. Nothing selected: what to do, and a button that selects the clip at the playhead.
 */
export function EffectsTool(): ReactNode {
  const { t, dir } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const playhead = useProjectStore((s) => s.playhead);
  const [req, setReq] = useState<(EffectsRequest & { n: number }) | null>(() => { const r = takeEffectsRequest(); return r ? { ...r, n: 1 } : null; });
  const [tab, setTab] = useState<EffectsTab>(req?.tab ?? "effects");
  const top = useRef<HTMLDivElement>(null);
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
  // A new tab starts at its top (the panel, not the tab, is what scrolls).
  useEffect(() => { top.current?.closest(".panel-body")?.scrollTo?.({ top: 0 }); }, [tab]);
  // M5A-3: a narrow panel scrolls its tab row sideways; the picked tab is brought into view.
  useEffect(() => { top.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" }); }, [tab]);
  const clip = selectedVideoClip(project, selection);
  // An adjustment layer (M4 T2-03) has no transition of its own: its effects reach what is below it.
  const tabs = clip?.adjustment ? EFFECTS_TABS.filter((x) => x !== "transition") : EFFECTS_TABS;
  const roving = useRovingTabindex(tabs.length, { rtl: dir === "rtl", onMove: (i) => setTab(tabs[i]!) });
  const seq = project?.sequences[0];
  const pictures = seq?.tracks.filter((tr) => tr.kind === "video" || tr.kind === "text").flatMap((tr) => tr.clips.filter((c) => selection.has(c.id))) ?? [];

  if (pictures.length > 1) return <div className="fxt" data-testid="fx-tool"><ScopesPanel /><MultiEffects clips={pictures} /></div>;
  if (!clip) {
    const offer = clipToOffer(project, seq ? playhead * ticksPerFrame(seq.frame_rate) : 0);
    return (
      <div className="fxt" data-testid="fx-tool">
        <ScopesPanel />
        <div className="insp-state fxt-empty" data-testid="fx-tool-empty">
          <span className="insp-state-ic" aria-hidden="true"><Icon name="effects" size={24} /></span>
          <strong>{t("fxtool.empty.title")}</strong>
          <p>{t(offer ? tapKey("fxtool.empty", "fxtool.empty.touch") : "fxtool.empty.noClips")}</p>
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
      {/* The tabs and the scopes stay at the top while the tab scrolls: a slider is always tuned with its scope in view, and the tabs in reach. */}
      <div className="fxt-top" ref={top}>
      <div className="segmented" role="tablist" aria-label={t("fxtool.tabs")}>
        {tabs.map((id, i) => (
          <button key={id} type="button" role="tab" aria-selected={shown === id} data-testid={`fx-tab-${id}`} {...roving.itemProps(i)} onClick={() => setTab(id)}>{t(`fxtool.tab.${id}`)}</button>
        ))}
      </div>
      <ScopesPanel />
      </div>
      <div key={shown} className="panel-body fxt-body" role="tabpanel" aria-label={t(`fxtool.tab.${shown}`)}>
        {shown === "colour" ? <ColourSection clip={clip} /> : shown === "mask" ? <div className="fx-masks" data-testid="fx-masks"><MasksSection clip={clip} /></div> : <EffectsSection key={`${shown}:${key}`} clip={clip} part={shown} open={open} focusSearch={asked?.focus} />}
      </div>
    </div>
  );
}
