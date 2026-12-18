import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { speedTarget } from "../inspector/speedModel";
import { soundTarget } from "../inspector/audioModel";
import { sceneTargetOf } from "../timeline/smartCut";
import { beatEditTarget } from "../timeline/beatEdit";
import { useProjectStore, useStore } from "../store/projectStore";
import { requestDetails, stripMore, stripTools, type StripId, type StripTool } from "./toolStrip";
import { useBackClose } from "./backStack";
import "./strip.css";
import { setCropMode } from "../preview/cropMode";
import { selectedVideoClip } from "../inspector/Inspector";
import { attachOps, detachOps } from "../timeline/detach";
import { indicesOf, groupOps, ungroupOps } from "../timeline/edit";
import { buildScene, TICKS_PER_SECOND } from "../timeline/scene";
import { mainTrack } from "../timeline/ripple";
import type { Project } from "@app/engine-client";
import { canvasSummary } from "../canvas";
import { sequenceView } from "../PreviewPanel";

type Props = {
  /** The Media tool's sheet is open. */
  mediaOpen: boolean;
  /** The Edit (Details) sheet is open. */
  editOpen: boolean;
  /** Which Details tab the open sheet shows, so the button that opened it is the one highlighted (Edit, Speed or Crop). */
  editTab?: "video" | "speed" | "crop";
  onMedia(): void;
  /** The Text tool's sheet (M3 T1-03). */
  onText?(): void;
  /** The Text tool's sheet is open. */
  textOpen?: boolean;
  /** The Captions tool's sheet (M3 T1-02) and whether it is open. */
  onCaptions?(): void;
  captionsOpen?: boolean;
  /** The mixer's sheet (M3 AU-02). */
  onAudio?(): void;
  /** The mixer's sheet is open. */
  audioOpen?: boolean;
  /** M3 T2-05: the Voice-over sheet. */
  onRecord?(): void;
  recordOpen?: boolean;
  /** M4 UX-2: the Effects sheet (effects, transition, colour and looks). */
  onEffects?(): void;
  effectsOpen?: boolean;
  onEdit(): void;
  onCanvas(): void;
  /** Whether "add as overlay" can run (a project is open). */
  canOverlay: boolean;
};

const CANVAS: StripId = "canvas";
const send = (c: Command) => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: c }));

/** Set once the one-time "press and hold a clip to move it" line in More has been shown (FU-14). */
export const MORE_TIP_KEY = "overcut.hint.more";

/** The phone's bottom tool strip, CapCut style: icon above label, scrolls sideways, every target 44 px or more. With nothing selected it holds the global tools;
 *  with a clip selected it switches to that clip's tools and the first one steps back out (clears the selection). */
