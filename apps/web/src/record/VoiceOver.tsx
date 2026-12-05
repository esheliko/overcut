/**
 * Voice-over (M3 T2-05, `docs/features/voice-over.md`): the panel of the Voice-over tool (desktop rail, phone strip) and the small pill that
 * keeps a take visible and stoppable when the panel is closed. Both are views of `controller.ts`.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useI18n } from "../i18n";
import { announce } from "../a11y/announcer";
import { Icon } from "../icons";
import { withKey } from "../commands/keymap";
import { allowMic, cancelRecording, pressRecord, recorder, setMonitor, stopRecording, type RecState } from "./controller";
import { formatElapsed, meterFill } from "./wav";
import "./record.css";

export { RECORD_EVENT, requestRecord } from "./events";

export const useRecorder = (): RecState => useSyncExternalStore(recorder.subscribe, recorder.get, recorder.get);

/** The live level bar (role meter: a screen reader can read it, it is not announced). */
function Level({ db }: { db: number }) {
  const { t } = useI18n();
  return (
    <div className="rec-level" role="meter" aria-label={t("record.level")} aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(db)} aria-valuetext={t("record.level.value", { db: Math.round(db) })} data-testid="record-level">
      <span style={{ transform: `scaleX(${meterFill(db)})` }} />
    </div>
  );
}

export function VoiceOverPanel() {
  const { t } = useI18n();
  const s = useRecorder();
  const main = useRef<HTMLButtonElement>(null);
  const cont = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // Focus follows the step: Continue on the explanation, Stop while recording, Record again after a take.
  useEffect(() => {
    // Each step starts at the top of the panel (a short phone sheet would otherwise keep the status line scrolled out of view).
    const body = root.current?.closest<HTMLElement>(".panel-body");
    if (body) body.scrollTop = 0;
    if (s.phase === "explain") cont.current?.focus({ preventScroll: true });
    else if (s.phase === "recording" || s.phase === "countIn") main.current?.focus({ preventScroll: true });
    else if (s.phase === "idle" && (!document.activeElement || document.activeElement === document.body)) main.current?.focus({ preventScroll: true }); // after a take or a refusal: Record again is one key away
  }, [s.phase]);
  const busy = s.phase === "opening" || s.phase === "saving";
  const on = s.phase === "recording";
  return (
    <div ref={root} className="rec-tool" data-testid="voiceover" data-phase={s.phase} data-take-ms={s.last ? Math.round(s.last.wallMs) : undefined}>
      {s.phase === "explain" ? (
        <div className="rec-explain" role="group" aria-labelledby="rec-explain-title" data-testid="record-explain">
          <strong id="rec-explain-title">{t("record.explain.title")}</strong>
          <p>{t("record.explain.body")}</p>
          <div className="rec-row">
            <button ref={cont} type="button" className="rec-main" data-testid="record-allow" onClick={() => void allowMic()}>{t("record.explain.continue")}</button>
            <button type="button" className="rec-quiet" onClick={cancelRecording}>{t("record.cancel")}</button>
          </div>
        </div>
      ) : (
        <>
          {s.phase === "idle" && <p className="rec-hint">{t("record.blurb")}</p>}
          {s.phase === "countIn" && <p className="rec-count" aria-live="assertive" data-testid="record-count">{s.count}</p>}
          {(on || s.phase === "saving") && (
            <p className="rec-status" data-testid="record-status">
              <span className="rec-dot" aria-hidden="true" />
              <span>{t(on ? "record.recording" : "record.saving")}</span>
              <span className="rec-time" data-testid="record-elapsed">{formatElapsed(s.elapsedMs)}</span>
            </p>
          )}
          {(on || s.phase === "countIn") && <Level db={s.level} />}
          {s.phase === "opening" && <p className="rec-hint" role="status">{t("record.opening")}</p>}
          <button ref={main} type="button" className="rec-main" data-on={on || undefined} aria-disabled={busy || undefined} data-testid="record-main" aria-keyshortcuts="Shift+R"
            title={withKey(t(on ? "record.stop" : s.phase === "countIn" ? "record.cancel" : "record.start"), "record.voiceOver")}
            onClick={() => { if (!busy) void pressRecord(); }}>
            <Icon name={on ? "stop" : "mic"} size={22} />
            <span>{t(on ? "record.stop" : s.phase === "countIn" ? "record.cancel" : "record.start")}</span>
          </button>
          {on && <p className="rec-hint">{t("record.stopKeys")}</p>}
          {s.phase === "idle" && (
            <fieldset className="rec-monitor">
              <legend>{t("record.monitor")}</legend>
              <label><input type="radio" name="rec-monitor" checked={s.monitor === "mute"} onChange={() => setMonitor("mute")} data-testid="record-mute" /> {t("record.monitor.mute")}</label>
              <label><input type="radio" name="rec-monitor" checked={s.monitor === "duck"} onChange={() => setMonitor("duck")} data-testid="record-duck" /> {t("record.monitor.duck")}</label>
              <p className="rec-hint">{t("record.headphones")}</p>
            </fieldset>
          )}
          {s.phase === "idle" && s.problem && <p className="rec-note rec-note-error" role="alert" data-testid={s.problem === "denied" ? "record-denied" : "record-problem"}>{t(`record.problem.${s.problem}`)}</p>}
          {s.phase === "idle" && !s.problem && s.last && <p className="rec-note" data-testid="record-done">{t("record.done", { name: s.last.name.replace(/\.wav$/i, ""), time: formatElapsed(s.last.seconds * 1000) })}</p>}
        </>
      )}
    </div>
  );
}

/**
 * Mounted once by the shell: Space and Escape stop a take wherever focus is (captured before the transport sees Space), Escape cancels the
 * count-in or the explanation; the pill shows a take in progress when the panel is not on screen. Announces a take's start and end.
 */
export function VoiceOverHost({ pill }: { pill: boolean }) {
  const { t } = useI18n();
  const s = useRecorder();
  const phase = useRef(s.phase);
  useEffect(() => {
    const prev = phase.current;
    phase.current = s.phase;
    if (s.phase === "recording" && prev !== "recording") announce(t("record.started"), "assertive");
    else if (prev === "saving" && s.phase === "idle" && s.last && !s.problem) announce(t("record.done", { name: s.last.name.replace(/\.wav$/i, ""), time: formatElapsed(s.last.seconds * 1000) }), "polite");
    else if (s.phase === "idle" && s.problem && prev !== "idle") announce(t(`record.problem.${s.problem}`), "assertive");
  }, [s.phase, s.last, s.problem, t]);
  useEffect(() => {
    if (s.phase !== "recording" && s.phase !== "countIn" && s.phase !== "explain") return;
    const onKey = (e: KeyboardEvent) => {
      const stopKey = e.key === "Escape" || (e.code === "Space" && !e.ctrlKey && !e.metaKey && !e.altKey);
      if (!stopKey) return;
      if (recorder.get().phase === "recording") void stopRecording();
      else if (e.key === "Escape") cancelRecording();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [s.phase]);
  if (!pill || (s.phase !== "recording" && s.phase !== "countIn")) return null;
  return (
    <div className="rec-pill" role="status" data-testid="record-pill">
      <span className="rec-dot" aria-hidden="true" />
      <span>{s.phase === "countIn" ? s.count : formatElapsed(s.elapsedMs)}</span>
      <button type="button" className="rec-quiet" onClick={() => void pressRecord()} data-testid="record-pill-stop">{t(s.phase === "countIn" ? "record.cancel" : "record.stop")}</button>
    </div>
  );
}
