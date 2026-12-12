import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createEngine, type EffectManifest, type EffectParam } from "@app/engine-client";
import { useI18n } from "../i18n";
import { NumberField } from "../inspector/NumberField";
import { Icon } from "../icons";
import {
  DURATION_DEFAULT, DURATION_MAX, DURATION_MIN, EASINGS, categoriesOf, clampDuration, popularOf, defaultValues, filterTransitions, hexToRgba, rgbToHex, sliceOf, transitionsOf, withParam,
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
  /** M5 B0-1: in a phone sheet the search is a button at the start of the chip row until it is wanted (a keyboard command opens it). */
  const [find, setFind] = useState(!!focusSearch);
  const [id, setId] = useState<string | null>(initial?.id ?? null);
  const [values, setValues] = useState<number[]>(initial?.values ?? []);
  const [duration, setDuration] = useState(initial?.duration ?? DURATION_DEFAULT);
  const [easing, setEasing] = useState<Easing>(initial?.easing ?? "ease-in-out");
  const search = useRef<HTMLInputElement>(null);
  const stick = useRef<HTMLDivElement>(null);
  // The Duration row sticks under the Effects tool's own sticky tab row (whose height differs between a phone sheet and a side panel).
  const hasChoice = id !== null;
  useLayoutEffect(() => {
    const el = stick.current;
    const top = el?.closest(".fxt")?.querySelector<HTMLElement>(".fxt-top");
    if (!el || !top || typeof ResizeObserver !== "function") return;
    const bar = getComputedStyle(top).display === "contents" ? (top.firstElementChild as HTMLElement | null) : top;
    if (!bar) return;
    const set = () => { el.style.insetBlockStart = `${bar.offsetHeight + (bar === top ? 0 : 8)}px`; };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [hasChoice]);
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
  // Audit 4 (M7, Y2): a pick adds its settings above the list, and the list moved under the pointer (the next click took "Dip to colour").
  // The picked card is held where it was: for a moment after the pick every layout change above it is scrolled away.
  const anchor = useRef<{ el: HTMLElement; top: number; until: number } | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    if (performance.now() > a.until || !a.el.isConnected) { anchor.current = null; return; }
    const d = a.el.getBoundingClientRect().top - a.top;
    if (Math.abs(d) < 1) return;
    let sc: HTMLElement | null = a.el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    if (sc) sc.scrollTop += d;
  });
  const pick = (m: EffectManifest, el?: HTMLElement) => {
    if (el) anchor.current = { el, top: el.getBoundingClientRect().top, until: performance.now() + 800 };
    const v = defaultValues(m); setId(m.id); setValues(v); emit(m, v, duration, easing);
  };
  // A removed transition (the parent's Remove) leaves no card chosen.
  const has = initial !== undefined;
  useEffect(() => { if (!has) setId(null); }, [has]);
  const setParam = (i: number, next: number[]) => { if (!chosen) return; const v = withParam(chosen, values, i, next); setValues(v); emit(chosen, v, duration, easing); };
  const setDur = (s: number) => { const d = clampDuration(s); setDuration(d); if (chosen) emit(chosen, values, d, easing); };
  const setEase = (e: Easing) => { setEasing(e); if (chosen) emit(chosen, values, duration, e); };

  if (failed) return <p className="tp-empty" role="status" data-testid="transition-picker">{t("transitions.error")}</p>;
  if (!loaded) return <p className="tp-empty" role="status" data-testid="transition-picker">{t("transitions.loading")}</p>;
  return (
    <section className="tp" data-testid="transition-picker" aria-label={t("transitions.title")} data-find={find || query ? "on" : "off"} data-all={cat === null && !query.trim() ? "" : undefined}>
      {/* M4 UX rethink (was FP5-2's fold): the chosen transition's Duration, Ease and settings come first, the cards to change it follow, so
          the settings are never under the list and there is no "Choose another" or "Close the list" step. */}
      {/* Audit 5 (D4): Duration stays in sight (stuck to the top of the panel) while the person scrolls the cards to try another. */}
      {chosen && <div ref={stick} className="tp-stick" data-testid="transition-stick"><RangeRow id="tp-duration" label={t("transitions.duration")} min={DURATION_MIN} max={DURATION_MAX} step={0.1} value={duration} unit="s" digits={1} onChange={setDur} testId="transition-duration" /></div>}
      {chosen && (
        <div className="tp-opts" data-testid="transition-options">
          {chosen.description && <p className="tp-empty">{chosen.description}</p>}
          <div className="tp-row tp-wide">
            <label htmlFor="tp-easing">{t("transitions.easing")}</label>
            <select id="tp-easing" value={easing} onChange={(e) => setEase(e.target.value as Easing)} data-testid="transition-easing">
              {EASINGS.map((e) => <option key={e} value={e}>{t(`transitions.ease.${e}`)}</option>)}
            </select>
          </div>
          {chosen.params.map((p, i) => <ParamRow key={`${chosen.id}.${p.id}`} p={p} v={sliceOf(chosen, values, i)} set={(n) => setParam(i, n)} />)}
        </div>
      )}
      {/* Audit 7 (A4, M3): Popular sits above the search, always, so Dissolve (the fade people ask for) is in sight the moment the list opens and
          the layout does not jump while typing. */}
      {popularOf(list).length > 0 && (
        <section className="tp-group tp-popular" aria-labelledby="tp-g-popular" data-testid="transition-popular">
          <h3 id="tp-g-popular" className="tp-gh">{t("transitions.popular")}</h3>
          <ul className="tp-grid">
            {popularOf(list).map((m) => (
              <li key={m.id}>
                <button type="button" className="tp-card" aria-pressed={m.id === id} title={m.description} onClick={(e) => pick(m, e.currentTarget)} data-testid={`transition-pop-${m.id.replace(/^[^.]*\./, "")}`}>
                  <b>{m.name}</b>{m.id.endsWith(".dissolve") && <span>{t("transitions.fadeHint")}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <label className="tp-search">
        <Icon name="search" />
        <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("transitions.search")} aria-label={t("transitions.search")} data-testid="transition-search" />
      </label>
      <div className="tp-cats" role="group" aria-label={t("transitions.categories")}>
        {/* M5 B0-1 / B0-3, phone sheet only (transitions.css): the search as a button, and the chips as tabs: Popular (no "All": the whole pack was a
            1385 px scroll), then one category at a time. A docked panel keeps the search field, All and the full list. */}
        <button type="button" className="tp-cat tp-find" aria-pressed={find || !!query} aria-label={t("transitions.search")} title={t("transitions.search")} data-testid="transition-find"
          onClick={() => { if (find || query) { setFind(false); setQuery(""); } else { setFind(true); requestAnimationFrame(() => search.current?.focus()); } }}><Icon name="search" /></button>
        <button type="button" className="tp-cat tp-cat-pop" aria-pressed={cat === null && !query.trim()} onClick={() => { setCat(null); setQuery(""); setFind(false); }} data-testid="transition-cat-popular">{t("transitions.popular")}</button>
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
                    <button type="button" className="tp-card" aria-pressed={m.id === id} title={m.description} onClick={(e) => pick(m, e.currentTarget)} data-testid={`transition-${m.id.replace(/^[^.]*\./, "")}`}>
                      <b>{m.name}</b>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

function ParamRow({ p, v, set }: { p: EffectParam; v: number[]; set(next: number[]): void }) {
  const id = `tp-p-${p.id}`;
  const scale = p.ui.display_scale ?? 1;
  let control;
  let out: string | null = null;
  switch (p.type) {
    case "float":
      return <RangeRow id={id} label={p.name} min={p.min ?? 0} max={p.max ?? 1} step={p.step ?? 0.01} value={v[0]!} scale={scale} unit={p.ui.unit ?? ""} onChange={(n) => set([n])} testId={`tparam-${p.id}`} />;
    case "angle":
      return <RangeRow id={id} label={p.name} min={0} max={360} step={1} value={v[0]!} unit="°" onChange={(n) => set([n])} testId={`tparam-${p.id}`} />;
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
  if (p.type === "choice") return <div className="tp-row tp-wide"><label htmlFor={id}>{p.name}</label>{control}</div>;
  return <div className="tp-row"><label htmlFor={id}>{p.name}</label>{control}{out !== null ? <output htmlFor={id}>{out}</output> : <span />}</div>;
}

/**
 * FT5-1 (lane T): a labelled slider with its number field, the same shape as an effect parameter (lane J, UX-4): the name on its own line, the
 * slider across the rest of the row (at least 44 px high), a typed value beside it. `scale` only changes what is shown and typed.
 */
function RangeRow({ id, label, min, max, step, value, scale = 1, unit, digits, onChange, testId }: { id: string; label: string; min: number; max: number; step: number; value: number; scale?: number; unit: string; digits?: number; onChange(next: number): void; testId: string }) {
  const { t } = useI18n();
  const shown = (x: number) => Number((x * scale).toFixed(digits ?? 3));
  return (
    <div className="tp-row tp-range">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)} value={shown(value)} onChange={(e) => onChange(Number(e.target.value) / scale)} data-testid={testId} />
      <NumberField className="tp-num" min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)} value={shown(value)} aria-label={t("transitions.valueOf", { name: label })}
        onCommit={(n) => onChange(Math.min(max, Math.max(min, n / scale)))} data-testid={`${testId}-num`} />
      <span className="tp-unit" aria-hidden="true">{unit}</span>
    </div>
  );
}