export function ToolStrip({ mediaOpen, editOpen, editTab = "video", onMedia, onText, textOpen = false, onCaptions, captionsOpen = false, onAudio, audioOpen = false, onRecord, recordOpen = false, onEffects, effectsOpen = false, onEdit, onCanvas, canOverlay }: Props) {
  const { t } = useI18n();
  const nav = useRef<HTMLElement>(null);
  useStripHeight(nav);
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  useScrollCue(nav, selection.size > 0);
  const linked = useMemo(() => {
    const seq = project?.sequences[0];
    return !!seq && seq.tracks.some((tr) => tr.clips.some((c) => selection.has(c.id) && c.link));
  }, [project, selection]);
  // T2-02: Detach for a selected video picture; Attach when the selection (or the one clip) has its picture or sound from the same file to join.
  const { detach, attach, group, grouped } = useMemo(() => {
    if (!project || selection.size === 0) return { detach: false, attach: false, group: false, grouped: false };
    const scene = buildScene(project);
    const sel = indicesOf(scene, selection);
    return { detach: detachOps(scene, project, sel, () => "x").ops.length > 0, attach: attachOps(scene, sel, "x").why === null,
      group: groupOps(scene, sel, "x").why === null, grouped: ungroupOps(scene, sel).length > 0 };
  }, [project, selection]);
  // B-01: Volume for one clip with sound (a sound, or a picture whose linked sound takes the edit). `audioAsk`: the open sheet was opened by Volume
  // (the shell only knows Video / Speed / Crop), so Volume is the highlighted button and Edit switches to the Video tab instead of closing the sheet.
  const sound = useMemo(() => selection.size > 0 && soundTarget(project, selection) != null, [project, selection]);
  const [audioAsk, setAudioAsk] = useState(false);
  if (audioAsk && !editOpen) setAudioAsk(false);
  const picture = useMemo(() => !!project?.sequences[0]?.tracks.some((tr) => (tr.kind === "video" || tr.kind === "text") && tr.clips.some((c) => selection.has(c.id))), [project, selection]);
  // EP-12: the player row's shape chip left the phone, so Canvas here names the canvas as the chip did ("Canvas: 9:16 · 1080 × 1920 · 30 fps...").
  const canvasName = useMemo(() => { const v = sequenceView(project); return t("canvas.open", { summary: canvasSummary(v.size, v.rate) }); }, [project, t]);
  const nameOf = (x: { id: StripId; label: string; short?: string }) => (x.id === CANVAS ? canvasName : x.id === "more" && selection.size === 0 ? t("strip.more.global") : x.short ? t(x.label) : undefined);
  const still = selection.size > 0 && (speedTarget(project, selection)?.still ?? false);
  const main = useMemo(() => { if (!project || selection.size === 0) return false; const sc = buildScene(project), m = mainTrack(sc); return indicesOf(sc, selection).some((i) => sc.clipTrack[i] === m); }, [project, selection]);
  const video = useMemo(() => sceneTargetOf(project, selection) !== null, [project, selection]); // M5 lane AQ
  const beatEdit = useMemo(() => selection.size > 0 && !("why" in beatEditTarget(project, selection)), [project, selection]); // AI-12
  const sel = { count: selection.size, linked, overlay: canOverlay, detach, attach, group, grouped, sound, picture, still, main, video, audible: sound, beatEdit };
  const tools = stripTools(sel);
  const more = stripMore(sel);
  // M5 B0-13: More opens the clip's other tools in a panel over the strip; a tool, a tap outside, Escape, Back or a new selection closes it.
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  if (moreOpen && more.length === 0) setMoreOpen(false);
  // M5A-1: Length swaps the strip for its own bar (CapCut's sub-bar): the timeline above stays in view, so the clip's ends can still be dragged.
  const [lengthOpen, setLengthOpen] = useState(false);
  if (lengthOpen && selection.size === 0) setLengthOpen(false);
  useEffect(() => { setMoreOpen(false); setLengthOpen(false); }, [selection]);
  const closeLength = useCallback(() => { setLengthOpen(false); requestAnimationFrame(() => nav.current?.querySelector<HTMLElement>('[data-testid="strip-length"]')?.focus({ preventScroll: true })); }, []);
  useBackClose(lengthOpen, closeLength);
  useBackClose(moreOpen, () => setMoreOpen(false));
  useEffect(() => {
    if (!moreOpen) return;
    const away = (e: PointerEvent) => { const el = e.target as Node; if (!moreRef.current?.contains(el) && !nav.current?.querySelector('[data-testid="strip-more"]')?.contains(el)) setMoreOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setMoreOpen(false); nav.current?.querySelector<HTMLElement>('[data-testid="strip-more"]')?.focus(); } };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    requestAnimationFrame(() => moreRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }));
    return () => { document.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", esc); };
  }, [moreOpen]);
  const act: Record<StripId, () => void> = {
    media: onMedia,
    text: () => onText?.(),
    captions: () => onCaptions?.(),
    audio: () => onAudio?.(),
    record: () => onRecord?.(),
    effects: () => { setAudioAsk(false); onEffects?.(); },
    // Edit always opens the Video tab (never whatever Speed or Crop left behind); tapping it again closes the sheet.
    edit: () => { setAudioAsk(false); setCropMode(null); if (editOpen && editTab === "video" && !audioAsk) onEdit(); else requestDetails({ tab: "video" }); },
    // Tapping Volume again closes the sheet, like Edit.
    volume: () => { if (editOpen && audioAsk) { setAudioAsk(false); onEdit(); } else { setAudioAsk(true); requestDetails({ tab: "audio" }); } },
    canvas: onCanvas,
    overlay: () => send({ c: "addMedia", overlay: true }),
    blank: () => send({ c: "blank" }),
    spaceBefore: () => send({ c: "blank", at: "before" }),
    spaceAfter: () => send({ c: "blank", at: "after" }),
    split: () => send({ c: "split" }),
    back: () => store.setSelection(new Set()),
    speed: () => { setAudioAsk(false); requestDetails({ tab: "speed" }); },
    // M5 B0-26: Crop opens the on-picture crop tool (the picture's handles crop it, a short Crop panel below), not the whole Edit panel.
    crop: () => { setAudioAsk(false); const c = selectedVideoClip(project, selection); if (c && !c.text) setCropMode(c.id); requestDetails({ tab: "video", focus: "crop" }); },
    duplicate: () => send({ c: "duplicate" }),
    delete: () => send({ c: "delete" }),
    detach: () => send({ c: "detachAudio" }),
    attach: () => send({ c: "attachAudio" }),
    group: () => send({ c: "group" }),
    ungroup: () => send({ c: "ungroup" }),
    // M5 B0-18: the strip's Keyframe opens the keyframe control (the Transform diamond with previous / next key) on the Edit sheet, at the clip;
    // the keyboard's Shift+D still adds an opacity key at once.
    keyframe: () => { setAudioAsk(false); setCropMode(null); requestDetails({ tab: "video", focus: "keyframe" }); },
    replace: () => send({ c: "replace" }),
    extend: () => send({ c: "extend" }),
    beats: () => send({ c: "beats", act: "detect" }),
    scenes: () => send({ c: "scenes" }),
    silence: () => send({ c: "silence" }),
    beatEdit: () => send({ c: "beatEdit" }),
    more: () => setMoreOpen((o) => !o),
    length: () => { send({ c: "length", reveal: true }); setLengthOpen(true); },
  };
  // FU-14: the first time More opens on a touch screen, one line says that a press and hold picks a clip up to move it (nobody finds that by guessing). Shown once, ever.
  const [tip, setTip] = useState(false);
  useEffect(() => {
    if (!moreOpen) { setTip(false); return; }
    try {
      if (localStorage.getItem(MORE_TIP_KEY) === "1" || typeof matchMedia !== "function" || !matchMedia("(pointer: coarse)").matches) return;
      localStorage.setItem(MORE_TIP_KEY, "1");
      setTip(true);
    } catch { /* no storage: never nag */ }
  }, [moreOpen]);
  const button = (x: StripTool, inMenu = false) => (
    <button key={x.id} className={x.compact ? "tool tool-back" : "tool"} data-testid={`strip-${x.id}`} role={inMenu ? "menuitem" : undefined}
      aria-pressed={inMenu ? undefined : x.id === "media" ? mediaOpen : x.id === "text" ? textOpen : x.id === "captions" ? captionsOpen : x.id === "audio" ? audioOpen : x.id === "record" ? recordOpen : x.id === "effects" ? effectsOpen : x.id === "edit" ? editOpen && editTab === "video" && !audioAsk : x.id === "volume" ? editOpen && audioAsk : x.id === "speed" ? editOpen && editTab === "speed" : x.id === "crop" ? editOpen && editTab === "crop" : undefined}
      aria-expanded={x.id === "more" ? moreOpen : undefined} aria-haspopup={x.id === "more" ? "menu" : undefined}
      disabled={x.id === "speed" && still} aria-label={nameOf(x)} title={x.compact ? t(x.label) : x.id === CANVAS ? t("canvas.hint") : undefined}
      onClick={() => { if (inMenu) setMoreOpen(false); act[x.id](); }}>
      <Icon name={x.icon} size={24} />
      <span>{t(x.short ?? x.label)}</span>
    </button>
  );
  // EP-6: a new set of tools starts at its first tool. The strip kept its old scroll when the selection came or went, so after a deselect Media,
  // Audio and Text were off-screen to the left (and the Back button after a select); people tapped the wrong tool.
  const mode = selection.size > 0 ? "clip" : "global";
  useLayoutEffect(() => { const el = nav.current; if (el) el.scrollLeft = 0; }, [mode]);
  return (
    <>
    <nav ref={nav} className={lengthOpen ? "tools tool-strip length-bar" : "tools tool-strip"} aria-label={t(lengthOpen ? "strip.length.label" : "tools.nav")} data-mode={lengthOpen ? "length" : selection.size > 0 ? "clip" : "global"} data-testid="tool-strip">
      {lengthOpen ? <LengthBar project={project} selection={selection} onDone={closeLength} /> : tools.map((x) => button(x))}
    </nav>
    {moreOpen && (
      <div ref={moreRef} className="strip-more" role="menu" aria-label={t(selection.size === 0 ? "strip.more.global" : "strip.more.label")} data-testid="strip-more-menu">
        {more.map((x) => button(x, true))}
        {tip && <p className="strip-more-tip" data-testid="strip-more-tip">{t("strip.more.tip")}</p>}
      </div>
    )}
    </>
  );
}

