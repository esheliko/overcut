import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { rememberFocus } from "../a11y/restoreFocus";
import { useI18n } from "../i18n";
import { MARKER_COLOURS } from "./markers";
import type { SceneMarker } from "./scene";
import { Icon } from "../icons";
import { timecodeHMS } from "../preview/timing";

export type MarkerAction =
  | { a: "rename"; id: string; name: string }
  | { a: "colour"; id: string; colour: string | null }
  | { a: "chapter"; id: string; chapter: boolean }
  | { a: "toPlayhead"; id: string }
  | { a: "delete"; id: string };

type Props = { marker: SceneMarker; anchor: DOMRect; onAct: (a: MarkerAction) => void; onClose: () => void };

/** A marker's small menu (tap on the marker at the playhead, long press, right click, or the "Edit marker" command): rename, colour, chapter, delete.
 *  Every control is 44 px; arrow keys move between rows, Escape closes and hands focus back. */
export function MarkerMenu({ marker, anchor, onAct, onClose }: Props) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(marker.name);
  const [pos, setPos] = useState<{ left: number; top: number; maxH: number } | null>(null);
  const [back] = useState(rememberFocus);
  const close = () => { onClose(); back(); };
  const closeRef = useRef(close);
  closeRef.current = close;
  const act = (a: MarkerAction, keepOpen = false) => { onAct(a); if (!keepOpen) { onClose(); back(); } };
  const valid = draft.length <= 120 && draft === draft.trim();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    // `position: fixed` is relative to the nearest containing block, which a phone's timeline (a size container) is: measure where (0, 0) lands
    // (its box less its own `left` / `top`) and place the popover in viewport coordinates (M3 FP-5: it opened a timeline's height too low, below the fold).
    const at = el.getBoundingClientRect();
    const ox = at.left - (parseFloat(el.style.left) || 0), oy = at.top - (parseFloat(el.style.top) || 0);
    // Under the ruler when it fits; else as high as the ruler (never above it: the transport and toolbar sit there, UX r16 DESK-11) and scrolling inside if still too tall.
    const below = anchor.bottom + 4;
    const raw = below + h <= vh - 8 ? below : Math.max(8, Math.max(anchor.top, vh - h - 8));
    // An anchor at or past the bottom edge (a menu row tapped while it still slid in): at least 200 px of the popover stay on screen.
    const top = Math.min(raw, Math.max(8, vh - 8 - Math.min(h, 200)));
    setPos({ left: Math.max(8, Math.min(anchor.left, vw - w - 8)) - ox, top: top - oy, maxH: Math.max(120, vh - top - 8) });
  }, [anchor]);
  useEffect(() => { box.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); closeRef.current(); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc, true); };
  }, [onClose]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(box.current?.querySelectorAll<HTMLElement>("input, button:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };

  return (
    <div ref={box} className="menu-pop tl-menu marker-menu" role="menu" aria-label={t("marker.menu", { name: marker.name || t("marker.unnamed") })}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxBlockSize: pos?.maxH, overflowY: "auto", visibility: pos ? "visible" : "hidden" }} onKeyDown={onKey} data-testid="marker-menu">
      <form className="tl-rename" onSubmit={(e) => { e.preventDefault(); if (valid) act({ a: "rename", id: marker.id, name: draft }); }}>
        <label>{t("marker.name")}<input dir="auto" value={draft} maxLength={120} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.currentTarget.select()} data-testid="marker-name-input" /></label>
        <button type="submit" className="menu-row" disabled={!valid}>{t("marker.rename.apply")}</button>
      </form>
      {/* M3 FP-5: Chapter right under the name, so it shows without a scroll in the phone's short popover (it was under the colours, below the fold). */}
      <button className="menu-row" role="menuitemcheckbox" aria-checked={marker.chapter} data-testid="marker-chapter" onClick={() => act({ a: "chapter", id: marker.id, chapter: !marker.chapter })}>
        <span className="menu-check" aria-hidden="true">{marker.chapter && <Icon name="check" size={16} />}</span><span>{t("marker.chapter")}</span>
      </button>
      <div className="menu-group" role="presentation">{t("marker.colour")}</div>
      <div className="marker-swatches" role="group" aria-label={t("marker.colour")}>
        <button className="swatch" role="menuitemradio" aria-checked={marker.colour === null} aria-label={t("marker.colour.default")} data-testid="marker-colour-default" onClick={() => act({ a: "colour", id: marker.id, colour: null })}><span className="swatch-dot default" /></button>
        {MARKER_COLOURS.map((c) => (
          <button key={c} className="swatch" role="menuitemradio" aria-checked={marker.colour === c} aria-label={t("marker.colour.pick", { colour: c })} data-testid={`marker-colour-${c.slice(1)}`} onClick={() => act({ a: "colour", id: marker.id, colour: c })}><span className="swatch-dot" style={{ background: c }} /></button>
        ))}
      </div>
      {/* The single-pointer alternative to dragging the flag (WCAG 2.5.7): park the playhead, then move the marker there. */}
      <button className="menu-row" role="menuitem" data-testid="marker-to-playhead" onClick={() => act({ a: "toPlayhead", id: marker.id })}>{t("marker.toPlayhead")}</button>
      <button className="menu-row" role="menuitem" data-danger="true" data-testid="marker-delete" onClick={() => act({ a: "delete", id: marker.id })}>{t("marker.delete")}</button>
    </div>
  );
}

