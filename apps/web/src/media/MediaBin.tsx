import { isTouchScreen } from "../touchWords";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { Modal } from "../ProjectDialogs";
import { DEFAULT_FILTER, allTags, viewBin, windowRange, withTag, withoutTag, type BinFilter, type BinMeta, type BinSort } from "./binView";
import { formatBytes, formatDuration, iconForKind, offlineReason } from "./plan";
import { IMPORT_FORMATS } from "./formats";
import { ACCEPT, BIN_DRAG_SOUND, BIN_DRAG_TYPE, fromFileList, hasHandlePicker, pickWithHandles, type Source } from "./sources";
import type { BinItem } from "./useMediaBin";
import { useProjectStore } from "../store/projectStore";
import { freeUnused, getKeptOwner, keptSupported, keptUse, type KeptUse } from "./kept";
import { keptKey } from "./keep-plan";
import { getRegistry } from "../projects";
import { useSheetClearance } from "../layout/sheetClearance";
import { clearProxies, proxyItem, retryProxy, setProxyMode, useProxyStatus } from "./proxy-state";
import { percent } from "../preview/proxy/status";
import { ToolbarMenu, type MenuItem } from "../timeline/ToolbarMenu";
import { setBinState } from "../timeline/binChoice";
import { COMMAND_EVENT } from "../commands/palette";
import { buildCrashReport, importFailure } from "../errorScreen/crash";
import { SendReport } from "../errorScreen/ReportActions";
import type { Command } from "../commands/registry";
import { dragOut } from "../export/dragout";
import "./media.css";

const send = (c: Command) => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: c }));
/** A touch held this long on a card opens its menu (the phone's right-click). */
const LONG_PRESS_MS = 500;

type Props = {
  items: BinItem[];
  /** Case-insensitive name filter from the search box. */
  query: string;
  /** Tags and order per media id (from the project). */
  meta: BinMeta;
  onTags: (id: string, tags: readonly string[]) => void;
  onImport: (s: Source[]) => void;
  onAdd: (id: string) => void;
  /** Picture-in-picture: the item on a new video track above, at the playhead (the timeline's "Add as overlay"). Absent: no such button. */
  onAddOverlay?: (id: string) => void;
  onRemove: (id: string) => void;
  onRelink: (id: string) => void;
  /** One click that asks permission for every file the browser kept a handle for (after a reload). Absent: no such button. */
  onAllow?: () => void;
  /** One file picker for every offline item (matched by name): offered when two or more are offline. */
  onRelinkAll?: () => void;
  /** The file behind a ready item, for the tile menu's Preview (M2.1-UX-20). Absent: no Preview row. */
  onPreview?: (id: string) => Promise<File | null>;
  /** Removes a media the timeline does not use from the project (one undo step). Absent: no Remove row. */
  onDelete?: (id: string) => void;
};

/** The picker control: Chromium desktop gets persistent handles, everything else the plain input (which opens the camera roll on a phone). */
export function useImportPicker(onImport: (s: Source[]) => void, testId = "media-input") {
  const input = useRef<HTMLInputElement>(null);
  const open = () => {
    if (hasHandlePicker()) void pickWithHandles().then(onImport).catch(() => input.current?.click());
    else input.current?.click();
  };
  const field = (
    <input
      ref={input}
      type="file"
      multiple
      accept={ACCEPT}
      hidden
      data-testid={testId}
      onChange={(e) => {
        onImport(fromFileList(e.target.files));
        e.target.value = ""; // the same file can be picked again
      }}
    />
  );
  return { open, field };
}

/** The keys of one bin card (it is the grid's single tab stop): arrows move to the neighbouring card (rows in a grid), Home/End jump, Enter adds to the timeline,
 *  Shift+Enter adds as an overlay, T / the context-menu key / Shift+F10 edit tags. */
function cardKey(e: React.KeyboardEvent<HTMLElement>, id: string, a: { onAdd: (id: string) => void; onAddOverlay?: (id: string) => void; onEditTags?: (id: string) => void; onMenu?: (id: string, at: DOMRect) => void }): void {
  if (e.target !== e.currentTarget) return; // a button inside the card keeps its own keys
  const k = e.key;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === "Enter") { e.preventDefault(); if (e.shiftKey && a.onAddOverlay) a.onAddOverlay(id); else a.onAdd(id); return; }
  if ((k === "ContextMenu" || (k === "F10" && e.shiftKey)) && a.onMenu) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); a.onMenu(id, new DOMRect(r.left + 16, r.top + r.height / 2, 1, 1)); return; }
  if (k === "ContextMenu" || (k === "F10" && e.shiftKey) || ((k === "t" || k === "T") && !e.shiftKey)) { if (a.onEditTags) { e.preventDefault(); a.onEditTags(id); } return; }
  const to = binNeighbour(e.currentTarget, k);
  if (to) { e.preventDefault(); to.focus(); to.scrollIntoView?.({ block: "nearest" }); }
}