/** Seconds as the Length field shows them: one decimal, no trailing ".0" (8, 4.5). */
const secText = (s: number): string => String(Math.round(s * 10) / 10);

/**
 * M5 lane N (M5A-1): the phone's Length bar, in the strip's place: minus, the length in seconds (type a number), plus, Done, and one plain line saying
 * the clip's white ends drag too. Each step is one edit (one undo step) of the clip's end, like a dragged end; Back, Escape, Done or another selection
 * close it. Steps are half a second up to 10 s, then a second.
 */
function LengthBar({ project, selection, onDone }: { project: Project | null; selection: ReadonlySet<string>; onDone(): void }) {
  const { t } = useI18n();
  const secs = useMemo(() => {
    if (!project) return null;
    const scene = buildScene(project);
    const idx = indicesOf(scene, selection);
    const pick = idx.find((i) => scene.trackKind[scene.clipTrack[i]!] !== 1) ?? idx[0]; // the picture of a linked pair, else the one sound
    return pick === undefined ? null : scene.tDur[pick]! / TICKS_PER_SECOND;
  }, [project, selection]);
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null); // Enter applies and then blurs: the blur must not apply the same text a second time
  const setDraft = (d: string | null) => { draftRef.current = d; setDraftState(d); };
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onDone(); } };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onDone]);
  if (secs === null) return null;
  const step = secs > 10 ? 1 : 0.5;
  const apply = () => {
    const d = draftRef.current;
    setDraft(null);
    if (d === null) return;
    const n = Number(d.replace(",", ".").replace(/s(econds?)?$/i, "").trim());
    if (Number.isFinite(n) && n > 0 && Math.abs(n - secs) >= 0.05) send({ c: "length", seconds: n });
  };
  return (
    <div className="length-bar-row" data-testid="length-bar">
      <button type="button" className="tool length-step" data-testid="length-shorter" aria-label={t("length.shorter", { seconds: step })} onClick={() => send({ c: "length", by: -step })}>
        <Icon name="minus" size={24} /><span>{t("length.shorter.short")}</span>
      </button>
      <form className="length-field" onSubmit={(e) => { e.preventDefault(); apply(); (e.currentTarget.elements[0] as HTMLInputElement | undefined)?.blur(); }}>
        <label>
          <input data-testid="length-input" inputMode="decimal" enterKeyHint="done" autoComplete="off" aria-label={t("length.field")}
            value={draft ?? secText(secs)} onFocus={(e) => { setDraft(secText(secs)); e.currentTarget.select(); }} onChange={(e) => setDraft(e.target.value)} onBlur={apply} />
          <span aria-hidden="true">{t("length.unit")}</span>
        </label>
        <small data-testid="length-hint">{t("length.hint")}</small>
      </form>
      <button type="button" className="tool length-step" data-testid="length-longer" aria-label={t("length.longer", { seconds: step })} onClick={() => send({ c: "length", by: step })}>
        <Icon name="plus" size={24} /><span>{t("length.longer.short")}</span>
      </button>
      <button type="button" className="tool tool-back length-done" data-testid="length-done" onClick={onDone}>
        <Icon name="check" size={24} /><span>{t("length.done")}</span>
      </button>
    </div>
  );
}

