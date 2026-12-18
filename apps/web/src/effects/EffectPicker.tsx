import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { EffectManifest, MediaRef } from "@app/engine-client";
import { useRovingTabindex } from "../a11y/roving";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { CATEGORY_ORDER, POPULAR_EFFECTS, groupByCategory, pickerGroups } from "./effectsModel";
import { loadRecent, noteRecent } from "./presets";
import { swatchOf } from "./swatches";
import { useTileThumbs } from "./tileThumbs";

const swStyle = (id: string): CSSProperties | undefined => { const sw = swatchOf(id); return sw ? ({ "--sw": sw } as CSSProperties) : undefined; };
import "../transitions/transitions.css";

const KNOWN = new Set(["blur", "colour", "light", "look", "stylize", "key", "distort", "glitch", "motion", "retro", "popular"]);

/**
 * The effect list, grouped under a heading per manifest `category`, with a search field and category chips like the transition picker (M4 UX-2:
 * 63 entries were one long scroll). The search and the chips stay above the scrolling list. `focusSearch`: a keyboard command opened it.
 */
export function EffectPicker({ catalog, onPick: pickIt, focusSearch, media = null, at = null }: { catalog: readonly EffectManifest[]; onPick: (m: EffectManifest) => void; focusSearch?: boolean; media?: Pick<MediaRef, "hash" | "uri"> | null; at?: { media: MediaRef; seconds: number } | null }): ReactNode {
  const { t } = useI18n();
  // M5A-20: tiles show the clip's own picture through the effect, the popular ones first (what the sheet shows at once), then the rest.
  const order = useMemo(() => { const pop = new Set(POPULAR_EFFECTS); return [...catalog.filter((m) => pop.has(m.id)), ...catalog.filter((m) => !pop.has(m.id))]; }, [catalog]);
  const thumbs = useTileThumbs(media, order, at);
  const onPick = (m: EffectManifest) => { noteRecent(m.id); pickIt(m); };
  /** Lane R (FP4-7): what this device added last comes first, so the second clip's stack is one tap, not a scroll through 63 entries. */
  const [recentIds] = useState(() => loadRecent());
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  /** M5 B0-1 / M4 drawer: in a phone sheet the search is a chip at the start of the chip row until it is wanted, so the first effects show at once. */
  const [find, setFind] = useState(!!focusSearch);
  const search = useRef<HTMLInputElement>(null);
  const rank = (c: string) => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };
  const all = useMemo(() => groupByCategory(catalog).sort((a, b) => rank(a.category) - rank(b.category)), [catalog]);
  const hasPopular = useMemo(() => pickerGroups(catalog, "popular", "").length > 0, [catalog]);
  const name = (c: string) => (KNOWN.has(c) ? t(`effects.category.${c}`) : c.charAt(0).toUpperCase() + c.slice(1));
  // M4 drawer rethink: nothing typed opens on "Popular" (looks and the obvious effects), then the friendly categories. 70 entries: cheap per keystroke.
  const groups = pickerGroups(catalog, cat, query, name);
  const recent = cat === null && !query.trim() ? recentIds.flatMap((id) => catalog.filter((m) => m.id === id && m.kind === "effect" && m.category !== "mask")) : [];
  useEffect(() => { if (focusSearch) search.current?.focus({ preventScroll: false }); }, [focusSearch]);
  // FT5-10: the category chips are one tab stop after the search button (arrows, Home and End move between them), so the first result is not ten Tabs away.
  const cats = useRovingTabindex(1 + (hasPopular ? 1 : 0) + all.length);
  return (
    <div className="fx-picker-wrap" data-testid="fx-picker-wrap" data-find={find || query ? "on" : "off"}>
      <label className="tp-search">
        <Icon name="search" />
        <input dir="auto" ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("effects.search")} aria-label={t("effects.search")} data-testid="fx-search"
          onKeyDown={(e) => { if (e.key === "Enter") { const first = groups[0]?.items[0]; if (first) { e.preventDefault(); onPick(first); } } }} />
      </label>
      <div className="tp-cats fx-cats" role="group" aria-label={t("effects.categories")}>
        <button type="button" className="tp-cat tp-find" aria-pressed={find || !!query} aria-label={t("effects.search")} title={t("effects.search")} data-testid="fx-find"
          onClick={() => { if (find || query) { setFind(false); setQuery(""); } else { setFind(true); requestAnimationFrame(() => search.current?.focus()); } }}><Icon name="search" /></button>
        <button type="button" className="tp-cat" {...cats.itemProps(0)} aria-pressed={cat === null} onClick={() => setCat(null)} data-testid="fx-cat-all">{t("effects.cat.all")}</button>
        {hasPopular && <button type="button" className="tp-cat" {...cats.itemProps(1)} aria-pressed={cat === "popular"} onClick={() => setCat(cat === "popular" ? null : "popular")} data-testid="fx-cat-popular">{t("effects.cat.popular")}</button>}
        {all.map((g, gi) => <button key={g.category} type="button" className="tp-cat" {...cats.itemProps(gi + (hasPopular ? 2 : 1))} aria-pressed={cat === g.category} onClick={() => setCat(cat === g.category ? null : g.category)} data-testid={`fx-cat-${g.category}`}>{name(g.category)}</button>)}
      </div>
      <div className="fx-picker" role="group" aria-label={t("effects.pickerLabel")} data-testid="fx-picker">
        {groups.length === 0 && <p className="fx-note" role="status" data-testid="fx-none">{t("effects.none")}</p>}
        {recent.length > 0 && (
          <section className="fx-group" data-testid="fx-group-recent">
            <h4 className="fx-group-title">{t("effects.recent")}</h4>
            <ul className="fx-group-list">
              {recent.map((m) => (
                <li key={m.id}>
                  <button type="button" className="fx-pick" data-cat={m.category} data-thumb={thumbs.has(m.id) || undefined} style={swStyle(m.id)} data-testid={`fx-recent-${m.id}`} title={m.description ?? undefined} onClick={() => onPick(m)}>
                    {thumbs.get(m.id) && <img className="fx-pick-thumb" src={thumbs.get(m.id)} alt="" draggable={false} />}
                    <span className="fx-pick-name">{m.name}</span>
                    {m.description && <span className="fx-pick-desc">{m.description}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {groups.map((g) => (
          <section key={g.category} className="fx-group" data-testid={`fx-group-${g.category}`}>
            <h4 className="fx-group-title">{name(g.category)}</h4>
            <ul className="fx-group-list">
              {g.items.map((m) => (
                <li key={m.id}>
                  <button type="button" className="fx-pick" data-cat={m.category} data-thumb={thumbs.has(m.id) || undefined} style={swStyle(m.id)} data-testid={`fx-pick-${m.id}`} title={m.description ?? undefined} onClick={() => onPick(m)}>
                    {thumbs.get(m.id) && <img className="fx-pick-thumb" src={thumbs.get(m.id)} alt="" draggable={false} />}
                    <span className="fx-pick-name">{m.name}</span>
                    {m.description && <span className="fx-pick-desc">{m.description}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
