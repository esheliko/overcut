import { touchSlide } from "../inspector/touchSlide";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { newId, type Clip, type EffectManifest } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "../inspector/transformModel";
import { relativeTicks, ticksPerFrame } from "../inspector/keyframeModel";
import { useEffectCatalog } from "../effects/catalog";
import { Controls } from "../effects/EffectsSection";
import { MAX_EFFECTS, addEffectOp, newEffect, pictureClips, presetOf, removeEffectOp, type Preset } from "../effects/effectsModel";
import { applyToAll } from "../effects/applyAll";
import { loadPresets, renamedPreset, savePresets, withPreset, withoutPreset } from "../effects/presets";
import { PresetRename } from "../effects/PresetRename";
import { LOOK_GROUPS, LOOK_TAG, QUICK_TOOLS, applyLookOps, colourOnClip, colourTools, groupedLooks, isQuickTool, lookOnClip, lookStrengthOp, lookToClipsOps, myLooks, quickOp, quickPos, removeLookOps, savedLookOps, starterLooks, strengthOf, type LookGroup } from "./colourModel";
import { setCompare, useCompare } from "./compare";
import { toggleScopes, useScopeView } from "../scopes/scopeSource";
import { firstControlOf, useFocusAfter } from "../effects/focusAfter";
import { useTileThumbs } from "../effects/tileThumbs";
import { frameUnderPlayhead } from "../effects/EffectsSection";
import { useReveal } from "../effects/revealHook";
import { SheetPartTabs, useSheetParts } from "../layout/SheetParts";
import "./colour.css";

/**
 * The Colour section of Details (M4 T1-03 / T1-04): colour tools (exposure, contrast, saturation, white balance, highlights and shadows, colour
 * mixer, colour wheels) added to the clip as ordinary effects with their controls right here, and the Looks browser: 20 starter looks with one
 * strength slider, plus "my looks" (the clip's whole effect stack saved on this device). Every change is one op; a slider drag is one undo step.
 */
const COLOUR_PARTS = ["adjust", "looks", "tools", "mine"] as const;

