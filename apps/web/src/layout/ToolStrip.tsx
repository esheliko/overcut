import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { speedTarget } from "../inspector/speedModel";
import { soundTarget } from "../inspector/audioModel";
import { useProjectStore, useStore } from "../store/projectStore";
import { requestDetails, stripTools, type StripId } from "./toolStrip";
import { attachOps, detachOps } from "../timeline/detach";
import { indicesOf, groupOps, ungroupOps } from "../timeline/edit";
import { buildScene } from "../timeline/scene";
import { canvasSummary } from "../canvas";
import { sequenceView } from "../PreviewPanel";

type Props = {
  /** A tool sheet is open over the strip (phone, EP-12): the strip takes no focus. */
  covered?: boolean;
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

/** The phone's bottom tool strip, CapCut style: icon above label, scrolls sideways, every target 44 px or more. With nothing selected it holds the global tools;
 *  with a clip selected it switches to that clip's tools and the first one steps back out (clears the selection). */
export function ToolStrip({ covered = false, mediaOpen, editOpen, editTab = "video", onMedia, onText, textOpen = false, onCaptions, captionsOpen = false, onAudio, audioOpen = false, onRecord, recordOpen = false, onEffects, effectsOpen = false, onEdit, onCanvas, canOverlay }: Props) {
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
  const nameOf = (x: { id: StripId; label: string; short?: string }) => (x.id === CANVAS ? canvasName : x.short ? t(x.label) : undefined);
  const tools = stripTools({ count: selection.size, linked, overlay: canOverlay, detach, attach, group, grouped, sound, picture });
  const still = selection.size > 0 && (speedTarget(project, selection)?.still ?? false);
  const act: Record<StripId, () => void> = {
    media: onMedia,
    text: () => onText?.(),
    captions: () => onCaptions?.(),
    audio: () => onAudio?.(),
    record: () => onRecord?.(),
    effects: () => { setAudioAsk(false); onEffects?.(); },
    // Edit always opens the Video tab (never whatever Speed or Crop left behind); tapping it again closes the sheet.
    edit: () => { setAudioAsk(false); if (editOpen && editTab === "video" && !audioAsk) onEdit(); else requestDetails({ tab: "video" }); },
    // Tapping Volume again closes the sheet, like Edit.
    volume: () => { if (editOpen && audioAsk) { setAudioAsk(false); onEdit(); } else { setAudioAsk(true); requestDetails({ tab: "audio" }); } },
    canvas: onCanvas,
    overlay: () => send({ c: "addMedia", overlay: true }),
    split: () => send({ c: "split" }),
    back: () => store.setSelection(new Set()),
    speed: () => { setAudioAsk(false); requestDetails({ tab: "speed" }); },
    crop: () => { setAudioAsk(false); requestDetails({ tab: "video", focus: "crop" }); },
    duplicate: () => send({ c: "duplicate" }),
    delete: () => send({ c: "delete" }),
    detach: () => send({ c: "detachAudio" }),
    attach: () => send({ c: "attachAudio" }),
    group: () => send({ c: "group" }),
    ungroup: () => send({ c: "ungroup" }),
    keyframe: () => send({ c: "keyframe" }),
    replace: () => send({ c: "replace" }),
    extend: () => send({ c: "extend" }),
  };
  // EP-6: a new set of tools starts at its first tool. The strip kept its old scroll when the selection came or went, so after a deselect Media,
  // Audio and Text were off-screen to the left (and the Back button after a select); people tapped the wrong tool.
  const mode = selection.size > 0 ? "clip" : "global";
  useLayoutEffect(() => { const el = nav.current; if (el) el.scrollLeft = 0; }, [mode]);
  return (
    // EP-12: an open tool sheet lies over the strip, so the strip is inert: no focus can land on a button nobody sees (React used to hand focus
    // back to a strip button it re-ordered when a clip got selected, and the sheet closed under the person's finger, WCAG 2.4.11).
    <nav ref={nav} inert={covered || undefined} className="tools tool-strip" aria-label={t("tools.nav")} data-mode={selection.size > 0 ? "clip" : "global"} data-testid="tool-strip">
      {tools.map((x) => (
        <button key={x.id} className={x.compact ? "tool tool-back" : "tool"} data-testid={`strip-${x.id}`}
          aria-pressed={x.id === "media" ? mediaOpen : x.id === "text" ? textOpen : x.id === "captions" ? captionsOpen : x.id === "audio" ? audioOpen : x.id === "record" ? recordOpen : x.id === "effects" ? effectsOpen : x.id === "edit" ? editOpen && editTab === "video" && !audioAsk : x.id === "volume" ? editOpen && audioAsk : x.id === "speed" ? editOpen && editTab === "speed" : x.id === "crop" ? editOpen && editTab === "crop" : undefined}
          disabled={x.id === "speed" && still} aria-label={nameOf(x)} title={x.compact ? t(x.label) : x.id === CANVAS ? t("canvas.hint") : undefined} onClick={act[x.id]}>
          <Icon name={x.icon} size={24} />
          <span>{t(x.short ?? x.label)}</span>
        </button>
      ))}
    </nav>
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
