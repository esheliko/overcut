import { forwardRef, memo } from "react";
import { useI18n } from "../i18n";
import { togglesFor, type Toggle } from "./header";
import type { Scene } from "./scene";
import { LANE } from "./view";

/** Catalog keys, written out so the dead-string check can see them. */
const LABEL: Record<Toggle, string> = { mute: "track.switch.mute", solo: "track.switch.solo", lock: "track.switch.lock", hide: "track.switch.hide" };
/** The CSS variable that holds each switch's x (set by the canvas, `syncSwitches`). */
const XVAR: Record<Toggle, string> = { mute: "--sw-mx", solo: "--sw-sx", lock: "--sw-lx", hide: "--sw-hx" };
const ADD = { video: "timeline.track.addVideo", audio: "timeline.track.addAudio" } as const;

/**
 * M3 B-03 (BD-1): the header switches of every track as real buttons (M5P-56: Lock and Hide of every track too, and the "+ Video" / "+ Audio" buttons
 * under the last track; they come before the timeline in Tab order, as they sit left of it). Mute and Solo of every audio track as real buttons, so a keyboard or screen-reader user can reach them with Tab ("Mute A1",
 * `aria-pressed`). The switches stay painted on the canvas; these buttons lie exactly over them (the canvas moves them with `--sw-y` / `--sw-mx` /
 * `--sw-sx` / `--sw-top` as it scrolls and changes its header width) and take no pointer events, so a mouse or a finger still hits the canvas as
 * before and only the keyboard focus ring shows (24 px: the 22 px switch plus 1 px each side, the WCAG 2.2 target size). The column under the ruler clips them like the lanes; a button whose lane is scrolled out (and, on
 * the compact touch header, every button but the focused one) is transparent, and focusing one scrolls its lane into view.
 */
export const TrackSwitches = memo(forwardRef<HTMLDivElement, { scene: Scene; onToggle(t: number, part: Toggle): void; onFocusRow(t: number): void; onBlur(): void; onAdd(kind: "video" | "audio"): void }>(function TrackSwitches({ scene, onToggle, onFocusRow, onBlur, onAdd }, ref) {
  const { t } = useI18n();
  const rows: number[] = [];
  for (let r = 0; r < scene.trackCount; r++) rows.push(r);
  const pressed = (r: number, part: Toggle) => (part === "mute" ? scene.trackMuted : part === "solo" ? scene.trackSolo : part === "lock" ? scene.trackLocked : scene.trackHidden)[r] === 1;
  const plain = { position: "absolute", minInlineSize: 0, minBlockSize: 0, padding: 0, margin: 0, border: 0, borderRadius: 4, background: "transparent", color: "transparent", pointerEvents: "none" } as const;
  return (
    <div ref={ref} className="tl-switches" data-testid="tl-switches"
      style={{ position: "absolute", left: 0, top: "var(--sw-ruler, 30px)", bottom: 0, inlineSize: "var(--sw-g, 0px)", overflow: "clip", pointerEvents: "none", zIndex: 2 }}>
      {rows.map((r) => (
        <div key={scene.trackId[r]} role="group" aria-label={scene.trackName[r]}>
          {togglesFor(scene.trackKind[r]!).map((part) => (
            <button key={part} type="button" aria-pressed={pressed(r, part)} data-testid={`track-${part}-${scene.trackName[r]}`} data-row={r}
              aria-label={t(LABEL[part], { name: scene.trackName[r]! })}
              onFocus={() => onFocusRow(r)} onBlur={onBlur} onClick={() => onToggle(r, part)}
              style={{ ...plain, left: `calc(var(${XVAR[part]}, 0px) - 1px)`, top: `calc(${r * LANE - 1}px + var(--sw-top, 19px) + var(--sw-y, 0px))`, inlineSize: 24, blockSize: 24 }} />
          ))}
        </div>
      ))}
      {(["video", "audio"] as const).map((kind) => (
        <button key={kind} type="button" data-add={kind} data-testid={`track-add-${kind}`} aria-label={t(ADD[kind])} hidden onBlur={onBlur} onClick={() => onAdd(kind)} style={{ ...plain, borderRadius: 8 }} />
      ))}
    </div>
  );
}));
