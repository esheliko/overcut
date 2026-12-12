import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { magneticStore } from "../timeline/magneticStore";
import { useI18n } from "../i18n";
import { useProjectStore, useStore } from "../store/projectStore";
import { announce } from "../a11y/announcer";
import { newId } from "@app/engine-client";
import { clipSpan, formatSpeed, FREEZE_PRESETS, freezeAtFrame, loopOps, MAX_HOLD_SECONDS, MAX_LOOPS, MAX_SPEED, MIN_SPEED, playTarget, reverseOps, speedOf, speedOps, speedTarget, SPEED_PRESETS, toRational } from "./speedModel";
import { withKey } from "../commands/keymap";
import { RampSection } from "../speed/RampSection";
import { NumberField } from "./NumberField";
import { SheetPartTabs, useSheetParts } from "../layout/SheetParts";
import { COMMAND_EVENT } from "../commands/palette";
import "./inspector.css";

const SPEED_PARTS = ["speed", "ramp"] as const;
/** M5 B0-17: the palette's "Speed ramp" opens the Speed tab (useEffectCommands.ts); in a phone sheet it lands on the Ramp part. The command can come
 *  before this tab mounts, so it is remembered until then. */
const RAMP_PART = "overcut:speed-ramp-part";
let rampWanted = false;
if (typeof window !== "undefined") window.addEventListener(COMMAND_EVENT, (e) => { if ((e as CustomEvent<{ c?: string }>).detail?.c === "ramp") { rampWanted = true; window.dispatchEvent(new Event(RAMP_PART)); } });

const PRESET_COMMAND: Partial<Record<number, string>> = { 0.5: "clip.speedHalf", 1: "clip.speedNormal", 2: "clip.speed2x" };

const TICKS = 705_600_000;

/** The Speed tab: presets, then one row of freeze frame / reverse / loop (T2-04, FP-3: above the fold on a phone), then the number field,
 *  "move later clips" (ripple), the pitch note, and the hold length and loop count. One edit = one undo step. */