type ListProps = { markers: readonly SceneMarker[]; fps: number; anchor: DOMRect; onJump: (m: SceneMarker) => void; onAct: (a: MarkerAction) => void; onClose: () => void; chapters?: boolean; /** M5 lane AG: "Remove all" at the foot of the list (every marker, beats too; one undo step). */ onClearAll?: () => void };

/** The marker list (T2-06, opened from the More menu's Markers section): every marker in time order with its name and time; Jump moves the playhead there,
 *  Rename edits the name in place (Enter applies, Escape cancels), Delete removes it. Up / Down move between rows, Escape closes and hands focus back. 44 px targets on touch.
 *  **Chapters** (M3 T2-06): the All / Chapters switch at the top shows only the markers flagged as chapters (their names are the chapter titles in the
 *  export); `chapters` opens it that way (More > Chapter list). A chapter's dot is a diamond, as on the ruler. */
export function MarkerList({ markers, fps, anchor, onJump, onAct, onClose, chapters = false, onClearAll }: ListProps) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number; maxH: number } | null>(null);
  const [back] = useState(rememberFocus);
  const close = () => { onClose(); back(); };
  const closeRef = useRef(close);
  closeRef.current = close;
  const editRef = useRef(editing);
  editRef.current = editing;
  const [only, setOnly] = useState(chapters);
  const sorted = [...markers].sort((a, b) => a.ticks - b.ticks);
  const shown = only ? sorted.filter((m) => m.chapter) : sorted;
  const heading = only ? t("marker.chapters", { count: shown.length }) : t("marker.list", { count: markers.length });
  const time = (m: SceneMarker) => timecodeHMS(Math.round(m.sec * fps), { num: Math.round(fps * 1000), den: 1000 }); // UX r17 (A-11): the transport's format
  const nameOf = (m: SceneMarker) => m.name || t("marker.unnamed");

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    // `position: fixed` is relative to the nearest containing block, which a phone's timeline (a size container) is: measure where (0, 0) lands
    // (its box less its own `left` / `top`) and place the popover in viewport coordinates (M3 FP-5: it opened a timeline's height too low, below the fold).
    const at = el.getBoundingClientRect();
    const ox = at.left - (parseFloat(el.style.left) || 0), oy = at.top - (parseFloat(el.style.top) || 0);
    const below = anchor.bottom + 4;
    const top = below + h <= vh - 8 ? below : Math.max(8, vh - h - 8);
    setPos({ left: Math.round(Math.max(8, Math.min(anchor.left, vw - w - 8)) - ox), top: Math.round(top - oy), maxH: Math.max(160, Math.floor(vh - top - 8)) }); // whole pixels: rows stay exactly 44 px
  }, [anchor]);
  const placed = pos !== null;
  useEffect(() => { if (placed) (box.current?.querySelector<HTMLElement>("[data-jump]") ?? box.current?.querySelector<HTMLElement>("[aria-pressed='true']"))?.focus({ preventScroll: true }); }, [placed]); // the first row, else (no chapters yet) the switch // once placed: a hidden element cannot take focus
  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); e.stopPropagation();
      if (editRef.current) { setEditing(null); return; } // Escape first leaves a rename, then closes
      closeRef.current();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc, true); };
  }, [onClose]);
  const refocus = useRef(-1);
  useEffect(() => {
    if (markers.length === 0) { closeRef.current(); return; } // the last marker was deleted
    if (refocus.current < 0) return;
    const rows = box.current?.querySelectorAll<HTMLElement>("[data-jump]");
    rows?.[Math.min(refocus.current, rows.length - 1)]?.focus({ preventScroll: true }); // a deleted row hands focus to the next one, never to the page
    refocus.current = -1;
  }, [markers]);

  const onKey = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || (e.target as HTMLElement).tagName === "INPUT") return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-jump]") ?? [])];
    const at = rows.findIndex((r) => r.closest("li")?.contains(document.activeElement));
    e.preventDefault();
    rows[(at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
  };
  const startEdit = (m: SceneMarker) => { setDraft(m.name); setEditing(m.id); };
  const valid = draft.length <= 120 && draft === draft.trim();

  return (
    <div ref={box} className="menu-pop tl-menu marker-list" role="dialog" aria-label={heading} data-testid="marker-list" data-chapters={only || undefined}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxBlockSize: pos?.maxH, overflowY: "auto", visibility: pos ? "visible" : "hidden" }} onKeyDown={onKey}>
      <div className="marker-list-head">
        <div className="menu-group" role="presentation" data-testid="marker-list-title">{heading}</div>
        <div className="marker-filter" role="group" aria-label={t("marker.filter")}>
          <button type="button" className="menu-row" aria-pressed={!only} onClick={() => setOnly(false)} data-testid="marker-filter-all">{t("marker.filter.all")}</button>
          <button type="button" className="menu-row" aria-pressed={only} onClick={() => setOnly(true)} data-testid="marker-filter-chapters">{t("marker.filter.chapters")}</button>
        </div>
      </div>
      {shown.length === 0 && <p className="marker-empty" role="status" data-testid="marker-list-empty">{t("marker.chapters.none")}</p>}
      <ul className="marker-rows">
        {shown.map((m) => (
          <li key={m.id} className="marker-li" data-testid="marker-row" data-chapter={m.chapter || undefined}>
            {editing === m.id ? (
              <form className="marker-edit" onSubmit={(e) => { e.preventDefault(); if (valid) { onAct({ a: "rename", id: m.id, name: draft }); setEditing(null); refocus.current = shown.indexOf(m); } }}>
                <input dir="auto" value={draft} maxLength={120} autoFocus aria-label={t("marker.name")} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.currentTarget.select()} data-testid="marker-list-input" />
                <button type="submit" className="menu-row" disabled={!valid}>{t("marker.rename.apply")}</button>
              </form>
            ) : (
              <>
                <button type="button" className="menu-row marker-jump" data-jump aria-label={t("marker.jumpTo", { name: nameOf(m), time: time(m) })} data-testid="marker-jump" onClick={() => onJump(m)}>
                  <span className="marker-dot" data-chapter={m.chapter || undefined} style={m.colour ? { background: m.colour } : undefined} aria-hidden="true" />
                  <span className="menu-grow marker-name">{nameOf(m)}</span>
                  <span className="marker-time">{time(m)}</span>
                </button>
                <button type="button" className="icon-btn marker-act" aria-label={t("marker.renameNamed", { name: nameOf(m) })} title={t("marker.rename.apply")} data-testid="marker-rename" onClick={() => startEdit(m)}><Icon name="pencil" size={20} /></button>
                <button type="button" className="icon-btn marker-act" data-danger="true" aria-label={t("marker.deleteNamed", { name: nameOf(m) })} title={t("marker.delete")} data-testid="marker-list-delete" onClick={() => { refocus.current = shown.indexOf(m); onAct({ a: "delete", id: m.id }); }}><Icon name="trash" size={20} /></button>
              </>
            )}
          </li>
        ))}
      </ul>
      {onClearAll && !only && <button type="button" className="menu-row" data-danger="true" data-testid="marker-list-clear" onClick={onClearAll}>{t("timeline.markers.clear")}</button>}
    </div>
  );
}
