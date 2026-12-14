import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createEngine, type EffectManifest, type EffectParam, type MediaRef } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useTouchSlide } from "../inspector/touchSlide";
import { NumberField } from "../inspector/NumberField";
import { Icon } from "../icons";
import { useTransitionTiles } from "../effects/tileThumbs";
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
export function TransitionPicker({ onChange, initial, catalog: given, focusSearch, head, onBegin, mediaFrom = null, mediaTo = null }: { /** M5F-17: the media of the clip before the cut and of the clip after it: the cards show the middle of the transition between their pictures. */ mediaFrom?: Pick<MediaRef, "hash" | "uri"> | null; mediaTo?: Pick<MediaRef, "hash" | "uri"> | null; /** M5F-4: a new undo step starts (a card pick, or the start of a slider drag / field edit). */ onBegin?(): void; /** M5F-3: shown at the top of the sticky block, above Duration. */ head?: ReactNode; onChange(choice: TransitionChoice): void; initial?: TransitionChoice; catalog?: EffectManifest[]; /** A keyboard command opened it (M4 UX-2): the cursor goes to the search. */ focusSearch?: boolean }) {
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
  const stick = useRef<HTMLDivElement>(null);
  // The Duration row sticks under the Effects tool's own sticky tab row (whose height differs between a phone sheet and a side panel).
  const hasChoice = id !== null;
  useLayoutEffect(() => {
    const el = stick.current;
    const top = el?.closest(".fxt")?.querySelector<HTMLElement>(".fxt-top");
    if (!el || !top || typeof ResizeObserver !== "function") return;
    const bar = getComputedStyle(top).display === "contents" ? (top.firstElementChild as HTMLElement | null) : top;
    if (!bar) return;
    // M4 sim 9 (N1): on a laptop the tab row sits OUTSIDE the scrolling body, so the Duration row sticks at 0; an offset there left a band
    // between the tabs and Duration through which half a slider showed. Only a tab row inside the same scroller (the phone sheet) pushes it down.
    const set = () => { const sc = scrollerOf(el, true); el.style.insetBlockStart = sc && sc.contains(bar) ? `${bar.offsetHeight + (bar === top ? 0 : 8)}px` : `${-(sc ? parseFloat(getComputedStyle(sc).paddingTop) || 0 : 0)}px`; };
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
  // Popular first (they show at once), then the rest.
  const tileOrder = useMemo(() => { const pop = new Set(popularOf(list).map((m) => m.id)); return [...list.filter((m) => pop.has(m.id)), ...list.filter((m) => !pop.has(m.id))]; }, [list]);
  const thumbs = useTransitionTiles(mediaFrom, mediaTo, tileOrder);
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
    const sc = scrollerOf(a.el);
    if (!sc) return;
    // M4 sim 9 (N1, T5): the picked card must stay in sight and never under the sticky tabs or Duration row. When the whole transition block
    // (where it goes, what is set, Remove, Duration) fits above the card, show it from its top: nothing is clipped half way. Otherwise hold the
    // card where it was clicked, clamped below the sticky rows.
    const box = sc.getBoundingClientRect();
    const y = (r: DOMRect) => r.top - box.top + sc.scrollTop; // content coordinates
    const card = a.el.getBoundingClientRect();
    const cardTop = y(card), cardBottom = cardTop + card.height;
    const tabs = sc.querySelector<HTMLElement>(".fxt-top > .segmented");
    const tabsH = tabs && getComputedStyle(tabs).position === "sticky" ? tabs.offsetHeight + 8 : 0;
    const stickH = stick.current?.offsetHeight ?? 0;
    const block = a.el.closest<HTMLElement>(".fx-trans") ?? a.el.closest<HTMLElement>(".tp");
    const blockTop = block ? Math.max(0, y(block.getBoundingClientRect()) - tabsH - 4) : 0;
    // Second choice: the card's group from its heading, right under the sticky rows (the settings above are scrolled away whole, not cut).
    const group = a.el.closest<HTMLElement>(".tp-group");
    const groupTop = group ? y(group.getBoundingClientRect()) - tabsH - stickH - 4 : null;
    const fits = (s: number) => cardTop - s >= tabsH + stickH && cardBottom - s <= sc.clientHeight - 4;
    let want: number;
    if (fits(blockTop)) want = blockTop;
    else if (groupTop !== null && fits(groupTop)) want = groupTop;
    else {
      want = sc.scrollTop + (card.top - a.top);
      want = Math.min(want, cardTop - tabsH - stickH - 8);
      want = Math.max(want, cardBottom - sc.clientHeight + 8);
    }
    if (Math.abs(want - sc.scrollTop) >= 1) sc.scrollTop = want;
  });
  const pick = (m: EffectManifest, el?: HTMLElement) => {
    if (el) anchor.current = { el, top: el.getBoundingClientRect().top, until: performance.now() + 800 };
    onBegin?.(); const v = defaultValues(m); setId(m.id); setValues(v); emit(m, v, duration, easing);
  };
  // A card picked with the mouse or a finger gives focus back, so Space then plays the transition instead of pressing the card again (which
  // jumped the playhead back to the middle of the transition: Eshel's "played its start, nothing happened", 2026-12-12). Enter or Space on a
  // focused card (detail 0) keeps the keyboard where it is.
  const pickByClick = (m: EffectManifest, e: MouseEvent<HTMLButtonElement>) => {
    const el = e.currentTarget;
    pick(m, el);
    if (e.detail > 0) el.blur();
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
    <section className="tp" data-testid="transition-picker" aria-label={t("transitions.title")}>
      {/* M4 UX rethink (was FP5-2's fold): the chosen transition's Duration, Ease and settings come first, the cards to change it follow, so
          the settings are never under the list and there is no "Choose another" or "Close the list" step. */}
      {/* Audit 5 (D4): Duration stays in sight (stuck to the top of the panel) while the person scrolls the cards to try another. */}
      {chosen && <div ref={stick} className="tp-stick" data-testid="transition-stick" onPointerDownCapture={onBegin} onFocusCapture={onBegin}>{head}<RangeRow id="tp-duration" label={t("transitions.duration")} min={DURATION_MIN} max={DURATION_MAX} step={0.1} value={duration} unit="s" digits={1} onChange={setDur} testId="transition-duration" /></div>}
      {chosen && (
        <div className="tp-opts" data-testid="transition-options" onPointerDownCapture={onBegin} onFocusCapture={onBegin}>
          {chosen.description && <p className="tp-empty">{chosen.description}</p>}
          <div className="tp-row tp-wide">
            <label htmlFor="tp-easing">{t("transitions.easing")}</label>
            <select id="tp-easing" value={easing} onChange={(e) => setEase(e.target.value as Easing)} data-testid="transition-easing">
              {EASINGS.map((e) => <option key={e} value={e}>{t(`transitions.ease.${e}`)}</option>)}
            </select>
          </div>
          {chosen.params.map((p, i) => <ParamRow key={`${chosen.id}.${p.id}`} p={plainName(p, chosen.id, t)} v={sliceOf(chosen, values, i)} set={(n) => setParam(i, n)} />)}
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
                <button type="button" className="tp-card" aria-pressed={m.id === id} title={m.description} onClick={(e) => pickByClick(m, e)} data-thumb={thumbs.has(m.id) || undefined} data-testid={`transition-pop-${m.id.replace(/^[^.]*\./, "")}`}>
                  {thumbs.get(m.id) && <img className="tp-thumb" src={thumbs.get(m.id)} alt="" draggable={false} />}
                  <b>{m.name}</b>{m.id.endsWith(".dissolve") && <span>{t("transitions.fadeHint")}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <label className="tp-search">
        <Icon name="search" />
        <input dir="auto" ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("transitions.search")} aria-label={t("transitions.search")} data-testid="transition-search" />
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
                    <button type="button" className="tp-card" aria-pressed={m.id === id} title={m.description} onClick={(e) => pickByClick(m, e)} data-thumb={thumbs.has(m.id) || undefined} data-testid={`transition-${m.id.replace(/^[^.]*\./, "")}`}>
                      {thumbs.get(m.id) && <img className="tp-thumb" src={thumbs.get(m.id)} alt="" draggable={false} />}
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

/** M4 sim 8: a parameter name the UI words more plainly than the pack's manifest (Dissolve's "Ease" next to the Pace menu read as jargon). */
function plainName(p: EffectParam, effect: string, t: (key: string) => string): EffectParam {
  const short = effect.replace(/^[^.]*\./, "");
  const name = t(`transitions.param.${short}.${p.id}`);
  return name === `transitions.param.${short}.${p.id}` ? p : { ...p, name }; // no plain wording: the manifest's name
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
          <AxisSlider id={id} label={`${p.name} X`} value={v[0]!} onChange={(n) => set([n, v[1]!])} testId={`tparam-${p.id}-x`} />
          <AxisSlider label={`${p.name} Y`} value={v[1]!} onChange={(n) => set([v[0]!, n])} testId={`tparam-${p.id}-y`} />
        </span>
      );
      out = `${Math.round(v[0]! * 100)}, ${Math.round(v[1]! * 100)}`;
      break;
  }
  if (p.type === "choice") return <div className="tp-row tp-wide"><label htmlFor={id}>{p.name}</label>{control}</div>;
  return <div className="tp-row"><label htmlFor={id}>{p.name}</label>{control}{out !== null ? <output htmlFor={id}>{out}</output> : <span />}</div>;
}

/** The filled part of a restyled slider's track (`--p`, effects.css `.fx-slider`). */
function fillOf(value: number, min: number, max: number): CSSProperties {
  return { "--p": `${max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0}%` } as CSSProperties;
}

/** One 0..1 axis of a point parameter (a position's X or Y): the restyled slider, and on touch a sideways drag only (M5P-4), like the effect sliders. */
function AxisSlider({ id, label, value, onChange, testId }: { id?: string; label: string; value: number; onChange(next: number): void; testId: string }) {
  const slide = useTouchSlide({ begin: () => {}, set: (x) => onChange(Math.min(1, Math.max(0, x))), end: () => {} });
  return (
    <div className="tp-axis" {...slide}>
      <input id={id} type="range" className="fx-slider" style={fillOf(value, 0, 1)} min={0} max={1} step={0.01} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} data-testid={testId} />
    </div>
  );
}

/**
 * FT5-1 (lane T): a labelled slider with its number field, the same shape as an effect parameter (lane J, UX-4): the name on its own line, the
 * slider across the rest of the row (at least 44 px high), a typed value beside it. `scale` only changes what is shown and typed.
 */
function RangeRow({ id, label, min, max, step, value, scale = 1, unit, digits, onChange, testId }: { id: string; label: string; min: number; max: number; step: number; value: number; scale?: number; unit: string; digits?: number; onChange(next: number): void; testId: string }) {
  const { t } = useI18n();
  const shown = (x: number) => Number((x * scale).toFixed(digits ?? 3));
  // M5P-4: on a touch screen the track takes no finger (CSS): only a sideways drag moves it, from where it is; a vertical swipe scrolls the sheet.
  // The picker's pointer-down capture starts the undo step, so one drag is one step.
  const slide = useTouchSlide({ begin: () => {}, set: (x) => onChange(Math.min(max, Math.max(min, x / scale))), end: () => {} });
  return (
    <div className="tp-row tp-range" {...slide}>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" className="fx-slider" style={fillOf(value, min, max)} aria-label={label} min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)} value={shown(value)} onChange={(e) => onChange(Number(e.target.value) / scale)} data-testid={testId} />
      <NumberField className="tp-num" min={min * scale} max={max * scale} step={Math.max(step * scale, 1e-6)} value={shown(value)} aria-label={t("transitions.valueOf", { name: label })}
        onCommit={(n) => onChange(Math.min(max, Math.max(min, n / scale)))} data-testid={`${testId}-num`} />
      <span className="tp-unit" aria-hidden="true">{unit}</span>
    </div>
  );
}

/** The nearest ancestor that scrolls vertically (the Effects body on a laptop, the sheet on a phone). */
function scrollerOf(el: HTMLElement, styleOnly = false): HTMLElement | null {
  let sc: HTMLElement | null = el.parentElement;
  while (sc && !((styleOnly || sc.scrollHeight > sc.clientHeight) && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  return sc;
}