export function SpeedSection(): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const readOnly = useProjectStore((s) => s.readOnly);
  // "Move later clips to follow" follows the Magnetic main track until the person decides otherwise here, so the two never contradict (UX r16, DESK-5).
  const magnetic = useSyncExternalStore(magneticStore.subscribe, magneticStore.get, magneticStore.get);
  const [choice, setRipple] = useState<boolean | null>(null);
  const ripple = choice ?? magnetic;
  const [message, setMessage] = useState("");
  const [hold, setHold] = useState(2);
  const [times, setTimes] = useState(2);
  const target = speedTarget(project, selection);
  const play = playTarget(project, selection);
  const parts = useSheetParts(SPEED_PARTS, rampWanted || play?.ramped ? "ramp" : "speed");
  const { setPart } = parts;
  useEffect(() => {
    rampWanted = false;
    const on = () => { rampWanted = false; setPart("ramp"); };
    window.addEventListener(RAMP_PART, on);
    return () => window.removeEventListener(RAMP_PART, on);
  }, [setPart]);
  if (!target) return <p className="insp-empty">{t("speed.none")}</p>;
  if (target.still) return <p className="insp-empty">{t("speed.still")}</p>;
  const current = speedOf(target.clip);
  const apply = async (x: number): Promise<void> => {
    const r = toRational(x);
    if (!r) return void setMessage(t("speed.range", { min: String(MIN_SPEED), max: String(MAX_SPEED) }));
    if (r.num * target.clip.speed!.den === r.den * target.clip.speed!.num) return void setMessage("");
    try {
      await store.apply(speedOps(target.group, r, ripple), undefined, t("speed.undoLabel"));
      setMessage("");
      const span = clipSpan(store.getState().project, target.clip.id); // the status line must read the new length, not the old one
      if (span) announce(t("speed.announce", { speed: formatSpeed(x), ...span }));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      setMessage(/Overlap/.test(why) ? t("speed.noRoom") : /BadSpeed/.test(why) ? t("speed.range", { min: String(MIN_SPEED), max: String(MAX_SPEED) }) : t("speed.failed"));
    }
  };
  const run = async (ops: unknown[] | null, label: string, done: string): Promise<void> => {
    if (!ops) return void setMessage(t("speed.cannot"));
    try {
      await store.apply(ops as Parameters<typeof store.apply>[0], undefined, label);
      setMessage("");
      announce(done);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      setMessage(/Overlap/.test(why) ? t("speed.noRoomOther") : /BeyondMedia/.test(why) ? t("speed.beyond") : t("speed.failed"));
    }
  };
  const freeze = (): void => {
    const s = store.getState();
    if (!play?.pic || !play.picTrack || !s.project) return void setMessage(t("freeze.noPicture"));
    const ops = freezeAtFrame(s.project, play.pic, play.picTrack, s.playhead, Math.round(hold * 10) * (TICKS / 10), newId);
    if (!ops) return void setMessage(t("freeze.outside"));
    void run(ops, t("freeze.undoLabel"), t("freeze.announce", { seconds: String(hold) }));
  };
  const reverse = (): void => {
    if (!play) return;
    void run(reverseOps(target.group, !play.reversed), t("reverse.undoLabel"), t(play.reversed ? "reverse.announceOff" : "reverse.announceOn"));
  };
  const loop = (): void => {
    const s = store.getState();
    if (!s.project) return;
    void run(loopOps(s.project, target.group, times, newId), t("loop.undoLabel"), t("loop.announce", { times: String(times) }));
  };
  const frozen = play?.frozen ?? false;
  return (
    <div className="insp" data-testid="speed-section">
      {/* M5 B0-17: in a phone sheet Speed is two parts, the speeds and one-tap actions, then the ramp with its curve (it was 280 px down, under
          the presets); a docked panel shows both, as before. */}
      <SheetPartTabs parts={frozen ? ["speed"] : SPEED_PARTS} part={parts.part} onPart={parts.setPart} label={t("details.tab.speed")} testId="speed-part"
        names={{ speed: t("speed.part.speed"), ramp: t("speed.part.ramp") }} />
      <div className="part-wrap" {...parts.on("speed")}>
      {frozen && <p className="insp-help" data-testid="freeze-note">{t("freeze.isFreeze")}</p>}
      {!frozen && (
      <div className="insp-row" role="group" aria-label={t("speed.presets")}>
        {SPEED_PRESETS.map((p) => (
          <button key={p} aria-pressed={current === p} disabled={readOnly} data-testid={`speed-preset-${p}`} title={PRESET_COMMAND[p] ? withKey(formatSpeed(p), PRESET_COMMAND[p]!) : undefined} onClick={() => void apply(p)}>{formatSpeed(p)}</button>
        ))}
      </div>
      )}
      {/* FP-3: the three one-tap actions sit right under the presets, so a phone's half-height Edit sheet shows them without scrolling;
          their settings (hold length, times) and the speed field follow. */}
      <div className="insp-row speed-actions" role="group" aria-label={t("freeze.actions")} data-testid="speed-actions">
        {!frozen && <button disabled={readOnly || !play?.pic || play?.ramped} title={play?.ramped ? t("ramp.frozen") : undefined} data-testid="freeze-frame" onClick={freeze}>{t("freeze.button")}</button>}
        {!frozen && <button aria-pressed={play?.reversed ?? false} disabled={readOnly} data-testid="reverse-toggle" onClick={reverse}>{t("reverse.button")}</button>}
        <button disabled={readOnly || play?.ramped} title={play?.ramped ? t("ramp.frozen") : undefined} data-testid="loop-apply" onClick={loop}>{t("loop.button")}</button>
      </div>
      {/* Audit 3 (O9): Freeze frame and Loop went grey with the reason only in a tooltip, which a phone never shows: it is said under them. */}
      {!frozen && play?.ramped && <p className="insp-help" data-testid="ramp-frozen-note">{t("ramp.frozen")}</p>}
      {!frozen && play?.reversed && <p className="insp-help" data-testid="reverse-note">{t("reverse.silent")}</p>}
      {/* M4 UX rethink (FP5-11, FD5-4): the ramp presets come right after the one-tap actions (FP-3 keeps those above the fold), before the
          Speed field and the hold/loop settings (they were under all of those, two swipes down; and a copy sat in the Effects tool's More tab). */}
      </div>
      {!frozen && <div className="part-wrap" {...parts.on("ramp")}><RampSection clip={target.clip} /></div>}
      <div className="part-wrap" {...parts.on("speed")}>
      {!frozen && <>
      <div className="insp-field">
        <label className="insp-fl">
          <span>{t("speed.field")}</span>
          <input
            key={current}
            type="number"
            inputMode="decimal"
            disabled={readOnly}
            data-testid="speed-field"
            min={MIN_SPEED}
            max={MAX_SPEED}
            step={0.05}
            defaultValue={Number(current.toFixed(2))}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            onBlur={(e) => e.currentTarget.value !== "" && void apply(Number(e.currentTarget.value))}
          />
          <em>×</em>
        </label>
      </div>
      <label className="insp-check">
        <input type="checkbox" checked={ripple} disabled={readOnly} data-testid="speed-ripple" onChange={(e) => setRipple(e.currentTarget.checked)} />
        <span>{t("speed.ripple")}</span>
      </label>
      <p className="insp-help" data-testid="speed-pitch">{t("speed.pitch")}</p>
      <div className="insp-row" role="group" aria-label={t("freeze.group")}>
          <label className="insp-fl">
            <span>{t("freeze.hold")}</span>
            <NumberField
              disabled={readOnly}
              data-testid="freeze-hold"
              list="freeze-hold-presets"
              min={0.1}
              max={MAX_HOLD_SECONDS}
              step={0.5}
              value={hold}
              onCommit={(v) => { if (v > 0 && v <= MAX_HOLD_SECONDS) setHold(v); }}
            />
            <em>{t("freeze.seconds")}</em>
            <datalist id="freeze-hold-presets">{FREEZE_PRESETS.map((p) => <option key={p} value={p} />)}</datalist>
          </label>
      </div>
      </>}
      <div className="insp-row" role="group" aria-label={t("loop.group")}>
        <label className="insp-fl">
          <span>{t("loop.times")}</span>
          <NumberField
            disabled={readOnly}
            data-testid="loop-times"
            min={1.1}
            max={MAX_LOOPS}
            step={1}
            value={times}
            onCommit={(v) => { if (v > 1 && v <= MAX_LOOPS) setTimes(v); }}
          />
          <em>×</em>
        </label>
      </div>
      </div>
      <p className="insp-help insp-warn" role="status" data-testid="speed-message">{message}</p>
    </div>
  );
}
