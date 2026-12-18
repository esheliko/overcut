import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { rememberFocus } from "../a11y/restoreFocus";
import { useBackClose } from "../layout/backStack";
import { useI18n } from "../i18n";
import { useProjectStore, useStore } from "../store/projectStore";
import { clipboardState, whyNot } from "./availability";
import { currentKeymap } from "./keymap";
import { buildScene } from "../timeline/scene";
import { ticksToFrame } from "../inspector/keyframeModel";
import { COMMAND_EVENT, loadRecent, pushRecent, saveRecent, searchCommands, searchPlaces, type Place } from "./palette";
import { chordLabel, type CommandDef } from "./registry";

const isApple = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** Command palette (M2-041): type to find any editing command, Enter runs it. Recently used commands come first. A full-width sheet on phones. */
export function Palette({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  useBackClose(true, onClose);
  const dlg = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [recent] = useState(loadRecent);
  const canUndo = useProjectStore((s) => s.canUndo), canRedo = useProjectStore((s) => s.canRedo), selected = useProjectStore((s) => s.selection.size);
  const avail = useMemo(() => ({ canUndo, canRedo, selected, copied: clipboardState.copied, range: clipboardState.range }), [canUndo, canRedo, selected]);
  const hits = useMemo(() => searchCommands(q, (id) => t(`cmd.${id}`), recent, undefined, (d) => whyNot(d, avail), (d) => (d.keywords ? t(d.keywords) : "")), [q, recent, t, avail]);
  // M5P-34: typing a clip, title or marker name lists it after the commands; picking it selects the clip and moves the playhead there.
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const places = useMemo(() => (q.trim() ? searchPlaces(q, buildScene(project)) : []), [q, project]);
  // A clip, title or marker with a WORD starting with what was typed comes before the commands ("city" also sits inside "velocity"); a command whose label starts with it keeps the lead.
  const needle = q.trim().toLowerCase();
  const wordStart = (name: string): boolean => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(needle.split(/\s+/)[0]!));
  const lead = places.length > 0 && places.some((p) => wordStart(p.name)) && !hits.some((d) => t(`cmd.${d.id}`).toLowerCase().startsWith(needle));
  const cmdAt = (i: number): number => (lead ? places.length + i : i), placeAt = (k: number): number => (lead ? k : hits.length + k);
  const total = hits.length + places.length;
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches; // no keyboard: the shortcut hints would be noise
  const apple = isApple();
  // Layout effect: the dialog is open (and focused) before the browser paints, so a key pressed right after the rows appear already reaches it.
  useLayoutEffect(() => {
    const d = dlg.current;
    const back = rememberFocus();
    if (d && !d.open) d.showModal();
    return () => { if (d?.open) d.close(); back(); };
  }, []);
  useEffect(() => { setAt(0); }, [q]);
  useEffect(() => { list.current?.children[at]?.scrollIntoView?.({ block: "nearest" }); }, [at]);

  const run = (d: CommandDef) => {
    if (whyNot(d, avail)) return; // a disabled row says why instead of doing nothing
    saveRecent(pushRecent(recent, d.id));
    onClose();
    // After the dialog has gone: the canvas runs what it owns and hands the rest to the timeline.
    setTimeout(() => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: d.command })), 0);
  };
  const go = (p: Place) => {
    onClose();
    const rate = store.getState().project?.sequences[0]?.frame_rate;
    if (p.clip) store.setSelection(new Set([p.clip]));
    if (rate) store.setPlayhead(Math.max(0, ticksToFrame(p.ticks, rate)));
  };
  const activePlace = places.findIndex((_, k) => placeAt(k) === at), activeCmd = hits.findIndex((_, i) => cmdAt(i) === at);
  const activeId = activePlace >= 0 ? `pal-place-${activePlace}` : activeCmd >= 0 ? `pal-${hits[activeCmd]!.id}` : undefined;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(total - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === "Home" && e.ctrlKey) { e.preventDefault(); setAt(0); }
    else if (e.key === "Enter") { e.preventDefault(); const k = lead ? at : at - hits.length, i = lead ? at - places.length : at; if (lead ? k >= 0 && k < places.length : k >= 0) { const p = places[k]; if (p) go(p); } else { const d = hits[i]; if (d) run(d); } }
    else if (e.key === "Tab") e.preventDefault(); // the input is the one tab stop of this modal: Tab never walks out to the page or the browser chrome (K-01)
  };
  const mark = (label: string) => {
    const needle = q.trim().toLowerCase(), i = needle ? label.toLowerCase().indexOf(needle) : -1;
    return i < 0 ? label : <>{label.slice(0, i)}<mark>{label.slice(i, i + needle.length)}</mark>{label.slice(i + needle.length)}</>;
  };
  const keyOf = (d: CommandDef) => { const k = (currentKeymap().get(d.id) ?? d.keys)[0]; return k ? chordLabel(k, apple) : ""; };

  const cmdRows = (
    <>
        {hits.map((d, i) => (
          <li key={d.id} id={`pal-${d.id}`} role="option" aria-selected={cmdAt(i) === at} aria-disabled={whyNot(d, avail) ? true : undefined} className={`${cmdAt(i) === at ? "palette-row on" : "palette-row"}${whyNot(d, avail) ? " off" : ""}`} data-testid={`pal-${d.id}`}
            onPointerMove={() => setAt(cmdAt(i))} onClick={() => run(d)}>
            <span className="palette-name">{mark(t(`cmd.${d.id}`))}</span>
            {whyNot(d, avail) ? <small className="palette-why">{t(whyNot(d, avail)!)}</small> : !touch && keyOf(d) && <kbd>{keyOf(d)}</kbd>}
          </li>
        ))}
    </>
  );
  const placeRows = (
    <>
        {places.map((p, k) => (
          <li key={`${p.kind}-${p.key}`} id={`pal-place-${k}`} role="option" aria-selected={placeAt(k) === at} className={placeAt(k) === at ? "palette-row on" : "palette-row"} data-testid={`pal-place-${k}`}
            onPointerMove={() => setAt(placeAt(k))} onClick={() => go(p)}>
            <span className="palette-name">{mark(p.name)}</span>
            <small className="palette-why">{t(`palette.kind.${p.kind}`)}</small>
          </li>
        ))}
    </>
  );

  return (
    <dialog ref={dlg} className="palette" aria-label={t("palette.title")} data-testid="palette" onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === dlg.current) onClose(); }}>
      <input dir="auto" className="palette-input" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={activeId} aria-autocomplete="list"
        autoFocus value={q} placeholder={t("palette.placeholder")} aria-label={t("palette.title")} data-testid="palette-input" onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} />
      <ul id="palette-list" ref={list} role="listbox" className="palette-list" aria-label={t("palette.results")}>
        {lead && placeRows}
        {cmdRows}
        {!lead && placeRows}
      </ul>
      {total === 0 && <p className="palette-empty" role="status">{t("palette.empty")}</p>}
    </dialog>
  );
}
