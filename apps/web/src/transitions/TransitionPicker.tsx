import { useEffect, useMemo, useRef, useState } from "react";
import { createEngine, type EffectManifest, type EffectParam } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import {
  DURATION_DEFAULT, DURATION_MAX, DURATION_MIN, EASINGS, categoriesOf, clampDuration, defaultValues, filterTransitions, hexToRgba, rgbToHex, sliceOf, transitionsOf, withParam,
  type Easing, type TransitionChoice,
} from "./model";
import "./transitions.css";

/**
 * Transition picker (M4 T1-05, TL-18): the built-in pack as cards (search + category chips), then duration, easing and the parameters of the
 * chosen transition, generated from its manifest. It only produces a `TransitionChoice`; putting it between two clips is the timeline's job
 * (lane A's data model). Keyboard and touch both work: every control is a native button, range, select or checkbox of at least 44 px.
 */
export function TransitionPicker({ onChange, initial, catalog: given, focusSearch }: { onChange(choice: TransitionChoice): void; initial?: TransitionChoice; catalog?: EffectManifest[]; /** A keyboard command opened it (M4 UX-2): the cursor goes to the search. */ focusSearch?: boolean }) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<EffectManifest[] | null>(given ? transitionsOf(given) : null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [id, setId] = useState<string | null>(initial?.id ?? null);
  const [values, setValues] = useState<number[]>(initial?.values ?? []);
  const [duration, setDuration] = useState(initial?.duration ?? DURATION_DEFAULT);
  const [easing, setEasing] = useState<Easing>(initial?.easing ?? "ease-in-out");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusSearch && loaded) search.current?.focus(); }, [focusSearch, loaded]);

  useEffect(() => {
    if (given) return;
    let live = true;
    createEngine().then((e) => e.effects.catalog()).then((c) => live && setLoaded(transitionsOf(c))).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [given]);

  const list = loaded ?? [];
  const cats = useMemo(() => categoriesOf(list), [list]);
  const shown = useMemo(() => filterTransitions(list, cat, query), [list, cat, query]);
  const chosen = list.find((m) => m.id === id) ?? null;
  const catName = (c: string) => t(`transitions.cat.${c}`);

  const emit = (m: EffectManifest, v: number[], d: number, e: Easing) => onChange({ id: m.id, version: m.version, values: v, duration: d, easing: e });
  const pick = (m: EffectManifest) => { const v = defaultValues(m); setId(m.id); setValues(v); emit(m, v, duration, easing); };
  const setParam = (i: number, next: number[]) => { if (!chosen) return; const v = withParam(chosen, values, i, next); setValues(v); emit(chosen, v, duration, easing); };
  const setDur = (s: number) => { const d = clampDuration(s); setDuration(d); if (chosen) emit(chosen, values, d, easing); };
  const setEase = (e: Easing) => { setEasing(e); if (chosen) emit(chosen, values, duration, e); };

  if (failed) return <p className="tp-empty" role="status" data-testid="transition-picker">{t("transitions.error")}</p>;
  if (!loaded) return <p className="tp-empty" role="status" data-testid="transition-picker">{t("transitions.loading")}</p>;
  return (
    <section className="tp" data-testid="transition-picker" aria-label={t("transitions.title")}>
      <label className="tp-search">
        <Icon name="search" />
        <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("transitions.search")} aria-label={t("transitions.search")} data-testid="transition-search" />
      </label>
      <div className="tp-cats" role="group" aria-label={t("transitions.categories")}>
        <button type="button" className="tp-cat" aria-pressed={cat === null} onClick={() => setCat(null)} data-testid="transition-cat-all">{t("transitions.cat.all")}</button>
        {cats.map((c) => <button key={c} type="button" className="tp-cat" aria-pressed={cat === c} onClick={() => setCat(c)} data-testid={`transition-cat-${c}`}>{catName(c)}</button>)}
      </div>
      {shown.length === 0 ? <p className="tp-empty" role="status">{t("transitions.none")}</p> : (
        <div className="tp-groups">
          {categoriesOf(shown).map((c) => (
            <section key={c} className="tp-group" aria-labelledby={`tp-g-${c}`}>
              <h3 id={`tp-g-${c}`} className="tp-gh">{catName(c)}</h3>
              <ul className="tp-grid">
                {shown.filter((m) => m.category === c).map((m) => (
                  <li key={m.id}>
                    <button type="button" className="tp-card" aria-pressed={m.id === id} title={m.description} onClick={() => pick(m)} data-testid={`transition-${m.id.replace(/^[^.]*\./, "")}`}>
                      <b>{m.name}</b>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <div className="tp-opts">
        {chosen ? <h3>{chosen.name}</h3> : <p className="tp-empty">{t("transitions.choose")}</p>}
        {chosen && chosen.description && <p className="tp-empty">{chosen.description}</p>}
        <div className="tp-row">
          <label htmlFor="tp-duration">{t("transitions.duration")}</label>
          <input id="tp-duration" type="range" min={DURATION_MIN} max={DURATION_MAX} step={0.1} value={duration} onChange={(e) => setDur(Number(e.target.value))} data-testid="transition-duration" />
          <output htmlFor="tp-duration">{duration.toFixed(1)} s</output>
        </div>
        <div className="tp-row">
          <label htmlFor="tp-easing">{t("transitions.easing")}</label>
          <select id="tp-easing" value={easing} onChange={(e) => setEase(e.target.value as Easing)} data-testid="transition-easing">
            {EASINGS.map((e) => <option key={e} value={e}>{t(`transitions.ease.${e}`)}</option>)}
          </select>
          <span />
        </div>
        {chosen && chosen.params.map((p, i) => <ParamRow key={`${chosen.id}.${p.id}`} p={p} v={sliceOf(chosen, values, i)} set={(n) => setParam(i, n)} />)}
      </div>
    </section>
  );
}

function ParamRow({ p, v, set }: { p: EffectParam; v: number[]; set(next: number[]): void }) {
  const id = `tp-p-${p.id}`;
  const scale = p.ui.display_scale ?? 1;
  const shownVal = (x: number) => `${Math.round(x * scale * 100) / 100}${p.ui.unit ?? ""}`;
  let control;
  let out: string | null = null;
  switch (p.type) {
    case "float":
      control = <input id={id} type="range" min={p.min ?? 0} max={p.max ?? 1} step={p.step ?? 0.01} value={v[0]} onChange={(e) => set([Number(e.target.value)])} data-testid={`tparam-${p.id}`} />;
      out = shownVal(v[0]!);
      break;
    case "angle":
      control = <input id={id} type="range" min={0} max={360} step={1} value={v[0]} onChange={(e) => set([Number(e.target.value)])} data-testid={`tparam-${p.id}`} />;
      out = `${Math.round(v[0]!)}°`;
      break;
    case "bool":
      control = <input id={id} type="checkbox" checked={v[0]! > 0.5} onChange={(e) => set([e.target.checked ? 1 : 0])} data-testid={`tparam-${p.id}`} />;
      break;
    case "choice":
      control = <select id={id} value={Math.round(v[0]!)} onChange={(e) => set([Number(e.target.value)])} data-testid={`tparam-${p.id}`}>{(p.options ?? []).map((o, k) => <option key={o.id} value={k}>{o.name}</option>)}</select>;
      break;
    case "colour":
      control = <input id={id} type="color" value={rgbToHex(v[0]!, v[1]!, v[2]!)} onChange={(e) => { const c = hexToRgba(e.target.value); set([c[0], c[1], c[2], v[3] ?? 1]); }} data-testid={`tparam-${p.id}`} />;
      break;
    case "point":
      control = (
        <span className="tp-pair">
          <input id={id} type="range" min={0} max={1} step={0.01} value={v[0]} aria-label={`${p.name} X`} onChange={(e) => set([Number(e.target.value), v[1]!])} data-testid={`tparam-${p.id}-x`} />
          <input type="range" min={0} max={1} step={0.01} value={v[1]} aria-label={`${p.name} Y`} onChange={(e) => set([v[0]!, Number(e.target.value)])} data-testid={`tparam-${p.id}-y`} />
        </span>
      );
      out = `${Math.round(v[0]! * 100)}, ${Math.round(v[1]! * 100)}`;
      break;
  }
  return <div className="tp-row"><label htmlFor={id}>{p.name}</label>{control}{out !== null ? <output htmlFor={id}>{out}</output> : <span />}</div>;
}