/** The card a navigation key moves to from `from`, or null. Left/Right walk the cards; Up/Down go to the card in the same column of the next row (a list is one column), else the last/first card. */
export function binNeighbour(from: HTMLElement, key: string): HTMLElement | null {
  const root = from.closest(".bin") ?? from.parentElement;
  const cards = Array.from(root?.querySelectorAll<HTMLElement>("[data-bin-id]") ?? []);
  const at = cards.indexOf(from);
  if (at < 0) return null;
  if (key === "Home") return cards[0] ?? null;
  if (key === "End") return cards[cards.length - 1] ?? null;
  if (key === "ArrowLeft") return cards[at - 1] ?? null;
  if (key === "ArrowRight") return cards[at + 1] ?? null;
  if (key !== "ArrowUp" && key !== "ArrowDown") return null;
  const r = from.getBoundingClientRect();
  const step = key === "ArrowDown" ? 1 : -1;
  let row: HTMLElement | null = null; // nearest card of another row, kept as the fallback for a short last row
  for (let i = at + step; i >= 0 && i < cards.length; i += step) {
    const b = cards[i]!.getBoundingClientRect();
    if (Math.abs(b.top - r.top) < 2) continue;
    if (!row) row = cards[i]!;
    if (Math.abs(b.left - r.left) < Math.max(2, r.width / 2)) return cards[i]!;
    if (Math.abs(b.top - row.getBoundingClientRect().top) >= 2) break; // gone past the next row without a match
  }
  return row;
}

