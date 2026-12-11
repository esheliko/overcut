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
import { MAX_EFFECTS, addEffectOp, newEffect, presetOf, removeEffectOp, type Preset } from "../effects/effectsModel";
import { loadPresets, savePresets, withPreset, withoutPreset } from "../effects/presets";
import { LOOK_TAG, applyLookOps, colourOnClip, colourTools, lookOnClip, lookStrengthOp, myLooks, removeLookOps, savedLookOps, starterLooks, strengthOf } from "./colourModel";
import { toggleScopes, useScopeView } from "../scopes/scopeSource";
import { firstControlOf, useFocusAfter } from "../effects/focusAfter";
import { lookThumbs } from "./lookThumbs";
import { useReveal } from "../effects/revealHook";
import "./colour.css";

/**
 * The Colour section of Details (M4 T1-03 / T1-04): colour tools (exposure, contrast, saturation, white balance, highlights and shadows, colour
 * mixer, colour wheels) added to the clip as ordinary effects with their controls right here, and the Looks browser: 20 starter looks with one
 * strength slider, plus "my looks" (the clip's whole effect stack saved on this device). Every change is one op; a slider drag is one undo step.
 */
export function ColourSection({ clip }: { clip: Clip }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const scopes = useScopeView();
  const catalog = useEffectCatalog();
  const readOnly = useProjectStore((s) => s.readOnly);
  const playhead = useProjectStore((s) => s.playhead);
  const rate = useProjectStore((s) => s.project?.sequences[0]?.frame_rate);
  const gesture = useRef<number | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter(root);
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());
  const [presets, setPresets] = useState<Preset[]>(() => loadPresets());
  const [naming, setNaming] = useState<string | null>(null);
  /** The saved look last applied on this clip, with its strength 0..1 (W2-5); the slider re-applies it scaled. */
  const [mineOn, setMineOn] = useState<{ id: string; clip: string; strength: number } | null>(null);
  const tools = colourTools(catalog);
  const looks = starterLooks(catalog);
  const mine = myLooks(presets);
  const tol = rate ? ticksPerFrame(rate) / 2 : 1;
  const rel = rate ? relativeTicks(clip, playhead, rate) : 0;
  const onClip = rel >= 0 && rel < clip.duration;
  const reveal = useReveal();
  // M4 UX rethink: a change brings the clip under the playhead, so the preview shows the look being picked.
  const send = (op: Parameters<typeof store.apply>[0], undo: string, key?: number) => void Promise.resolve(store.apply(op, key, undo)).then(() => reveal(clip));
  useEffect(() => {
    if (looks.length === 0) return;
    let live = true;
    void lookThumbs(looks).then((m) => { if (live) setThumbs(m); });
    return () => { live = false; };
  }, [looks.length]);
  const full = (clip.effects?.length ?? 0) >= MAX_EFFECTS;
  const active = lookOnClip(clip, looks);
  const present = colourOnClip(clip, tools);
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

  return (
    <div className="col" data-testid="colour" ref={root}>
      <button type="button" className="fx-main col-scopes" aria-pressed={scopes.open} data-testid="col-scopes" title={t("scopes.hint")} onClick={toggleScopes}>
        <Icon name="activity" size={16} />
        <span>{t(scopes.open ? "scopes.close" : "scopes.open")}</span>
      </button>
      {/* M4 UX rethink: what the clip has comes first (the look's strength, the colour tools and their sliders), what can be added follows. The
          strength slider used to sit under all 20 looks, and a tool's sliders under its eight chips. */}
      {(active || present.length > 0) && <div className="fx-sub col-on" data-testid="col-on">
        <h4>{t("colour.onThisClip")}</h4>
        {active && (
          <div className="fx-field col-strength" data-testid="col-strength">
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
        {present.length > 0 && (
          <ul className="fx-list" aria-label={t("colour.onClip")}>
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
      <div className="fx-sub col-first" data-testid="col-looks">
        <h4>{t("colour.looks")}</h4>
        {looks.length === 0 ? <p className="fx-note">{t("colour.loading")}</p> : (
          <ul className="col-grid" aria-label={t("colour.looksLabel")}>
            {looks.map((m) => (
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

      <div className="fx-sub" data-testid="col-tools">
        <h4>{t("colour.tools")}</h4>
        {tools.length === 0 ? <p className="fx-note">{t("colour.loading")}</p> : (
          <ul className="col-chips" aria-label={t("colour.toolsLabel")}>
            {tools.map((m) => (
              <li key={m.id}>
                <button type="button" className="fx-main col-chip" data-testid={`col-add-${m.id}`} title={m.description} disabled={readOnly || full} onClick={() => addTool(m)}>
                  <Icon name="plus" size={14} />
                  <span>{m.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {present.length === 0 && <p className="fx-note" data-testid="col-empty">{t("colour.none")}</p>}
      </div>

      <div className="fx-sub" data-testid="col-mine">
        <h4>{t("colour.mine")}</h4>
        {naming === null ? (
          <button type="button" className="fx-main" data-testid="col-save" disabled={(clip.effects?.length ?? 0) === 0} onClick={() => setNaming("")}>{t("colour.save")}</button>
        ) : (
          <form className="fx-name-form" onSubmit={(ev) => { ev.preventDefault(); saveMine(naming); }}>
            <input type="text" className="fx-text" data-testid="col-save-name" aria-label={t("colour.saveName")} placeholder={t("colour.saveName")} maxLength={60} autoFocus value={naming} onChange={(ev) => setNaming(ev.currentTarget.value)} />
            <button type="submit" className="fx-main" data-testid="col-save-ok" disabled={!naming.trim()}>{t("effects.preset.ok")}</button>
            <button type="button" className="fx-main" onClick={() => setNaming(null)}>{t("effects.preset.cancel")}</button>
          </form>
        )}
        {mineActive && mineOn && (
          <div className="fx-field col-strength" data-testid="col-mine-strength">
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
                <button type="button" className="fx-btn" aria-label={t("effects.preset.delete", { name: p.name })} title={t("effects.preset.delete", { name: p.name })} onClick={() => dropMine(p.id)}><Icon name="trash" size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
