import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./guide.css";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { chordLabel } from "../commands/registry";
import { currentKeymap } from "../commands/keymap";
import { requestDetails } from "../layout/toolStrip";
import { TRIM_HINT_KEY } from "../layout/TrimHint";
import type { Source } from "../media/sources";
import { useProjectStore, useStore, type ProjectStore } from "../store/projectStore";
import { catalogNow } from "../effects/catalog";
import { newId } from "../media/plan";
import { loadSampleEdit } from "./sampleEdit";
import { dropNotice } from "../layout/notices";
import { GUIDE_KEY, SAMPLE_CLIP, SAMPLE_MUSIC, SAMPLE_PENDING_KEY, STEPS, facts, isEmptyProject, lengths, mayStart, musicClips, placeCard, stepDone, type Box, type StepId } from "./guideModel";

const read = (s: Storage | undefined, k: string): string | null => { try { return s?.getItem(k) ?? null; } catch { return null; } };
const write = (s: Storage | undefined, k: string, v: string | null): void => { try { if (v === null) s?.removeItem(k); else s?.setItem(k, v); } catch { /* private mode: the guide may come back, that is all */ } };
const local = (): Storage | undefined => { try { return localStorage; } catch { return undefined; } };
const session = (): Storage | undefined => { try { return sessionStorage; } catch { return undefined; } };

/** The projects home's "Try the sample": the next empty project that opens loads the sample (`Guide` picks it up). */
export const requestSample = (): void => write(session(), SAMPLE_PENDING_KEY, "1");

/** The built-in sample clip as a file, for "Try a sample" on the empty editor (BL-8). Rejects when it cannot be fetched (offline before first load). */
export const sampleClipFile = (name: string): Promise<File> => sampleFile(SAMPLE_CLIP, name, "video/mp4");

/** M5P-49: "Try the sample" (the empty editor and the projects home) opens a finished little edit made on the device (`sampleEdit.ts`). */
export function runSampleEdit(store: ProjectStore, onImport: (s: Source[]) => void | Promise<void>, t: (k: string, v?: Record<string, string | number>) => string): Promise<void> {
  return loadSampleEdit({
    project: () => store.getState().project,
    apply: (ops, label) => store.apply(ops, undefined, label),
    onImport,
    music: () => sampleFile(SAMPLE_MUSIC, t("guide.sample.musicName"), "audio/mp4"),
    catalog: catalogNow,
    words: {
      title: t("sample.edit.title"), end: t("sample.edit.end"), project: t("sample.edit.project"), label: t("sample.edit.label"),
      trackName: (n) => t("text.track", { n: String(n) }),
      shots: { beach: t("sample.shot.beach"), hills: t("sample.shot.hills"), city: t("sample.shot.city"), sunset: t("sample.shot.sunset") },
    },
    newId,
  }).then(() => dropNotice("fit-done")); // the music was fitted to the shots on import; the edit then set its length, so "Trimmed... Undo" would undo the wrong thing
}

async function sampleFile(path: string, name: string, type: string): Promise<File> {
  const r = await fetch(new URL(path, document.baseURI));
  if (!r.ok) throw new Error(String(r.status));
  return new File([await r.blob()], name, { type });
}

const visible = (el: Element | null): el is HTMLElement => {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(el).visibility !== "hidden";
};
const first = (sel: string): HTMLElement | null => [...document.querySelectorAll(sel)].find(visible) ?? null;
/** A tool button by its label, in the desktop rail or the phone's tool strip (both are the "Tools" navigation). */
const toolButton = (label: string): HTMLElement | null => [...document.querySelectorAll<HTMLElement>("nav.tools button")].find((b) => visible(b) && (b.textContent?.trim() === label || b.getAttribute("aria-label") === label)) ?? null;

/**
 * The 60-second guided first edit (M3 T1-10, UX-08): five small steps, each a card next to the real control it is about, never over it (a ring
 * marks the control). A step ends by itself when its action happened (or with Next); Skip (or Esc, or the close button) ends the guide for
 * good, and so does reaching Export. Keyboard focus moves to each step's card. It starts only in an empty project on a first run (`mayStart`).
 */
