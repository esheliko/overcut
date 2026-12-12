/**
 * The Captions tool's panel (M3 T1-02, `docs/features/captions.md`): one button turns the speech in the project into a subtitle track with
 * word timings, on this device (Whisper on ONNX Runtime; `Engine.speech`). Without an installed model it says so and opens AI models at that
 * model (`openModels`). Progress and Cancel while it runs; the new track is one undo step and its first cue opens in Details.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { modelBytes, modelStore, newId, openSpeech, setModelStore, SpeechError, urlModelStore, type SpeechPhase, type SpeechResult } from "@app/engine-client";
import { useI18n } from "../i18n";
import type { Source } from "../media/sources";
import { Icon } from "../icons";
import { useProjectStore, useStore } from "../store/projectStore";
import { announce } from "../a11y/announcer";
import { requestDetails } from "../layout/toolStrip";
import { modelManager, openModels } from "../models/manager";
import { captionTrackOps, speechMedia } from "./captionOps";
import "./captions.css";

type State =
  | { kind: "idle" }
  | { kind: "running"; phase: SpeechPhase; value: number }
  | { kind: "note"; message: string; tone: "info" | "error" };

/** Test hook (`?e2e`): point the app at a model folder served over HTTP and read the last result (smoke `captions.spec.ts`). */
interface CaptionsHook {
  useModelsAt(base: string): void;
  last: SpeechResult | null;
}
const hook: CaptionsHook | null =
  typeof window !== "undefined" && new URLSearchParams(location.search).has("e2e")
    ? { useModelsAt: (base) => setModelStore(urlModelStore(base)), last: null }
    : null;
if (hook) (window as unknown as { __overcutCaptions: CaptionsHook }).__overcutCaptions = hook;

export function AutoCaptions({ fileOf, onImport }: { fileOf(id: string): Promise<File | null>; onImport?(s: Source[]): void }): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const readOnly = useProjectStore((s) => s.readOnly);
  const [state, setState] = useState<State>({ kind: "idle" });
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  // R8 (audit 2): the one-time download is said before the tap, not after it. Rechecked whenever AI models changes something.
  const [download, setDownload] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const check = () =>
      void openSpeech()
        .then(async (speech) => {
          const model = speech.defaultModel();
          const ready = (await modelStore().status(model.id)) === "ready";
          if (live) setDownload(ready ? null : `${Math.round(modelBytes(model) / 1e6)}\u00a0MB`);
        })
        .catch(() => undefined);
    check();
    const off = modelManager.subscribe(check);
    return () => { live = false; off(); };
  }, []);
  // Keyboard focus survives the run: the button is disabled while it runs, so focus moves to Cancel, then back to the button when it ends
  // (unless something else took it, e.g. Details on the first cue).
  const runBtn = useRef<HTMLButtonElement>(null);
  const subsInput = useRef<HTMLInputElement>(null);
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const hadFocus = useRef(false);
  const lost = () => !document.activeElement || document.activeElement === document.body;
  useEffect(() => {
    if (state.kind === "running") {
      if (hadFocus.current || lost()) cancelBtn.current?.focus();
    } else if (hadFocus.current) {
      hadFocus.current = false;
      if (lost()) runBtn.current?.focus();
    }
  }, [state.kind]);

  const run = async () => {
    const p = store.getState().project;
    const seq = p?.sequences[0];
    if (!p || !seq) return setState({ kind: "note", message: t("captions.noProject"), tone: "info" });
    const abort = new AbortController();
    ctl.current = abort;
    try {
      const speech = await openSpeech();
      const model = speech.defaultModel();
      const models = modelStore();
      // Checked before "running" disables the button, so focus is still on it when AI models opens (and returns to it on close).
      if ((await models.status(model.id)) !== "ready") {
        // Straight to the download: AI models opens at this model; the note stays for when it is closed.
        setState({ kind: "note", message: t("captions.missing", { name: model.name, size: `${Math.round(modelBytes(model) / 1e6)} MB` }), tone: "info" });
        return openModels(model.id);
      }
      hadFocus.current = document.activeElement === runBtn.current;
      setState({ kind: "running", phase: "audio", value: 0 });
      const sources: Record<string, Blob> = {};
      for (const id of speechMedia(p)) {
        const f = await fileOf(id);
        if (!f) return setState({ kind: "note", message: t("captions.offline"), tone: "error" });
        sources[id] = f;
      }
      const result = await speech.transcribe({ projectJson: JSON.stringify(p), sequence: seq.id, sources }, model, models, {
        signal: abort.signal,
        onProgress: (phase, value) => setState({ kind: "running", phase, value }),
      });
      if (hook) hook.last = result;
      const now = store.getState().project;
      if (!now || result.cues.length === 0) return setState({ kind: "note", message: t("captions.none"), tone: "info" });
      const { ops, first, count } = captionTrackOps(now, result.cues, newId, (n) => t("captions.track", { n: String(n) }));
      await store.apply(ops, undefined, t("captions.undo"));
      const message = t("captions.done", { count });
      setState({ kind: "note", message, tone: "info" });
      announce(message);
      if (first) {
        store.setSelection(new Set([first]));
        requestDetails({ tab: "text" });
      }
    } catch (e) {
      const cancelled = e instanceof SpeechError && e.code === "cancelled";
      const missing = e instanceof SpeechError && e.code === "no_audio";
      setState({ kind: "note", message: cancelled ? t("captions.cancelled") : missing ? t("captions.none") : t("captions.failed", { why: e instanceof Error ? e.message : String(e) }), tone: cancelled || missing ? "info" : "error" });
    } finally {
      if (ctl.current === abort) ctl.current = null;
    }
  };

  const running = state.kind === "running";
  const pct = running ? String(Math.round(state.value * 100)) : "0";
  return (
    <div className="captions-tool" data-testid="captions-tool">
      <button ref={runBtn} type="button" className="captions-run" disabled={!project || readOnly || running} data-testid="captions-run" onClick={() => void run()}>
        <Icon name="captions" size={22} />
        <span>{t("captions.run")}</span>
      </button>
      <p className="captions-hint">{t("captions.hint")}</p>
      {onImport && (
        // BL-8 (B0-24): subtitles you already have (.srt, .vtt) come in as a subtitle track, the same importer as dropping the file.
        <>
          <button type="button" className="captions-import" disabled={!project || readOnly} data-testid="captions-import" onClick={() => subsInput.current?.click()}>
            <Icon name="upload" size={20} />
            <span>{t("captions.import")}</span>
          </button>
          <input ref={subsInput} type="file" accept=".srt,.vtt" multiple hidden data-testid="captions-import-input" onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length > 0) onImport(files.map((file) => ({ file })));
          }} />
        </>
      )}
      {download && state.kind === "idle" && (
        <p className="captions-hint" data-testid="captions-download">
          {t("captions.firstTime", { size: download })}
        </p>
      )}
      {running && (
        <div className="captions-progress" data-testid="captions-progress">
          <progress max={1} value={state.phase === "model" ? undefined : state.value} aria-label={t("captions.title")} />
          <span role="status">{t(`captions.phase.${state.phase}`, { pct })}</span>
          <button ref={cancelBtn} type="button" className="captions-cancel" data-testid="captions-cancel" onClick={() => ctl.current?.abort()}>
            {t("captions.cancel")}
          </button>
        </div>
      )}
      {state.kind === "note" && (
        <p className={`captions-note captions-note-${state.tone}`} role={state.tone === "error" ? "alert" : "status"} data-testid="captions-note">
          {state.message}
        </p>
      )}
    </div>
  );
}