function Card({ compact, item, tags, onTimeline, uses, selected, stop, onSelect, onAdd, onAddOverlay, onRemove, onRelink, onAllow, onEditTags, onMenu, fileOf }: { compact?: boolean; fileOf?: (id: string) => Promise<File | null>; item: BinItem; tags: readonly string[]; onTimeline: boolean; uses: number; selected: boolean; /** The one tab stop of the grid (roving tabindex): arrows move between cards, Enter adds, T edits tags. */ stop: boolean; onSelect: (id: string) => void; onEditTags?: (id: string) => void; /** The card's menu (T2-03): right-click, a long press, the menu key. */ onMenu?: (id: string, at: DOMRect) => void } & Pick<Props, "onAdd" | "onAddOverlay" | "onRemove" | "onRelink" | "onAllow">) {
  const { t } = useI18n();
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** The file behind the card, fetched when the pointer arrives so the drag out of the window (MB-10) has it synchronously at dragstart. */
  const dragFile = useRef<File | null>(null);
  const touched = useRef(false); // the last press was a finger: a quick second tap must not add the clip silently (M2.1-UX-20); "+" adds, with its feedback

  const endPress = () => { if (press.current) { clearTimeout(press.current.timer); press.current = null; } };
  const ready = item.status === "ready";
  // The duration is a badge on the poster; the meta line keeps what does not fit there (size first, so a narrow panel cuts the codec, never the size). The full line is the tooltip.
  const duration = ready && item.kind !== "image" ? formatDuration(item.durationTicks) : "";
  const meta = [
    item.width && item.height ? `${item.width}×${item.height}` : "",
    formatBytes(item.size),
    item.codec,
  ].filter(Boolean).join(" · ");
  const tooltip = [duration, item.width && item.height ? `${item.width}×${item.height}` : "", item.codec, formatBytes(item.size)].filter(Boolean).join(" · ");
  const offline = item.status === "offline";
  const needsPermission = offline && !!item.needsPermission;
  return (
    <li
      className="bin-card"
      data-status={item.status}
      data-testid="bin-item"
      data-on={onTimeline || undefined}
      data-selected={selected || undefined}
      draggable={ready}
      tabIndex={ready ? (stop ? 0 : -1) : undefined}
      data-bin-id={ready ? item.id : undefined}
      onClick={ready ? () => onSelect(item.id) : undefined}
      onDoubleClick={ready ? (e) => { if (!touched.current && !(e.target as Element).closest("button, a, summary")) onAdd(item.id); } : undefined}
      onFocus={ready ? (e) => { if (e.target === e.currentTarget) onSelect(item.id); } : undefined}
      onKeyDown={ready ? (e) => cardKey(e, item.id, { onAdd, onAddOverlay: item.kind !== "audio" ? onAddOverlay : undefined, onEditTags, onMenu }) : undefined}
      onContextMenu={ready && onMenu ? (e) => { if ((e.target as Element).closest("button, a, summary")) return; e.preventDefault(); endPress(); onSelect(item.id); onMenu(item.id, new DOMRect(e.clientX, e.clientY, 1, 1)); } : undefined}
      onPointerDown={ready && onMenu ? (e) => {
        touched.current = e.pointerType === "touch";
        if (e.pointerType !== "touch" || (e.target as Element).closest("button, a, summary")) return;
        endPress();
        const el = e.currentTarget, x = e.clientX, y = e.clientY;
        press.current = { x, y, timer: window.setTimeout(() => { press.current = null; onSelect(item.id); const r = el.getBoundingClientRect(); onMenu(item.id, new DOMRect(r.left + 16, r.top + r.height / 2, 1, 1)); }, LONG_PRESS_MS) };
      } : undefined}
      onPointerMove={(e) => { const p = press.current; if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) endPress(); }}
      onPointerUp={endPress}
      onPointerCancel={endPress}
      onPointerEnter={ready && fileOf ? () => { void fileOf(item.id).then((f) => { dragFile.current = f; }).catch(() => undefined); } : undefined}
      onDragStart={(e) => { e.dataTransfer.setData(BIN_DRAG_TYPE, item.id); if (item.kind === "audio") e.dataTransfer.setData(BIN_DRAG_SOUND, "1"); dragOut(e.dataTransfer, dragFile.current); e.dataTransfer.effectAllowed = "copy"; }}
    >
      <span className="bin-thumb" aria-hidden="true">
        {item.poster ? <img src={item.poster} alt="" draggable={false} /> : <Icon name={offline ? "warn" : iconForKind(item.kind)} size={24} />}
        {duration && <span className="bin-dur">{duration}</span>}
      </span>
      <span className="bin-text">
        <strong title={item.name}>{breakable(item.name)}</strong>
        {item.status === "probing" && <span role="status">{t("media.reading")}</span>}
        {!!item.keeping && <span className="bin-keeping" data-testid="bin-keeping">{t("media.keeping", { percent: Math.round(item.keeping * 100) })}</span>}
        {ready && item.kind === "video" && <ProxyLine id={item.id} selected={selected} compact={compact} />}
        {ready && (
          <span className="bin-line">
            {onTimeline && <span className="bin-on-timeline" data-testid="bin-on-timeline" title={`${t("media.onTimeline")}${uses > 1 ? ` ×${uses}` : ""}`}><Icon name="check" size={12} aria-hidden="true" /><span className="bin-on-label">{t("media.onTimeline")}{uses > 1 ? ` ×${uses}` : ""}</span></span>}
            <span className="bin-meta" title={tooltip}>{meta}</span>
          </span>
        )}
        {tags.length > 0 && <span className="bin-tags" data-testid="bin-tags" title={tags.map((x) => `#${x}`).join(" ")}>{tags.map((x) => `#${x}`).join(" ")}</span>}
        {offline && <span role="alert" data-testid={needsPermission ? "bin-needs-permission" : undefined}>{t(needsPermission ? "media.permission.card" : offlineReason(item.uri) === "reopen" ? "media.offline.missing" : "media.offline")}</span>}
        {item.status === "unsupported" && (
          <span role="alert" className="bin-error" data-testid="bin-error">
            <span className="bin-error-text">{item.message}</span>
            {item.details && (
              <details className="bin-error-details">
                <summary>{t("media.err.details")}</summary>
                <span>{[item.details, t("media.err.works")].join(" ")}</span>
              </details>
            )}
            {importFailure(item.id) && (
              <span className="bin-report" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                <SendReport compact testId="bin-report" build={(caps) => { const f = importFailure(item.id); return f ? buildCrashReport(f, caps) : null; }} />
              </span>
            )}
          </span>
        )}
        {needsPermission && onAllow && <button className="bin-link" onClick={onAllow} data-testid="bin-allow">{t("media.permission.allow")}</button>}
        {offline && !needsPermission && offlineReason(item.uri) !== "reopen" && <button className="bin-link" onClick={() => onRelink(item.id)} aria-label={t("media.relinkNamed", { name: item.name })} data-testid="bin-relink">{t("media.relink")}</button>}
      </span>
      {onEditTags && <button className="bin-act bin-tag-btn" aria-label={t("media.tags.edit", { name: item.name })} title={t("media.tags.editShort")} tabIndex={-1} onClick={() => onEditTags(item.id)} data-testid="bin-tag-edit"><Icon name="tag" size={20} /><span className="sr-only">{t("media.tags.editShort")}</span></button>}
      {ready && onAddOverlay && item.kind !== "audio" && !onTimeline && <button className="bin-act bin-tag-btn bin-overlay-btn" aria-label={t("media.addOverlay", { name: item.name })} title={t("media.addOverlayShort")} tabIndex={-1} onClick={() => onAddOverlay(item.id)} data-testid="bin-add-overlay"><Icon name="overlay" size={20} /></button>}
      {ready && onMenu && <button className="icon-btn bin-act bin-menu-btn" aria-label={t("media.menu", { name: item.name })} title={t("media.menuShort")} aria-haspopup="menu" tabIndex={-1} data-testid="bin-menu-btn" onClick={(e) => { e.stopPropagation(); onSelect(item.id); onMenu(item.id, e.currentTarget.getBoundingClientRect()); }}><Icon name="more" size={20} /></button>}
      {ready && <button className="icon-btn bin-act" aria-label={t("media.add", { name: item.name })} title={t("media.addShort")} tabIndex={-1} onClick={() => onAdd(item.id)}><Icon name="plus" size={20} /></button>}
      {item.status === "unsupported" && <button className="icon-btn bin-act" aria-label={t("media.dismiss", { name: item.name })} onClick={() => onRemove(item.id)}><Icon name="close" size={20} /></button>}
    </li>
  );
}

const ROW = 62; // card (56) + gap (6): fixed in the windowed list
const WINDOW_FROM = 100; // longer lists render only the rows in view