export function Guide({ ready, onImport }: { ready: boolean; onImport(s: Source[]): void | Promise<void> }) {
  const { t, locale } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const [step, setStep] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<Map<string, number>>(new Map());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const decided = useRef<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const id: StepId | null = step === null ? null : STEPS[step] ?? null;
  const stepRef = useRef(step);
  stepRef.current = step;

  // The guide's trim step is the first-trim tip: the trim hint (TrimHint) stays away while the guide runs. Skipped before that step, it is given back.
  const hintLent = useRef(false);
  const end = useCallback((how: "done" | "skipped") => {
    write(local(), GUIDE_KEY, how);
    if (hintLent.current && how === "skipped" && stepRef.current === 0) write(local(), TRIM_HINT_KEY, null);
    hintLent.current = false;
    setStep(null);
    announce(t(how === "done" ? "guide.say.done" : "guide.say.skipped"));
  }, [t]);
  const go = useCallback((n: number) => {
    if (n >= STEPS.length) { end("done"); return; }
    if (n === 0 && read(local(), TRIM_HINT_KEY) !== "1") { write(local(), TRIM_HINT_KEY, "1"); hintLent.current = true; }
    // Music and Text are global tools: on a phone the strip shows them only with nothing selected.
    if (STEPS[n] === "music" || STEPS[n] === "title") store.setSelection(new Set());
    setBaseline(lengths(store.getState().project));
    setFailed(false);
    setStep(n);
  }, [end, store]);

  const loadSample = useCallback(async (what: "clip" | "music") => {
    setBusy(true);
    setFailed(false);
    try {
      const file = what === "clip" ? await sampleFile(SAMPLE_CLIP, t("guide.sample.clipName"), "video/mp4") : await sampleFile(SAMPLE_MUSIC, t("guide.sample.musicName"), "audio/mp4");
      await onImport([{ file }]);
      if (what === "music") {
        const music = musicClips(store.getState().project).at(-1);
        if (music) { store.setSelection(new Set([music.id])); requestDetails({ tab: "audio" }); }
      }
    } catch {
      setFailed(true); // fail soft: the card says so, the person can import their own
    } finally {
      setBusy(false);
    }
  }, [onImport, store, t]);

  // Once per opened project: start the guide (first run, empty project) and load the sample the projects home asked for.
  useEffect(() => {
    if (!ready || !project || decided.current === project.id) return;
    decided.current = project.id;
    const empty = isEmptyProject(project);
    if (mayStart({ flag: read(local(), GUIDE_KEY), trimHintSeen: read(local(), TRIM_HINT_KEY) === "1", automated: navigator.webdriver === true, empty })) go(0);
    if (empty && read(session(), SAMPLE_PENDING_KEY)) { write(session(), SAMPLE_PENDING_KEY, null); setBusy(true); void runSampleEdit(store, onImport, t).catch(() => loadSample("clip")).finally(() => setBusy(false)); }
  }, [ready, project, go, loadSample, store, onImport, t]);

  // A step whose action happened moves on by itself.
  useEffect(() => {
    if (id && project && stepDone(id, facts(project, baseline))) go(step! + 1);
  }, [id, step, project, baseline, go]);


  const music = id === "music" && musicClips(project).length > 0;
  const target = useCallback((): HTMLElement | null => {
    switch (id) {
      case "start": return first('[data-guide="import"]') ?? first('[data-guide="media-import"]') ?? toolButton(t("tool.media.label"));
      case "trim": return first('[data-guide="timeline"]');
      case "music": return music ? first('[data-guide="volume"]') ?? first('[data-guide="timeline"]') : first('[data-guide="media-import"]') ?? toolButton(t("tool.media.label")) ?? first('[data-guide="timeline"]');
      case "title": return first('[data-guide="text"]') ?? toolButton(t("tool.text.label")) ?? first('[data-guide="timeline"]');
      case "export": return first('[data-guide="export"]');
      default: return null;
    }
  }, [id, music, t]);

  // Reaching Export ends the guide: the export dialog takes over.
  useEffect(() => {
    if (id !== "export") return;
    const on = (e: Event) => { if (e.target instanceof Element && e.target.closest('[data-guide="export"]')) end("done"); };
    document.addEventListener("click", on, true);
    return () => document.removeEventListener("click", on, true);
  }, [id, end]);

  // Where the card and the ring go: measured a few times a second while the guide is up (panels open, sheets move); state changes only on a move.
  const [pos, setPos] = useState<{ card: { x: number; y: number }; ring: Box | null } | null>(null);
  useLayoutEffect(() => {
    if (!id) { setPos(null); return; }
    let last = "";
    const place = () => {
      const el = target();
      const r = el?.getBoundingClientRect();
      const box: Box | null = r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
      const c = card.current;
      const size = { w: c?.offsetWidth ?? 380, h: c?.offsetHeight ?? 200 };
      const p = placeCard(box, size, { w: document.documentElement.clientWidth, h: innerHeight });
      const key = `${Math.round(p.x)},${Math.round(p.y)},${box ? [box.x, box.y, box.w, box.h].map(Math.round).join(",") : "-"}`;
      if (key !== last) { last = key; setPos({ card: p, ring: box }); }
    };
    place();
    const timer = setInterval(place, 250);
    addEventListener("resize", place);
    return () => { clearInterval(timer); removeEventListener("resize", place); };
  }, [id, target, busy, failed]);

  // Focus goes to each step's card once it is placed (a hidden card cannot take focus): keyboard users land on it; Esc skips from there.
  const focused = useRef<StepId | null>(null);
  const isPlaced = pos !== null;
  useEffect(() => {
    if (!id) { focused.current = null; return; }
    if (isPlaced && focused.current !== id) { focused.current = id; card.current?.focus({ preventScroll: true }); }
  }, [id, isPlaced]);

  if (!id || step === null) return null;
  const trimKey = currentKeymap().get("clip.trimEndToPlayhead")?.[0];
  const text = id === "trim" ? t("guide.trim.text", { key: trimKey ? chordLabel(trimKey) : "]" })
    : id === "music" ? t(music ? "guide.music.lower" : "guide.music.text")
    : t(`guide.${id}.text`);
  const action = id === "start" ? { label: t("guide.start.sample"), run: () => void loadSample("clip") }
    : id === "music" && !music ? { label: t("guide.music.sample"), run: () => void loadSample("music") }
    : null;
  const last = step === STEPS.length - 1;
  return (
    <>
      {pos?.ring && <div className="guide-ring" aria-hidden="true" data-testid="guide-ring" style={{ left: pos.ring.x - 4, top: pos.ring.y - 4, width: pos.ring.w + 8, height: pos.ring.h + 8 }} />}
      <div
        ref={card}
        className="guide-card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="guide-title"
        aria-describedby="guide-text"
        tabIndex={-1}
        data-testid="guide"
        data-step={id}
        style={pos ? { left: pos.card.x, top: pos.card.y } : { visibility: "hidden" }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end("skipped"); } }}
      >
        <div className="guide-head">
          <span className="guide-count">{t("guide.count", { n: (step + 1).toLocaleString(locale), total: STEPS.length.toLocaleString(locale) })}</span>
          <button type="button" className="icon-btn guide-close" aria-label={t("guide.skip")} title={t("guide.skip")} onClick={() => end("skipped")} data-testid="guide-close"><Icon name="close" size={18} /></button>
        </div>
        <h2 id="guide-title">{t(id === "music" && music ? "guide.music.lowerTitle" : `guide.${id}.title`)}</h2>
        <p id="guide-text">{text}</p>
        {failed && <p className="guide-failed" role="alert" data-testid="guide-failed">{t("guide.sample.failed")}</p>}
        <div className="guide-actions">
          <button type="button" className="guide-skip" onClick={() => end("skipped")} data-testid="guide-skip">{t("guide.skip")}</button>
          <span className="guide-grow" />
          {action && <button type="button" className="primary" disabled={busy || !ready} onClick={action.run} data-testid="guide-action">{busy ? t("guide.loading") : action.label}</button>}
          <button type="button" className={action ? "export-secondary" : "primary"} onClick={() => go(step + 1)} data-testid="guide-next">{t(last ? "guide.finish" : "guide.next")}</button>
        </div>
      </div>
    </>
  );
}
