import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { announce } from "../a11y/announcer";
import { useProjectStore, useStore } from "../store/projectStore";
import { newGestureKey } from "./transformModel";
import { touchSlide } from "./touchSlide";
import { audioOf, audioOp, maxFadeTicks, muteOps, mutableSounds, percent, seconds, soundTarget, TICKS, MAX_VOLUME, DEFAULT_DENOISE, AUDIO_PRESETS, DEFAULT_FX_AMOUNT, VOICE_EFFECTS, defaultVoiceAmount, type AudioValues } from "./audioModel";
import type { AudioPreset, VoiceEffect } from "@app/engine-client";
import { DEFAULT_DUCK_DB, duckOp, formatDb } from "../mixer/mixerModel";
import { COMMAND_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { SheetPartTabs, useSheetParts } from "../layout/SheetParts";

const AUDIO_PARTS = ["volume", "sound"] as const;

type Field = "volume" | "fadeIn" | "fadeOut" | "denoise" | "fxAmount" | "voiceAmount";

/** Lowest strength the Strength slider goes to while Reduce noise is on (0 is the switch's "off"). */
const MIN_DENOISE_PERCENT = 5;
/** The strength a clip had before Reduce noise was switched off (per clip, this session), so switching it back on brings it back. */
const denoiseBefore = new Map<string, number>();

/** The Audio tab of Details (`docs/features/clip-audio.md`): Volume (0-200%), Fade in and Fade out (seconds, up to half the clip), Mute clip and
 *  Reduce noise (M3 T1-08: a switch, off by default, and its Strength 5-100% while on) and Sound preset (M3 T2-03: a picker, None by default,
 *  and its Amount 0-100% while one is set), Voice effect (M3 T3-04: a picker, None by default, and its Amount while one is set).
 *  Each field is a slider plus a number; one slider drag or one typing session is one undo step; double-click on a field puts it back. For a picture
 *  with sound, the edit lands on its linked sound. */
export function AudioSection(): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const readOnly = useProjectStore((s) => s.readOnly);
  const key = useRef<number | undefined>(undefined);
  const slide = useRef<Parameters<typeof touchSlide>[0]["current"]>(null); // a touch drag along a slider track (touchSlide.ts)
  const [note, setNote] = useState("");
  const target = soundTarget(project, selection);
  const parts = useSheetParts(AUDIO_PARTS, "volume");
  if (!target) return <p className="insp-empty" data-testid="audio-none">{t("audio.none")}</p>;
  const clip = target.clip;
  const cur = audioOf(clip);
  const maxFade = maxFadeTicks(clip.duration);
  const send = (patch: Partial<AudioValues>, label: string) => {
    const now = audioOf(store.getState().project?.sequences[0]?.tracks.flatMap((x) => x.clips).find((c) => c.id === clip.id) ?? clip);
    void store.apply(audioOp(clip, { ...now, ...patch }), key.current, label);
  };
  const set = (f: Field, v: number) => {
    if (!Number.isFinite(v)) return;
    if (f === "volume") send({ volume: v / 100 }, t("audio.undoLabel"));
    else if (f === "denoise") send({ denoise: v / 100 }, t("audio.denoise.undoLabel"));
    else if (f === "fxAmount") { if (cur.fx) send({ fx: { preset: cur.fx.preset, amount: v / 100 } }, t("audio.fx.amountUndo")); }
    else if (f === "voiceAmount") { if (cur.voice) send({ voice: { effect: cur.voice.effect, amount: v / 100 } }, t("audio.voice.amountUndo")); }
    else send({ [f]: Math.min(maxFade, Math.max(0, v * TICKS)) }, t("audio.fadeUndoLabel"));
    setNote("");
  };
  const muted = cur.volume === 0;
  const sounds = mutableSounds(project, selection);
  const toggleMute = () => {
    const { ops, muting } = muteOps(sounds);
    if (ops.length === 0) return;
    void store.apply(ops, undefined, t(muting ? "audio.muteUndoLabel" : "audio.unmuteUndoLabel"));
    announce(t(muting ? "timeline.say.muted" : "timeline.say.unmuted", { name: project?.media.find((m) => m.id === clip.media)?.name ?? "" }), "polite");
  };
  // Editing polish audit 2 (R24, L17): "lower the music under voices" was only in Audio > Track levels. A sound of its own (music, not a picture's
  // sound) offers it here, under its Volume. It is the track's switch (the mixer's "Duck under voice"), so it says the whole track does it.
  const track = target.picture ? null : project?.sequences[0]?.tracks.find((x) => x.id === target.track) ?? null;
  const duckDb = track?.duck?.amount_db ?? null;
  const toggleDuck = () => {
    if (!track) return;
    const db = duckDb === null ? DEFAULT_DUCK_DB : null;
    void store.apply(duckOp(track.id, db, track.duck ?? null), undefined, t(db === null ? "mixer.duck.offUndo" : "mixer.duck.undo", { name: track.name }));
    announce(t(db === null ? "mixer.duck.saidOff" : "mixer.duck.saidOn", { name: track.name, db: formatDb(db ?? 0) }), "polite");
  };
  // Audit 3 (O17, G16): "make the song end with the video" was only in a notice that goes away. A music clip running past the last picture says so
  // here, with the timeline's own Trim to the video (one edit, one undo step, its note).
  const pictureEnd = (project?.sequences[0]?.tracks ?? []).filter((x) => x.kind === "video" && !x.hidden).flatMap((x) => x.clips).reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  const overrun = track && pictureEnd > 0 ? (clip.start + clip.duration - pictureEnd) / TICKS : 0;
  const endWithVideo = () => window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: { c: "fitToVideo" } }));
  const denoise = cur.denoise ?? 0;
  const cleaning = denoise > 0;
  const toggleDenoise = () => {
    key.current = undefined;
    if (cleaning) denoiseBefore.set(clip.id, denoise);
    send({ denoise: cleaning ? 0 : (denoiseBefore.get(clip.id) ?? DEFAULT_DENOISE) }, t(cleaning ? "audio.denoise.offUndo" : "audio.denoise.onUndo"));
    announce(t(cleaning ? "audio.denoise.saidOff" : "audio.denoise.saidOn"), "polite");
  };
  const pickFx = (value: string) => {
    key.current = undefined;
    const preset = (AUDIO_PRESETS as readonly string[]).includes(value) ? (value as AudioPreset) : null;
    send({ fx: preset ? { preset, amount: cur.fx?.amount ?? DEFAULT_FX_AMOUNT } : null }, t("audio.fx.undo"));
    announce(preset ? t("audio.fx.saidOn", { preset: t(`audio.fx.preset.${preset}`) }) : t("audio.fx.saidOff"), "polite");
  };
  const pickVoice = (value: string) => {
    key.current = undefined;
    const effect = (VOICE_EFFECTS as readonly string[]).includes(value) ? (value as VoiceEffect) : null;
    send({ voice: effect ? { effect, amount: defaultVoiceAmount(effect) } : null }, t("audio.voice.undo"));
    announce(effect ? t("audio.voice.saidOn", { effect: t(`audio.voice.effect.${effect}`) }) : t("audio.voice.saidOff"), "polite");
  };
  type Row = { f: Field; label: string; unit: string; value: number; min: number; max: number; step: number; reset: number };
  const rows: Row[] = [
    { f: "volume", label: t("audio.volume"), unit: "%", value: percent(cur.volume), min: 0, max: MAX_VOLUME * 100, step: 1, reset: 100 },
    { f: "fadeIn", label: t("audio.fadeIn"), unit: t("audio.seconds"), value: seconds(cur.fadeIn), min: 0, max: seconds(maxFade), step: 0.1, reset: 0 },
    { f: "fadeOut", label: t("audio.fadeOut"), unit: t("audio.seconds"), value: seconds(cur.fadeOut), min: 0, max: seconds(maxFade), step: 0.1, reset: 0 },
  ];
  const strength: Row = { f: "denoise", label: t("audio.denoise.strength"), unit: "%", value: percent(denoise), min: MIN_DENOISE_PERCENT, max: 100, step: 1, reset: percent(DEFAULT_DENOISE) };
  const fxAmount: Row = { f: "fxAmount", label: t("audio.fx.amount"), unit: "%", value: percent(cur.fx?.amount ?? DEFAULT_FX_AMOUNT), min: 0, max: 100, step: 1, reset: percent(DEFAULT_FX_AMOUNT) };
  const voiceAmount: Row = { f: "voiceAmount", label: t("audio.voice.amount"), unit: "%", value: percent(cur.voice?.amount ?? 1), min: 0, max: 100, step: 1, reset: percent(cur.voice ? defaultVoiceAmount(cur.voice.effect) : 1) };
  return (
    <div className="insp" data-testid="audio-section" data-muted={muted || undefined}>
      {/* M5 B0-3: in a phone sheet the sound is two parts, Volume and fades (with Mute and Lower under voices), then Clean up, Sound preset and Voice
          effect (it was one 587 px scroll); a docked panel shows both, as before. */}
      <SheetPartTabs parts={AUDIO_PARTS} part={parts.part} onPart={parts.setPart} label={t("details.tab.audio")} testId="audio-part"
        names={{ volume: t("audio.part.volume"), sound: t("audio.part.sound") }} />
      <div className="part-wrap" {...parts.on("volume")}>
      <div className="insp-row">
        <button type="button" aria-pressed={muted} disabled={readOnly || sounds.length === 0} data-testid="audio-mute" onClick={toggleMute}>
          <Icon name="volume" size={16} /> {t(muted ? "audio.unmute" : "audio.mute")}
        </button>
      </div>
      {renderRow(rows[0]!)}
      {/* Audit 3 (O18, G17): music that runs past the video is cut to it before its fades, so Fade out lands where the video ends. */}
      {/* Audit 4 (Y11): once it ends with the video the row stays, done and greyed, so nothing under it jumps up under the next tap. */}
      {track && overrun > -0.05 && (
        <div className="insp-row insp-endvid">
          <button type="button" disabled={readOnly || overrun <= 0.05} data-testid="audio-end-with-video" data-done={overrun <= 0.05 || undefined} onClick={endWithVideo}>
            <Icon name="cut" size={16} /> {overrun <= 0.05 ? t("audio.endsWithVideo") : t("audio.endWithVideo", { seconds: overrun >= 9.95 ? String(Math.round(overrun)) : String(Math.ceil(overrun * 10) / 10) })}
          </button>
        </div>
      )}
      {/* One row per fade everywhere (audit 6, N14; the phone's side-by-side halves cut the names). */}
      <div className="insp-fades" data-testid="audio-fades">{rows.slice(1).map(renderRow)}</div>
      {muted ? <p className="insp-help" data-testid="audio-muted-note">{t("audio.muted")}</p> : <p className="insp-help">{t("audio.fadeHint")}</p>}
      {/* Lower under voices sits after the fades: Volume and both fades are the first things anyone sets on music (G17). */}
      {track && (
        <div className="insp-denoise" data-testid="audio-duck-group">
          <div className="insp-row">
            <button type="button" aria-pressed={duckDb !== null} disabled={readOnly} data-testid="audio-duck" onClick={toggleDuck}>
              <Icon name="audio" size={16} /> {t("audio.duck")} <span className="insp-onoff" data-on={duckDb !== null || undefined}>{t(duckDb !== null ? "audio.duck.on" : "audio.duck.off")}</span>
            </button>
          </div>
          <p className="insp-help" data-testid="audio-duck-hint">{t("audio.duck.hint")}</p>
        </div>
      )}
      </div>
      <div className="part-wrap" {...parts.on("sound")}>
      <div className="insp-denoise" data-testid="audio-denoise-group">
      <div className="insp-row">
        <button type="button" aria-pressed={cleaning} disabled={readOnly} data-testid="audio-denoise-switch" onClick={toggleDenoise}>
          <Icon name="sparkle" size={16} /> {t("audio.denoise")}
        </button>
      </div>
      {cleaning ? renderRow(strength) : null}
      <p className="insp-help" data-testid="audio-denoise-hint">{t("audio.denoise.hint")}</p>
      </div>
      <div className="insp-fx" data-testid="audio-fx-group">
        <label className="insp-fx-pick">
          <span>{t("audio.fx")}</span>
          <select disabled={readOnly} data-testid="audio-fx-preset" value={cur.fx?.preset ?? ""} onChange={(e) => pickFx(e.currentTarget.value)}>
            <option value="">{t("audio.fx.none")}</option>
            {AUDIO_PRESETS.map((p) => <option key={p} value={p}>{t(`audio.fx.preset.${p}`)}</option>)}
          </select>
        </label>
        {cur.fx ? renderRow(fxAmount) : null}
        <p className="insp-help" data-testid="audio-fx-hint">{t("audio.fx.hint")}</p>
      </div>
      <div className="insp-fx" data-testid="audio-voice-group">
        <label className="insp-fx-pick">
          <span>{t("audio.voice")}</span>
          <select disabled={readOnly} data-testid="audio-voice-effect" value={cur.voice?.effect ?? ""} onChange={(e) => pickVoice(e.currentTarget.value)}>
            <option value="">{t("audio.voice.none")}</option>
            {VOICE_EFFECTS.map((v) => <option key={v} value={v}>{t(`audio.voice.effect.${v}`)}</option>)}
          </select>
        </label>
        {cur.voice ? renderRow(voiceAmount) : null}
        <p className="insp-help" data-testid="audio-voice-hint">{t("audio.voice.hint")}</p>
      </div>
      </div>
    </div>
  );

  function renderRow(r: Row): ReactNode {
    const shown = Math.min(r.max, Math.max(r.min, r.value));
    const atDefault = r.value === r.reset;
    const disabled = readOnly || (r.f !== "volume" && r.max === 0);
    const again = () => { key.current = undefined; set(r.f, r.reset); };
    return (
      <div className="insp-field" key={r.f} {...(disabled ? {} : touchSlide(slide, { begin: () => { key.current = newGestureKey(); }, set: (x) => set(r.f, x), end: () => { key.current = undefined; } }))}>
        <label className="insp-fl">
          <span onDoubleClick={again}>{r.label}</span>
          <input
            type="number"
            inputMode="decimal"
            disabled={disabled}
            data-testid={`audio-${r.f}`}
            data-guide={r.f === "volume" ? "volume" : undefined}
            min={r.min}
            max={r.max}
            step={r.step}
            value={r.value}
            onFocus={() => { key.current = newGestureKey(); }}
            onBlur={() => { key.current = undefined; setNote(""); }}
            onDoubleClick={again}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            onChange={(e) => {
              if (e.currentTarget.value === "") return;
              const raw = Number(e.currentTarget.value);
              if (raw > r.max) setNote(t("inspector.clamp.max", { value: String(r.max), unit: r.unit }));
              else if (raw < r.min) setNote(t("inspector.clamp.min", { value: String(r.min), unit: r.unit }));
              set(r.f, Math.min(r.max, Math.max(r.min, raw)));
            }}
          />
          <em>{r.unit}</em>
        </label>
        <button type="button" className="insp-kbtn insp-fieldreset" data-testid={`audio-reset-${r.f}`} aria-label={t("audio.reset", { name: r.label })} title={t("audio.reset", { name: r.label })} data-default={atDefault || undefined} style={atDefault ? { visibility: "hidden" } : undefined} tabIndex={atDefault ? -1 : 0} disabled={disabled || atDefault} onClick={again}>
          <Icon name="reset" size={16} />
        </button>
        <input
          type="range"
          className="insp-slider"
          data-testid={`audio-slider-${r.f}`}
          data-detent={r.reset} // a finger drag sticks at the default (touchSlide.ts)
          aria-label={r.label}
          disabled={disabled}
          min={r.min}
          max={r.max}
          step={r.step}
          value={shown}
          style={{ "--p": `${r.max > r.min ? ((shown - r.min) / (r.max - r.min)) * 100 : 0}%`, "--z": `${r.f === "volume" ? 50 : 0}%` } as CSSProperties}
          onPointerDown={() => { key.current = newGestureKey(); }}
          onPointerUp={() => { key.current = undefined; }}
          onPointerCancel={() => { key.current = undefined; }}
          onKeyDown={() => { key.current = newGestureKey(); }}
          onKeyUp={() => { key.current = undefined; }}
          onDoubleClick={again}
          onChange={(e) => set(r.f, Number(e.currentTarget.value))}
        />
        <span className="insp-note" role="status" aria-live="polite">{note && document.activeElement?.getAttribute("data-testid") === `audio-${r.f}` ? note : ""}</span>
      </div>
    );
  }
}