/** Long lists (a 10k-item bin): only the rows near the viewport exist in the DOM; the panel body scrolls. */
function Windowed({ items, render }: { items: BinItem[]; render: (i: BinItem) => React.ReactNode }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<[number, number]>([0, 30]);
  useEffect(() => {
    const el = box.current;
    const scroller = el?.closest<HTMLElement>(".panel-body");
    if (!el || !scroller) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      setRange((old) => { const r = windowRange(scroller.scrollTop, scroller.clientHeight, top, ROW, items.length); return r[0] === old[0] && r[1] === old[1] ? old : r; });
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    scroller.addEventListener("scroll", queue, { passive: true });
    const ro = new ResizeObserver(queue);
    ro.observe(scroller);
    return () => { scroller.removeEventListener("scroll", queue); ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [items.length]);
  return (
    <div ref={box} className="bin-virtual" style={{ blockSize: items.length * ROW }}>
      <ul className="bin-list bin-fixed" aria-label={t("media.list")} style={{ transform: `translateY(${range[0] * ROW}px)` }}>
        {items.slice(range[0], range[1]).map(render)}
      </ul>
    </div>
  );
}

const SORTS: BinSort[] = ["added", "newest", "name", "duration"];
const KINDS: BinFilter["kind"][] = ["all", "video", "audio", "image"];

/** Tags of one media item: chips with a remove button, and a field to add one (Enter). Each change is one undoable edit. */
function TagsDialog({ item, tags, onTags, onClose }: { item: BinItem; tags: readonly string[]; onTags: Props["onTags"]; onClose(): void }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const add = () => { const next = withTag(tags, text); if (next !== tags) onTags(item.id, next); setText(""); };
  return (
    <Modal title={t("media.tags.title", { name: item.name })} titleId="tags-title" testId="tags-dialog" onClose={onClose}>
      <ul className="tag-chips" aria-label={t("media.tags.list")}>
        {tags.length === 0 && <li className="export-note">{t("media.tags.none")}</li>}
        {tags.map((x) => (
          <li key={x}><span>{x}</span><button className="icon-btn" aria-label={t("media.tags.remove", { tag: x })} onClick={() => onTags(item.id, withoutTag(tags, x))} data-testid="tag-remove"><Icon name="close" size={16} /></button></li>
        ))}
      </ul>
      <form className="versions-save" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label>{t("media.tags.add")}
          <input dir="auto" value={text} maxLength={40} onChange={(e) => setText(e.target.value)} data-testid="tag-input" />
        </label>
        <button type="submit" className="export-go" disabled={!text.trim()} data-testid="tag-add">{t("media.tags.addButton")}</button>
      </form>
    </Modal>
  );
}


/**
 * Filter and sort as a compact popover anchored to its button (UX r15 D2, customer: "ten times worse"): a menu surface that floats over the cards instead of an inline
 * panel that pushes them down. Rows are 32 px with a mouse, 44 px on touch. It stays open while the controls are used; Escape, a tap outside or the button closes it.
 * Portaled to the page, so no scroll container of the library clips it; it is placed under the button (above it when there is no room) and kept inside the viewport.
 */
function FilterPop({ anchor, label, onClose, children }: { anchor: RefObject<HTMLElement | null>; label: string; onClose(): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current, a = anchor.current?.getBoundingClientRect();
    if (!el || !a) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    const below = a.bottom + 4;
    setPos({ left: Math.max(8, Math.min(a.right - w, vw - w - 8)), top: below + h <= vh - 8 ? below : Math.max(8, a.top - h - 4) });
  }, [anchor]);
  useEffect(() => { box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const away = (e: Event) => { const n = e.target as Node; if (!box.current?.contains(n) && !anchor.current?.contains(n)) onClose(); };
    const key = (e: KeyboardEvent) => { const n = e.target as Node; if (e.key === "Escape" && (box.current?.contains(n) || anchor.current?.contains(n))) { e.stopPropagation(); onClose(); anchor.current?.focus({ preventScroll: true }); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key, true); };
  }, [anchor, onClose]);
  return createPortal(
    <div ref={box} id="bin-filter-panel" className="bin-filters" role="group" aria-label={label} data-testid="bin-filter-panel" style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0 }}>{children}</div>,
    document.body,
  );
}

/**
 * The lighter editing copy of one video (docs/features/proxies.md): "Making a lighter copy for smooth editing… 34%" while it is made (quiet, no modal),
 * and the switch "Make a lighter copy for editing" (shown once the item has a proxy, work, or a choice, and on the selected card).
 */
