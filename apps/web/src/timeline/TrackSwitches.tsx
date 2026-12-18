import { forwardRef, memo, useState, type KeyboardEvent } from "react";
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
 * under the last track). The whole header column is ONE Tab stop, before the timeline as it sits left of it: the arrows move inside it (Left / Right
 * along a track's switches, Up / Down to the same switch of the next track, Home / End), and Tab leaves it (a roving tabindex, so a keyboard user
 * does not walk through four buttons per track to get past it). Mute and Solo of every audio track as real buttons, so a keyboard or screen-reader user can reach them with Tab ("Mute A1",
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
  const [cur, setCur] = useState<string | null>(null); // the button that holds the column's one Tab stop (the last one focused)
  const keys: string[] = [];
  for (const r of rows) for (const part of togglesFor(scene.trackKind[r]!)) keys.push(`${scene.trackId[r]}:${part}`);
  const stop = cur && (keys.includes(cur) || cur.startsWith("+")) ? cur : keys[0] ?? "+video";
  const plain = { position: "absolute", minInlineSize: 0, minBlockSize: 0, padding: 0, margin: 0, border: 0, borderRadius: 4, background: "transparent", color: "transparent", pointerEvents: "none" } as const;
  /** Arrow keys inside the column: the visible buttons grouped by row (a track's switches; the add buttons are the last row). */
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const k = e.key;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(k)) return;
    const lines: HTMLButtonElement[][] = [];
    let last: string | undefined;
    for (const b of e.currentTarget.querySelectorAll<HTMLButtonElement>("button")) {
      if (b.hidden) continue;
      const row = b.dataset.row ?? "add";
      if (row !== last) { lines.push([]); last = row; }
      lines[lines.length - 1]!.push(b);
    }
    const li = lines.findIndex((l) => l.includes(document.activeElement as HTMLButtonElement));
    if (li < 0) return;
    const line = lines[li]!, ci = line.indexOf(document.activeElement as HTMLButtonElement);
    let to: HTMLButtonElement | undefined;
    if (k === "ArrowLeft") to = line[ci - 1];
    else if (k === "ArrowRight") to = line[ci + 1];
    else if (k === "Home") to = line[0];
    else if (k === "End") to = line[line.length - 1];
    else {
      const next = lines[li + (k === "ArrowDown" ? 1 : -1)];
      const x = line[ci]!.getBoundingClientRect().left, near = (b: HTMLButtonElement) => Math.abs(b.getBoundingClientRect().left - x);
      if (next) to = next.find((b) => b.dataset.part === line[ci]!.dataset.part) ?? next.reduce((a, b) => (near(b) < near(a) ? b : a)); // the same switch, else the nearest one
    }
    e.preventDefault();
    to?.focus();
  };
  return (
    <div ref={ref} className="tl-switches" data-testid="tl-switches"
      role="toolbar" aria-label={t("track.switch.headers")} onKeyDown={move}
      style={{ position: "absolute", left: 0, top: "var(--sw-ruler, 30px)", bottom: 0, inlineSize: "var(--sw-g, 0px)", overflow: "clip", pointerEvents: "none", zIndex: 2 }}>
      {rows.map((r) => (
        <div key={scene.trackId[r]} role="group" aria-label={scene.trackName[r]}>
          {togglesFor(scene.trackKind[r]!).map((part) => (
            <button key={part} type="button" aria-pressed={pressed(r, part)} data-testid={`track-${part}-${scene.trackName[r]}`} data-row={r} data-part={part}
              aria-label={t(LABEL[part], { name: scene.trackName[r]! })} tabIndex={stop === `${scene.trackId[r]}:${part}` ? 0 : -1}
              onFocus={() => { setCur(`${scene.trackId[r]}:${part}`); onFocusRow(r); }} onBlur={onBlur} onClick={() => onToggle(r, part)}
              style={{ ...plain, left: `calc(var(${XVAR[part]}, 0px) - 1px)`, top: `calc(${r * LANE - 1}px + var(--sw-top, 19px) + var(--sw-y, 0px))`, inlineSize: 24, blockSize: 24 }} />
          ))}
        </div>
      ))}
      {(["video", "audio"] as const).map((kind) => (
        <button key={kind} type="button" data-add={kind} data-testid={`track-head-add-${kind}`} data-part={kind} aria-label={t(ADD[kind])} hidden tabIndex={stop === `+${kind}` ? 0 : -1} onFocus={() => setCur(`+${kind}`)} onBlur={onBlur} onClick={() => onAdd(kind)} style={{ ...plain, borderRadius: 8 }} />
      ))}
    </div>
  );
}));