/**
 * I-01: the phone rules that sit above the tool strip (Media sheet, its scrim, the room left above a sheet, notes) read `--strip-h`. It is the
 * strip's real height, measured here, not an assumed 68 px (it is 71.4 px at 390 px wide). Only a strip lying along the bottom sets it; the
 * desktop column and landscape rail leave the token default.
 */
function useStripHeight(ref: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const set = () => {
      const r = el.getBoundingClientRect();
      if (r.width > r.height && r.height > 0) root.style.setProperty("--strip-h", `${Math.ceil(r.height * 10) / 10}px`);
      else root.style.removeProperty("--strip-h");
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty("--strip-h"); };
  }, [ref]);
}

/**
 * B-07 / BP-7: when the strip is wider than the screen it says so. `data-more` on the strip holds "start" and / or "end" for the sides that have more
 * tools; the CSS fades that side and draws a chevron on the end (styles.css `.tool-strip[data-more]`). Re-measured on scroll, resize and a mode change.
 */
function useScrollCue(ref: { current: HTMLElement | null }, mode: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const set = () => {
      raf = 0;
      const max = el.scrollWidth - el.clientWidth;
      const at = Math.abs(el.scrollLeft); // negative in right-to-left
      const more = [max > 1 && at > 1 ? "start" : "", max > 1 && at < max - 1 ? "end" : ""].filter(Boolean).join(" ");
      if (more) el.dataset.more = more; else delete el.dataset.more;
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(set); };
    set();
    el.addEventListener("scroll", queue, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(queue) : undefined;
    ro?.observe(el);
    const mo = typeof MutationObserver === "function" ? new MutationObserver(queue) : undefined;
    mo?.observe(el, { childList: true }); // a tool that comes or goes (Detach, Group) changes the width, not the strip's box
    return () => { if (raf) cancelAnimationFrame(raf); el.removeEventListener("scroll", queue); ro?.disconnect(); mo?.disconnect(); };
  }, [ref, mode]);
}