function ProxyLine({ id, selected, compact }: { id: string; selected: boolean; compact?: boolean }) {
  const { t } = useI18n();
  const p = proxyItem(useProxyStatus(), id);
  if (!p) return null;
  const active = p.state === "queued" || p.state === "building" || p.state === "waiting";
  const on = p.mode === "on" || (p.mode === "auto" && (p.reason === "resolution" || p.reason === "decode-cost") && p.state !== "unsupported");
  const stopped = p.state === "failed" && on; // W3-1: a build that stopped says so and offers Retry (it also retries by itself a few times)
  // M5 FU-13b: a grid card (tablet, laptop) keeps only what is happening (progress, a stopped build); the switch lives in the clip's Details (ProxyRow).
  const showSwitch = compact ? active : selected || active || p.mode !== "auto" || p.state === "ready" || stopped;
  const inUse = p.source === "proxy";
  const tip = `${t(inUse ? "media.proxy.inUse" : "media.proxy.toggle")}. ${t("media.proxy.toggleHint")}`; // starts with the label, which a narrow card may end in an ellipsis
  return (
    <>
      {p.state === "unsupported" && on && <span className="bin-proxy">{t("media.proxy.unsupported")}</span>}
      {stopped && (
        <span className="bin-proxy bin-proxy-stopped" role="status" data-testid="bin-proxy-stopped">
          {t(p.retrying ? "media.proxy.stoppedRetrying" : "media.proxy.stopped", { percent: percent(p.progress).replace("%", "") })}
          {!p.retrying && (
            <button type="button" className="bin-link bin-proxy-retry" data-testid="bin-proxy-retry" onClick={(e) => { e.stopPropagation(); retryProxy(id); }}>
              {t("media.proxy.retry")}
            </button>
          )}
        </span>
      )}
      {/* M2.1-UX-22: ONE row whatever the state: the switch, and while the copy is made its progress in the label's place, so the card never changes height as it runs and finishes. */}
      {(showSwitch || active) && (
        <span className="bin-proxy-row" data-testid="bin-proxy-row">
          <button
            type="button" role="switch" aria-checked={on} aria-label={t("media.proxy.toggle")} className="bin-link bin-proxy-switch" data-testid="bin-proxy-switch" data-source={p.source}
            title={tip}
            onClick={(e) => { e.stopPropagation(); setProxyMode(id, on ? "off" : "on"); }}
          >
            <span className="bin-proxy-knob" aria-hidden="true" />{!active && <span aria-hidden="true">{t("media.proxy.toggle")}</span>}
          </button>
          {active && <span className="bin-proxy" role="status" data-testid="bin-proxy-progress" title={t("media.proxy.making", { percent: percent(p.progress).replace("%", "") })}>{t("media.proxy.making", { percent: percent(p.progress).replace("%", "") })}</span>}
        </span>
      )}
    </>
  );
}

/** The tile menu's Preview (M2.1-UX-20): the source file played (or shown) on its own, in a dialog, without touching the timeline. */
function PreviewDialog({ item, load, onClose }: { item: BinItem; load: (id: string) => Promise<File | null>; onClose(): void }) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null | undefined>(undefined); // undefined: loading, null: the file is not available
  useEffect(() => {
    let live = true, made: string | null = null;
    void load(item.id).then((f) => { if (!live) return; made = f ? URL.createObjectURL(f) : null; setUrl(made); }, () => live && setUrl(null));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [item.id, load]);
  return (
    <Modal title={item.name} titleId="bin-preview-title" testId="bin-preview" onClose={onClose}>
      <div className="bin-preview">
        {url === undefined ? <p className="bin-count">{t("media.preview.loading")}</p>
          : url === null ? <p className="bin-count">{t("media.preview.missing")}</p>
          : item.kind === "image" ? <img src={url} alt={item.name} />
          : item.kind === "audio" ? <audio src={url} controls autoPlay data-testid="bin-preview-media" />
          : <video src={url} controls autoPlay playsInline data-testid="bin-preview-media" />}
      </div>
    </Modal>
  );
}

/** "Lighter copies for editing: 120 MB" with "Clear lighter copies": shown once proxies take space on this device. */
function ProxyStorageLine() {
  const { t } = useI18n();
  const s = useProxyStatus();
  const [note, setNote] = useState("");
  if (!s || (s.bytes === 0 && !note)) return null;
  return (
    <div className="bin-storage" data-testid="bin-proxy-storage">
      {s.bytes > 0 && <span>{t("media.proxy.used", { used: formatBytes(s.bytes) })}</span>}
      {s.bytes > 0 && <button className="bin-link" onClick={() => { clearProxies(); setNote(t("media.proxy.cleared")); }} data-testid="bin-clear-proxies">{t("media.proxy.clear")}</button>}
      {note && <span role="status">{note}</span>}
    </div>
  );
}

/** "1.2 GB of 2 GB kept on this device" with "Remove unused media copies": shown only once a copy is kept. Fails soft: no storage, no line. */
function StorageLine({ refresh }: { refresh: string }) {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const [use, setUse] = useState<KeptUse | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!keptSupported()) return;
    let alive = true;
    void keptUse().then((u) => alive && setUse(u)).catch(() => undefined);
    return () => { alive = false; };
  }, [refresh]);
  if (!use || use.count === 0) return null;
  const free = async () => {
    const inUse = new Set((project?.media ?? []).flatMap((m) => { const k = keptKey(m.uri); return k ? [k] : []; }));
    const list = await (await getRegistry()).list();
    const current = getKeptOwner();
    const ids = new Set(list.map((e) => e.id));
    const rest = list.filter((e) => e.id !== current);
    const others = { keys: new Set(rest.flatMap((e) => e.kept ?? [])), unknown: rest.some((e) => !e.kept) };
    const freed = await freeUnused(inUse, ids, current, others).catch(() => 0);
    setNote(freed > 0 ? t("media.storage.freed", { size: formatBytes(freed) }) : t("media.storage.nothing"));
    setUse(await keptUse());
  };
  return (
    <div className="bin-storage" data-testid="bin-storage">
      <span>{t("media.storage.used", { used: formatBytes(use.used), limit: formatBytes(use.limit) })}{use.persisted ? ` · ${t("media.storage.persisted")}` : ""}</span>
      <button className="bin-link" onClick={() => void free()} data-testid="bin-free-copies">{t("media.storage.free")}</button>
      {note && <span role="status">{note}</span>}
    </div>
  );
}

