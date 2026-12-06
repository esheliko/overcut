import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useRovingTabindex } from "../a11y/roving";
import { useProjectStore, useStore } from "../store/projectStore";
import { selectedVideoClip } from "../inspector/Inspector";
import { ticksPerFrame } from "../inspector/keyframeModel";
import { ColourSection } from "../colour/ColourSection";
import { EffectsSection } from "./EffectsSection";
import { MultiEffects } from "./MultiEffects";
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
  const roving = useRovingTabindex(EFFECTS_TABS.length, { rtl: dir === "rtl", onMove: (i) => setTab(EFFECTS_TABS[i]!) });
  const clip = selectedVideoClip(project, selection);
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
        </div>
      </div>
    );
  }
  // What opens by itself: the catalogue while the clip has no effect, the transition list while it has none (a request says otherwise).
  const asked = req && req.tab === tab ? req : null;
  const open = asked?.open ?? (tab === "effects" ? (clip.effects?.length ?? 0) === 0 : tab === "transition" ? !clip.transition : false);
  const key = `${clip.id}:${asked?.n ?? 0}`;
  return (
    <div className="fxt" data-testid="fx-tool">
      <div className="segmented" role="tablist" aria-label={t("fxtool.tabs")}>
        {EFFECTS_TABS.map((id, i) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} data-testid={`fx-tab-${id}`} {...roving.itemProps(i)} onClick={() => setTab(id)}>{t(`fxtool.tab.${id}`)}</button>
        ))}
      </div>
      <div className="panel-body fxt-body" role="tabpanel" aria-label={t(`fxtool.tab.${tab}`)}>
        {tab === "colour" ? <ColourSection clip={clip} /> : <EffectsSection key={`${tab}:${key}`} clip={clip} part={tab} open={open} focusSearch={asked?.focus} />}
      </div>
    </div>
  );
}