export function ColourSection({ clip }: { clip: Clip }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const scopes = useScopeView();
  const catalog = useEffectCatalog();
  const readOnly = useProjectStore((s) => s.readOnly);
  const project = useProjectStore((s) => s.project);
  const playhead = useProjectStore((s) => s.playhead);
  const rate = useProjectStore((s) => s.project?.sequences[0]?.frame_rate);
  const gesture = useRef<number | undefined>(undefined);
  const slide = useRef<Parameters<typeof touchSlide>[0]["current"]>(null); // a touch drag along a slider track (M5P-4)
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter(root);
  const [presets, setPresets] = useState<Preset[]>(() => loadPresets());
  const [naming, setNaming] = useState<string | null>(null);
  /** The saved look last applied on this clip, with its strength 0..1 (W2-5); the slider re-applies it scaled. */
  const [mineOn, setMineOn] = useState<{ id: string; clip: string; strength: number } | null>(null);
  const allTools = colourTools(catalog);
  const tools = allTools.filter((m) => !isQuickTool(m.id)); // EP-16: the quick four are sliders in Adjust, not chips
  const looks = starterLooks(catalog);
  const media = project?.media.find((m) => m.id === clip.media) ?? null;
  const thumbs = useTileThumbs(media, looks, frameUnderPlayhead(media ?? undefined, clip, rate ? relativeTicks(clip, playhead, rate) : 0)); // M5A-20: each look drawn from this clip's own picture
  const [group, setGroup] = useState<LookGroup | null>(null);
  const shownLooks = groupedLooks(looks, group);
  const [moreOf, setMoreOf] = useState<string | null>(null);
  const added = useRef(new Map<string, string>()); // quick tool -> the effect its slider added during this gesture
  const endGesture = () => { gesture.current = undefined; added.current.clear(); };
  const comparing = useCompare() === clip.id;
  useEffect(() => () => setCompare(null), [clip.id]);
  const hasFx = (clip.effects?.length ?? 0) > 0;
  const mine = myLooks(presets);
  const tol = rate ? ticksPerFrame(rate) / 2 : 1;
  const rel = rate ? relativeTicks(clip, playhead, rate) : 0;
  const onClip = rel >= 0 && rel < clip.duration;
  const reveal = useReveal();
  // M4 UX rethink: a change brings the clip under the playhead, so the preview shows the look being picked.
  const send = (op: Parameters<typeof store.apply>[0], undo: string, key?: number) => void Promise.resolve(store.apply(op, key, undo)).then(() => reveal(clip));
  const full = (clip.effects?.length ?? 0) >= MAX_EFFECTS;
  const active = lookOnClip(clip, looks);
  const onClipTools = colourOnClip(clip, allTools);
  const present = onClipTools.filter(({ manifest: m }) => !isQuickTool(m.id));
  const quick = QUICK_TOOLS.map((q) => ({ ...q, manifest: allTools.find((m) => m.id === q.id), have: onClipTools.find(({ manifest: m }) => m.id === q.id)?.effect ?? null }))
    .filter((q): q is typeof q & { manifest: EffectManifest } => !!q.manifest);
  const moveQuick = (q: (typeof quick)[number], pos: number) => {
    gesture.current ??= newGestureKey();
    const was = q.have ?? (added.current.has(q.id) ? { id: added.current.get(q.id)! } : null);
    if (!was && full) return void announce(t("colour.full"), "polite");
    const id = newId();
    if (!was) added.current.set(q.id, id);
    send(quickOp(clip, q.manifest, was, pos, q.span, id), t("colour.undo.quick", { name: t(q.label) }), gesture.current);
  };
  /** M5A-2: the picked look (at its strength) on every picture clip, one undo step; the note says how many and carries Undo. */
  const allClips = pictureClips(project);
  const lookToAll = () => {
    if (!active) return;
    const m = looks.find((x) => x.id === active.effect.effect);
    if (!m) return;
    const ops = lookToClipsOps(allClips, m, looks, strengthOf(active.effect), newId);
    const n = ops.filter((o) => o.op === "add_effect").length;
    void applyToAll(store, ops, n, t(n === 1 ? "effects.all.lookDone.one" : "effects.all.lookDone", { name: m.name, n }), t("effects.all.undoLook"), t("effects.all.undo"), t("effects.all.none")).then(() => reveal(clip));
  };
  const lookName = active ? looks.find((m) => m.id === active.effect.effect)?.name ?? "" : "";

  const addTool = (m: EffectManifest) => {
    const e = newEffect(m, newId());
    send(addEffectOp(clip.id, e), t("effects.undo.add", { name: m.name }));
    focusAfter(firstControlOf(e.id)); // UX-5
    announce(t("effects.added", { name: m.name }), "polite");
  };
  const chooseLook = (m: EffectManifest) => {
    const ops = applyLookOps(clip, m, looks, active ? strengthOf(active.effect) : 1, newId());
    if (!ops) return void announce(t("colour.full"), "polite");
    send(ops, t("colour.undo.look", { name: m.name }));
    focusAfter('[data-testid="col-strength-slider"]'); // UX-5: on to the strength slider
    announce(t("colour.applied", { name: m.name }), "polite");
  };
  const saveMine = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = withPreset(presets, presetOf(clip, newId(), trimmed, LOOK_TAG));
    if (!next) return void announce(t("effects.preset.full"), "polite");
    setPresets(next);
    if (!savePresets(next)) announce(t("effects.preset.notSaved"), "polite");
    setNaming(null);
    announce(t("colour.saved", { name: trimmed }), "polite");
  };
  const renameMine = (id: string, name: string) => {
    const next = renamedPreset(presets, id, name);
    setPresets(next);
    savePresets(next);
    announce(t("effects.preset.renamed", { name: name.trim() }), "polite");
  };
  const dropMine = (id: string) => {
    const next = withoutPreset(presets, id);
    setPresets(next);
    savePresets(next);
  };
  const strength = active ? strengthOf(active.effect) : 1;
  const mineActive = mineOn && mineOn.clip === clip.id ? mine.find((p) => p.id === mineOn.id) ?? null : null;
  const applyMine = (p: Preset, s: number, key?: number) => {
    send(savedLookOps(clip, p, s, catalog, newId), t("colour.undo.look", { name: p.name }), key);
    setMineOn({ id: p.id, clip: clip.id, strength: s });
    if (key === undefined) focusAfter('[data-testid="col-mine-strength-slider"]');
  };

  // M5 B0-3: in a phone sheet Colour is four parts (it was one 1535 px scroll): Adjust first (round 3: Colour opens on its sliders), then Looks,
  // Tools and My looks. A docked panel shows them all, as before.
  const parts = useSheetParts(COLOUR_PARTS, "adjust");
  /** EP-16 before/after: hold to see the clip without its effects and looks (the preview shows "Before"); let go to see them again. M5 B0-16: a
   *  phone sheet shows it again at the end of the Looks filters (picking a look is when it is wanted most; the Adjust row is another part). */
  const compareButton = (where: "adjust" | "looks") => (
  <button
    type="button" className={`fx-main col-compare${where === "looks" ? " col-compare-looks" : ""}`} data-testid={where === "looks" ? "col-compare-looks" : "col-compare"} aria-pressed={comparing} disabled={!hasFx} title={t("colour.compare.hint")} aria-label={t("colour.compare.hint")}
    onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); setCompare(clip.id); }}
    onPointerUp={() => setCompare(null)} onPointerCancel={() => setCompare(null)} onLostPointerCapture={() => setCompare(null)}
    onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); setCompare(clip.id); } }}
    onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") setCompare(null); }}
    onBlur={() => setCompare(null)} onContextMenu={(e) => e.preventDefault()}
  >
    <Icon name="compare" size={16} />
    <span>{t("colour.compare")}</span>
  </button>
  );
  return (
    <div className="col" data-testid="colour" ref={root}>
      <SheetPartTabs parts={COLOUR_PARTS} part={parts.part} onPart={parts.setPart} label={t("colour.parts")} testId="col-part"
        names={{ adjust: t("colour.quick"), looks: t("colour.looks"), tools: t("colour.part.tools"), mine: t("colour.mine") }} />
      {/* EP-16: the four corrections people reach for (CapCut's Adjust), always here as sliders; each tool's other values open under More. */}
      <div className="fx-sub col-adjust" data-testid="col-adjust" {...parts.on("adjust")}>
        <div className="col-top">
          <h4>{t("colour.quick")}</h4>
          {compareButton("adjust")}
          <button type="button" className="fx-btn col-scopes" aria-pressed={scopes.open} data-testid="col-scopes" aria-label={t(scopes.open ? "scopes.close" : "scopes.open")} title={t(scopes.open ? "scopes.close" : "scopes.open")} onClick={toggleScopes}>
            <Icon name="activity" size={16} />
          </button>
        </div>
        {quick.length === 0 && <p className="fx-note">{t("colour.loading")}</p>}
        {quick.map((q) => {
          const keyed = (q.have?.values?.[0]?.keys?.length ?? 0) > 0;
          const pos = quickPos(q.have?.values?.[0]?.value ?? 0, q.span);
          const open = moreOf === q.id && !!q.have;
          const name = t(q.label);
          return (
            <div key={q.id} className="col-quick" data-testid={`col-quick-row-${q.id}`} data-on={!!q.have || undefined}>
              <div className="fx-field col-quick-field" {...(readOnly || keyed ? {} : touchSlide(slide, { begin: () => { gesture.current = newGestureKey(); }, set: (x) => moveQuick(q, x), end: endGesture }))}>
                <span className="fx-label">{name}</span>
                <input
                  type="range" className="fx-slider col-quick-slider" data-testid={`col-quick-${q.id}`} data-detent={0} aria-label={name} disabled={readOnly || keyed}
                  title={keyed ? t("colour.quick.keyed") : undefined}
                  min={-100} max={100} step={1} value={pos}
                  style={{ "--lo": `${Math.min(50, (pos + 100) / 2)}%`, "--hi": `${Math.max(50, (pos + 100) / 2)}%` } as CSSProperties}
                  onPointerDown={() => { gesture.current = newGestureKey(); }}
                  onPointerUp={endGesture} onKeyUp={endGesture} onBlur={endGesture}
                  onChange={(ev) => moveQuick(q, Number(ev.currentTarget.value))}
                />
                <span className="fx-unit col-pct" aria-hidden="true">{pos > 0 ? `+${pos}` : pos}</span>
                <button type="button" className="fx-btn" data-testid={`col-quick-more-${q.id}`} disabled={!q.have} aria-expanded={open} aria-label={t("colour.quick.more", { name })} title={t("colour.quick.more", { name })} onClick={() => setMoreOf(open ? null : q.id)}>
                  <Icon name="chevronDown" size={16} />
                </button>
              </div>
              {open && q.have && (
                <div className="fx-card col-quick-more" data-testid={`col-card-${q.id}`} data-effect-id={q.have.id}>
                  <div className="fx-head">
                    <span className="fx-name">{t(q.label)}</span>
                    <button type="button" className="fx-btn" data-testid={`col-remove-${q.id}`} disabled={readOnly} aria-label={t("effects.remove", { name: t(q.label) })} title={t("effects.remove", { name: t(q.label) })} onClick={() => { setMoreOf(null); send(removeEffectOp(clip.id, q.have!.id), t("effects.undo.remove", { name: t(q.label) })); }}>
                      <Icon name="trash" size={16} />
                    </button>
                  </div>
                  <Controls clipId={clip.id} effect={q.have} manifest={q.manifest} rel={rel} tol={tol} onClip={onClip} readOnly={readOnly} gesture={gesture} send={send} label={t("effects.undo.change")} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {/* M4 UX rethink: what the clip has comes first (the look's strength, the colour tools and their sliders), what can be added follows. The
          strength slider used to sit under all 20 looks, and a tool's sliders under its eight chips. */}
      {(active || present.length > 0) && <div className="fx-sub col-on" data-testid="col-on">
        <h4>{t("colour.onThisClip")}</h4>
        {active && (
          <div className="fx-field col-strength" data-testid="col-strength" {...parts.on("looks")} {...(readOnly ? {} : touchSlide(slide, { begin: () => { gesture.current = newGestureKey(); }, set: (x) => send(lookStrengthOp(clip, active.effect, x / 100), t("colour.undo.strength"), gesture.current), end: () => { gesture.current = undefined; } }))}>
            <span className="fx-label">{t("colour.mineStrength", { name: lookName })}</span>
            <input
              type="range" className="fx-slider" data-testid="col-strength-slider" aria-label={t("colour.mineStrength", { name: lookName })} disabled={readOnly}
              min={0} max={100} step={1} value={Math.round(strength * 100)}
              style={{ "--p": `${strength * 100}%` } as CSSProperties}
              onPointerDown={() => { gesture.current = newGestureKey(); }}
              onPointerUp={() => { gesture.current = undefined; }}
              onKeyDown={() => { gesture.current ??= newGestureKey(); }}
              onKeyUp={() => { gesture.current = undefined; }}
              onBlur={() => { gesture.current = undefined; }}
              onChange={(ev) => send(lookStrengthOp(clip, active.effect, Number(ev.currentTarget.value) / 100), t("colour.undo.strength"), gesture.current)}
            />
            <span className="fx-unit col-pct" aria-hidden="true">{Math.round(strength * 100)}%</span>
            <button type="button" className="fx-btn" data-testid="col-look-remove" disabled={readOnly} aria-label={t("colour.removeLook")} title={t("colour.removeLook")} onClick={() => send(removeLookOps(clip, looks), t("colour.undo.removeLook"))}>
              <Icon name="trash" size={16} />
            </button>
          </div>
        )}
        {active && allClips.length > 1 && (
          <button type="button" className="fx-main col-all" data-testid="col-look-all" disabled={readOnly} title={t("effects.all.hint")} onClick={lookToAll} {...parts.on("looks")}>
            <Icon name="copy" size={16} />
            <span>{t("effects.all.clips")}</span>
          </button>
        )}
        {present.length > 0 && (
          <ul className="fx-list" aria-label={t("colour.onClip")} {...parts.on("tools")}>
            {present.map(({ effect: e, manifest: m }) => (
              <li key={e.id} className="fx-card" data-testid={`col-card-${m.id}`} data-effect-id={e.id}>
                <div className="fx-head">
                  <span className="fx-name">{m.name}</span>
                  <button type="button" className="fx-btn" data-testid={`col-remove-${m.id}`} disabled={readOnly} aria-label={t("effects.remove", { name: m.name })} title={t("effects.remove", { name: m.name })} onClick={() => send(removeEffectOp(clip.id, e.id), t("effects.undo.remove", { name: m.name }))}>
                    <Icon name="trash" size={16} />
                  </button>
                </div>
                <Controls clipId={clip.id} effect={e} manifest={m} rel={rel} tol={tol} onClip={onClip} readOnly={readOnly} gesture={gesture} send={send} label={t("effects.undo.change")} />
              </li>
            ))}
          </ul>
        )}
      </div>}
      {/* Lane R (FP4-5): looks before the tools, as pictures: what most people come here for; the colour tools for fine correction follow. */}
      <div className="fx-sub col-first" data-testid="col-looks" {...parts.on("looks")}>
        <h4>{t("colour.looks")}</h4>
        {looks.length > 0 && (
          <div className="col-groups" role="group" aria-label={t("colour.group.label")} data-testid="col-look-groups">
            {[null, ...LOOK_GROUPS].map((g) => (
              <button key={g ?? "all"} type="button" className="col-group" data-testid={`col-group-${g ?? "all"}`} aria-pressed={group === g} onClick={() => setGroup(g)}>{t(`colour.group.${g ?? "all"}`)}</button>
            ))}
            {compareButton("looks")}
          </div>
        )}
        {looks.length === 0 ? <p className="fx-note">{t("colour.loading")}</p> : (
          <ul className="col-grid" aria-label={t("colour.looksLabel")}>
            {shownLooks.map((m) => (
              <li key={m.id}>
                <button type="button" className="fx-main col-look" data-testid={`col-look-${m.id}`} aria-pressed={active?.effect.effect === m.id} title={m.description} disabled={readOnly} onClick={() => chooseLook(m)}>
                  {thumbs.get(m.id) && <img className="col-look-thumb" src={thumbs.get(m.id)} alt="" width={72} height={40} draggable={false} />}
                  <span className="col-look-name">{m.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="fx-sub" data-testid="col-tools" {...parts.on("tools")}>
        <h4>{t("colour.tools")}</h4>
        {tools.length === 0 ? <p className="fx-note">{t("colour.loading")}</p> : (
          <ul className="col-chips" aria-label={t("colour.toolsLabel")}>
            {tools.map((m) => (
              <li key={m.id}>
                <button type="button" className="fx-main col-chip" data-testid={`col-add-${m.id}`} title={m.description} disabled={readOnly || full} onClick={() => addTool(m)}>
                  <Icon name="plus" size={16} />
                  <span>{m.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {present.length === 0 && <p className="fx-note" data-testid="col-empty">{t("colour.none")}</p>}
      </div>

      <div className="fx-sub" data-testid="col-mine" {...parts.on("mine")}>
        <h4>{t("colour.mine")}</h4>
        {naming === null ? (
          <button type="button" className="fx-main" data-testid="col-save" disabled={(clip.effects?.length ?? 0) === 0} onClick={() => setNaming("")}>{t("colour.save")}</button>
        ) : (
          <form className="fx-name-form" onSubmit={(ev) => { ev.preventDefault(); saveMine(naming); }}>
            <input dir="auto" type="text" className="fx-text" data-testid="col-save-name" aria-label={t("colour.saveName")} placeholder={t("colour.saveName")} maxLength={60} autoFocus value={naming} onChange={(ev) => setNaming(ev.currentTarget.value)} />
            <button type="submit" className="fx-main" data-testid="col-save-ok" disabled={!naming.trim()}>{t("effects.preset.ok")}</button>
            <button type="button" className="fx-main" onClick={() => setNaming(null)}>{t("effects.preset.cancel")}</button>
          </form>
        )}
        {mineActive && mineOn && (
          <div className="fx-field col-strength" data-testid="col-mine-strength" {...(readOnly ? {} : touchSlide(slide, { begin: () => { gesture.current = newGestureKey(); }, set: (x) => applyMine(mineActive, x / 100, gesture.current), end: () => { gesture.current = undefined; } }))}>
            <span className="fx-label" title={t("colour.mineStrength", { name: mineActive.name })}>{t("colour.mineStrength", { name: mineActive.name })}</span>
            <input
              type="range" className="fx-slider" data-testid="col-mine-strength-slider" aria-label={t("colour.mineStrength", { name: mineActive.name })} disabled={readOnly}
              min={0} max={100} step={1} value={Math.round(mineOn.strength * 100)}
              style={{ "--p": `${mineOn.strength * 100}%` } as CSSProperties}
              onPointerDown={() => { gesture.current = newGestureKey(); }}
              onPointerUp={() => { gesture.current = undefined; }}
              onKeyDown={() => { gesture.current ??= newGestureKey(); }}
              onKeyUp={() => { gesture.current = undefined; }}
              onBlur={() => { gesture.current = undefined; }}
              onChange={(ev) => applyMine(mineActive, Number(ev.currentTarget.value) / 100, gesture.current)}
            />
            <span className="fx-unit col-pct" aria-hidden="true">{Math.round(mineOn.strength * 100)}%</span>
          </div>
        )}
        {mine.length === 0 ? <p className="fx-note">{t("colour.mineNone")}</p> : (
          <ul className="fx-presets">
            {mine.map((p) => (
              <li key={p.id} className="fx-preset" data-testid={`col-mine-${p.name}`}>
                <button type="button" className="fx-main fx-grow" disabled={readOnly || p.effects.length === 0} aria-pressed={mineActive?.id === p.id} onClick={() => { applyMine(p, 1); announce(t("colour.applied", { name: p.name }), "polite"); }}>{p.name}</button>
                <PresetRename name={p.name} onRename={(n) => renameMine(p.id, n)} />
            <button type="button" className="fx-btn" aria-label={t("effects.preset.delete", { name: p.name })} title={t("effects.preset.delete", { name: p.name })} onClick={() => dropMine(p.id)}><Icon name="trash" size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