/** Media tool panel body: the big empty-state target, then the list of imported media with "+" to add each to the timeline. */
export function MediaBin({ items, query, meta, onTags, onImport, onAdd, onAddOverlay, onRemove, onRelink, onAllow, onRelinkAll, onPreview, onDelete }: Props) {
  const { t } = useI18n();
  // M3 B-04 (BD-2): after an import from this panel, focus goes to the first new card once it is ready (the empty-state button that had focus is gone,
  // so focus fell to the next control, "Collapse Media"). Only when focus was lost or is still in this panel: a user who moved on keeps their place.
  const importedFrom = useRef<Set<string> | null>(null);
  const picker = useImportPicker(onImport);
  const field = picker.field;
  const open = () => { importedFrom.current = new Set(items.map((i) => i.id)); picker.open(); }; // set when this panel's Import opens the picker (a drop elsewhere does not move focus)
  const [binRoot, setBinRoot] = useState<HTMLDivElement | null>(null);
  useSheetClearance(binRoot); // W3-6: the phone sheet's scroll area clears the bottom tab bar
  const project = useProjectStore((s) => s.project);
  /** Media already placed on a timeline: its card offers no "+" (adding it again only duplicates the clip). */
  const uses = useMemo(() => {
    // How many times each media is used: its picture clips (the sound that came with a video is not a second use); a sound-only media counts its audio clips.
    const video = new Map<string, number>();
    const audio = new Map<string, number>();
    for (const q of project?.sequences ?? []) for (const tr of q.tracks) for (const c of tr.clips) { const m = tr.kind === "video" ? video : audio; m.set(c.media, (m.get(c.media) ?? 0) + 1); }
    const m = new Map(audio);
    for (const [id, n] of video) m.set(id, n);
    return m;
  }, [project]);
  // M5 B0-10: a phone opens the bin as a list (one file per row: the whole name, the + beside the picture, never on it); the 2-up grid cut names and put
  // two 44 px buttons on each poster. A choice made with the toggle is kept, on any screen.
  const [viewPref, setViewState] = useState<"list" | "grid">(() => { try { const v = localStorage.getItem("overcut.binView"); return v === "list" || v === "grid" ? v : narrowScreen() ? "list" : "grid"; } catch { return "grid"; } });
  const setView = (v: "list" | "grid") => { setViewState(v); try { localStorage.setItem("overcut.binView", v); } catch { /* private mode: the choice just is not remembered */ } };
  const [filter, setFilter] = useState<BinFilter>(DEFAULT_FILTER);
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null); // the card last tapped: the one the "+" next to it will add
  const [filterOpen, setFilterOpen] = useState(false);
  const filterBtn = useRef<HTMLButtonElement>(null);
  // M2.1-UX-33 (BR-5): in the phone sheet the search field folds into an icon on this row (media.css), so the first row of tiles shows without a scroll.
  // The icon opens the panel's own search field and focuses it; the field folds away again when it is left empty.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchField = () => binRoot?.closest(".library")?.querySelector<HTMLInputElement>(".search input") ?? null;
  useEffect(() => {
    const input = searchField();
    if (!searchOpen || !input) return;
    input.focus({ preventScroll: true });
    const leave = () => { if (!input.value) setSearchOpen(false); };
    input.addEventListener("blur", leave);
    return () => input.removeEventListener("blur", leave);
  }, [searchOpen, binRoot]);
  const tagList = allTags(meta);
  const activeTag = tagList.some((x) => x.toLowerCase() === filter.tag.toLowerCase()) ? filter.tag : ""; // a tag nobody uses any more stops filtering
  const shown = viewBin(items, meta, { ...filter, tag: activeTag, query });
  const filtersOn = filter.kind !== DEFAULT_FILTER.kind || activeTag !== "" || filter.sort !== DEFAULT_FILTER.sort; // shown on the toggle, so a hidden filter is not forgotten
  const editItem = editing ? items.find((i) => i.id === editing) : undefined;
  // Roving tabindex: the bin's cards are ONE tab stop (the card last focused, else the first ready one); arrows move between them.
  const [rove, setRove] = useState<string | null>(null);
  useEffect(() => {
    const before = importedFrom.current;
    if (!before) return;
    const fresh = items.find((i) => !before.has(i.id) && i.status === "ready");
    if (!fresh) return;
    importedFrom.current = null;
    const a = document.activeElement;
    const panel = binRoot?.closest("section") ?? binRoot;
    if (a && a !== document.body && !panel?.contains(a)) return;
    setRove(fresh.id);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-bin-id="${CSS.escape(fresh.id)}"]`)?.focus());
  }, [items, binRoot]);
  // T2-03: the timeline's Insert / Overwrite / Replace read which card is picked and whether a video has sound (the project does not know that).
  useEffect(() => { setBinState(items.map((i) => ({ id: i.id, ready: i.status === "ready", hasAudio: i.kind === "audio" || !!i.hasAudio })), selected); }, [items, selected]);
  const [menu, setMenu] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const openMenu = (id: string, anchor: DOMRect) => setMenu({ id, anchor });
  const selection = useProjectStore((s) => s.selection);
  const menuItem = menu ? items.find((i) => i.id === menu.id && i.status === "ready") : undefined;
  const menuRows: MenuItem[] = menuItem ? [
    { id: "add", label: t("media.addShort"), testid: "bin-menu-add", onSelect: () => onAdd(menuItem.id) },
    { id: "insert", label: t("timeline.insertAtPlayhead"), testid: "bin-menu-insert", onSelect: () => send({ c: "place", mode: "insert", media: menuItem.id }) },
    { id: "overwrite", label: t("timeline.overwriteAtPlayhead"), testid: "bin-menu-overwrite", onSelect: () => send({ c: "place", mode: "overwrite", media: menuItem.id }) },
    { id: "replace", label: t("timeline.replaceSelected"), testid: "bin-menu-replace", disabled: selection.size === 0, reason: selection.size === 0 ? t("timeline.why.select") : undefined, onSelect: () => send({ c: "replace", media: menuItem.id }) },
    ...(onAddOverlay && menuItem.kind !== "audio" ? [{ id: "overlay", label: t("media.addOverlayShort"), testid: "bin-menu-overlay", onSelect: () => onAddOverlay(menuItem.id) }] : []),
    ...(meta.has(menuItem.id) ? [{ id: "tags", label: t("media.tags.editShort"), testid: "bin-menu-tags", onSelect: () => setEditing(menuItem.id) }] : []),
    ...(onPreview ? [{ id: "preview", label: t("media.preview"), testid: "bin-menu-preview", onSelect: () => setPreviewing(menuItem.id) }] : []),
    ...(onDelete ? [{ id: "remove", label: t("media.remove"), testid: "bin-menu-remove", disabled: uses.has(menuItem.id), reason: uses.has(menuItem.id) ? t("media.remove.used") : undefined, onSelect: () => onDelete(menuItem.id) }] : []),
  ] : [];
  const previewItem = previewing ? items.find((i) => i.id === previewing && i.status === "ready") : undefined;
  const stopId = (shown.some((i) => i.id === rove && i.status === "ready") ? rove : shown.find((i) => i.status === "ready")?.id) ?? null;
  const card = (i: BinItem) => <Card key={i.id} compact={view === "grid"} item={i} stop={stopId === i.id} tags={meta.get(i.id)?.tags ?? []} onTimeline={uses.has(i.id)} uses={uses.get(i.id) ?? 0} selected={selected === i.id} onSelect={(id) => { setSelected(id); setRove(id); }} onAdd={onAdd} onAddOverlay={onAddOverlay} onRemove={onRemove} onRelink={onRelink} onAllow={onAllow} onEditTags={meta.has(i.id) ? setEditing : undefined} onMenu={openMenu} fileOf={onPreview} />;
  const pending = shown.filter((i) => !meta.has(i.id));
  const settled = shown.filter((i) => meta.has(i.id));
  const long = settled.length > WINDOW_FROM; // a long bin is the windowed list (only the rows in view exist in the DOM); posters in a grid would all be rendered
  const view = long ? "list" : viewPref;
  if (items.length === 0) {
    return (
      <>
        {field}
        <button className="dropzone dropzone-big" onClick={open} data-testid="import-empty">
          <span className="drop-icon"><Icon name="upload" size={30} /></span>
          <strong>{t("media.import")}</strong>
          <span>{t(isTouchScreen() ? "media.importHint.touch" : "media.importHint")}</span>
          <span className="drop-formats" aria-label={t("media.formats")}>{IMPORT_FORMATS.map((f) => <span key={f}>{f}</span>)}</span>
        </button>
      </>
    );
  }
  return (
    <div className="bin" data-view={view} data-search={searchOpen || !!query || undefined} ref={setBinRoot}>
      {field}
      {/* Import and Filter and sort share one row, so the media starts higher in the panel */}
      <div className="bin-bar">
      <button className="primary bin-import" onClick={open} title={t("media.import")} data-testid="import-more" data-guide="media-import"><Icon name="plus" size={20} /><span className="bin-import-long">{t("media.import")}</span><span className="bin-import-short" aria-hidden="true">{t("media.importShort")}</span></button>
      {onAllow && items.some((i) => i.needsPermission) && (
        <button className="bin-filter-toggle bin-relink-all" onClick={onAllow} data-testid="allow-all"><Icon name="check" size={20} /><span>{t("media.permission.allow")}</span></button>
      )}
      {onRelinkAll && items.filter((i) => i.status === "offline" && !i.needsPermission && offlineReason(i.uri) !== "reopen").length >= 2 && (
        <button className="bin-filter-toggle bin-relink-all" onClick={onRelinkAll} data-testid="relink-all"><Icon name="upload" size={20} /><span>{t("media.relinkAll", { count: items.filter((i) => i.status === "offline" && !i.needsPermission && offlineReason(i.uri) !== "reopen").length })}</span></button>
      )}
      <button className="bin-view-btn bin-search-btn" aria-label={t("media.search")} title={t("media.search")} aria-expanded={searchOpen || !!query} onClick={() => { if (searchOpen && !query) setSearchOpen(false); else { setSearchOpen(true); searchField()?.focus({ preventScroll: true }); } }} data-testid="bin-search-toggle"><Icon name="search" size={20} /></button>
      <button
        ref={filterBtn}
        className="bin-filter-toggle"
        title={t("media.filterSort")}
        aria-expanded={filterOpen}
        aria-controls="bin-filter-panel"
        onClick={() => setFilterOpen((o) => !o)}
        data-testid="bin-filter-toggle"
      >
        <Icon name="filters" size={20} />
        <span>{t("media.filterSort")}</span>
        {filtersOn && <span className="bin-on" data-testid="bin-filter-on">{t("media.filterOn")}</span>}
      </button>
      {!long && <button className="bin-view-btn" aria-pressed={view === "list"} aria-label={t("media.view.list")} title={t("media.view.list")} onClick={() => setView(view === "list" ? "grid" : "list")} data-testid="bin-view-toggle"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" fill="currentColor" /><circle cx="4.5" cy="12" r="1" fill="currentColor" /><circle cx="4.5" cy="18" r="1" fill="currentColor" /></svg></button>}
      </div>
      {filterOpen && (
        <FilterPop anchor={filterBtn} label={t("media.filterSort")} onClose={() => setFilterOpen(false)}>
          <div className="bin-kinds">
            {KINDS.map((k) => <button key={k} className="bin-chip" aria-pressed={filter.kind === k} onClick={() => setFilter({ ...filter, kind: k })} data-testid={`bin-kind-${k}`}>{t(`media.kind.${k}`)}</button>)}
          </div>
          <div className="bin-selects">
            <label className="bin-select">{t("media.sort")}
              <select value={filter.sort} onChange={(e) => setFilter({ ...filter, sort: e.target.value as BinSort })} data-testid="bin-sort">
                {SORTS.map((s) => <option key={s} value={s}>{t(`media.sort.${s}`)}</option>)}
              </select>
            </label>
            {tagList.length > 0 && (
              <label className="bin-select">{t("media.tags.filter")}
                <select value={activeTag} onChange={(e) => setFilter({ ...filter, tag: e.target.value })} data-testid="bin-tag-filter">
                  <option value="">{t("media.tags.all")}</option>
                  {tagList.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
            )}
          </div>
        </FilterPop>
      )}
      <p className="bin-count" role="status" data-testid="bin-count" data-quiet={!query && !filtersOn}>{t("media.count", { shown: settled.length, total: meta.size })}</p>
      {shown.length === 0 ? <p className="bin-none">{query ? t("media.noMatch", { query }) : t("media.noFilterMatch")}</p> : (
        <>
          {/* A short bin is one list in `viewBin` order (FF-6: refused cards after the newest card); a long one keeps the cards being read or refused on top of the window. */}
          {long
            ? <>{pending.length > 0 && <ul className="bin-list" data-view={view} aria-label={t("media.list")}>{pending.map(card)}</ul>}<Windowed items={settled} render={card} /></>
            : <ul className="bin-list" data-view={view} aria-label={t("media.list")}>{shown.map(card)}</ul>}
        </>
      )}
      <ProxyStorageLine />
      <StorageLine refresh={items.map((i) => `${i.id}${i.keeping === undefined ? "" : "*"}`).join(",")} />
      {previewItem && onPreview && <PreviewDialog item={previewItem} load={onPreview} onClose={() => setPreviewing(null)} />}
      {menuItem && <ToolbarMenu name={t("timeline.binMenu.name")} anchor={menu!.anchor} onClose={() => setMenu(null)} testid="bin-menu" items={menuRows} portal />}
      {editItem && meta.has(editItem.id) && <TagsDialog item={editItem} tags={meta.get(editItem.id)!.tags} onTags={onTags} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** A file name that may break after "_", "-" and "." (a long name like beach_1080p.mp4 wraps at a separator, not in the middle of a word; r16 FIRST-12). The text stays the same: <wbr> adds no characters. */
function breakable(name: string) {
  const parts = name.split(/(?<=[_.-])/);
  return parts.map((p, i) => (i === 0 ? p : <span key={i}><wbr />{p}</span>));
}

/** A phone-width window (the phone profiles start under 720 px, `layout/profiles.ts`). */
function narrowScreen(): boolean {
  try { return typeof window !== "undefined" && window.innerWidth < 720; } catch { return false; }
}
