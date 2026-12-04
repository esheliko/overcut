import { forwardRef, memo } from "react";
import { useI18n } from "../i18n";
import type { Toggle } from "./header";
import type { Scene } from "./scene";
import { LANE } from "./view";

const PARTS: readonly Toggle[] = ["mute", "solo"];
/** Catalog keys, written out so the dead-string check can see them. */
const LABEL: Record<"mute" | "solo", string> = { mute: "track.switch.mute", solo: "track.switch.solo" };

/**
 * M3 B-03 (BD-1): Mute and Solo of every audio track as real buttons, so a keyboard or screen-reader user can reach them with Tab ("Mute A1",
 * `aria-pressed`). The switches stay painted on the canvas; these buttons lie exactly over them (the canvas moves them with `--sw-y` / `--sw-mx` /
 * `--sw-sx` / `--sw-top` as it scrolls and changes its header width) and take no pointer events, so a mouse or a finger still hits the canvas as
 * before and only the keyboard focus ring shows (24 px: the 22 px switch plus 1 px each side, the WCAG 2.2 target size). The column under the ruler clips them like the lanes; a button whose lane is scrolled out (and, on
 * the compact touch header, every button but the focused one) is transparent, and focusing one scrolls its lane into view.
 */
export const TrackSwitches = memo(forwardRef<HTMLDivElement, { scene: Scene; onToggle(t: number, part: Toggle): void; onFocusRow(t: number): void; onBlur(): void }>(function TrackSwitches({ scene, onToggle, onFocusRow, onBlur }, ref) {
  const { t } = useI18n();
  const rows: number[] = [];
  for (let r = 0; r < scene.trackCount; r++) if (scene.trackKind[r] === 1) rows.push(r);
  return (
    <div ref={ref} className="tl-switches" data-testid="tl-switches"
      style={{ position: "absolute", left: 0, top: "var(--sw-ruler, 30px)", bottom: 0, inlineSize: "var(--sw-g, 0px)", overflow: "clip", pointerEvents: "none", zIndex: 2 }}>
      {rows.map((r) => (
        <div key={scene.trackId[r]} role="group" aria-label={scene.trackName[r]}>
          {PARTS.map((part) => {
            const on = part === "mute" ? scene.trackMuted[r] === 1 : scene.trackSolo[r] === 1;
            return (
              <button key={part} type="button" aria-pressed={on} data-testid={`track-${part}-${scene.trackName[r]}`} data-row={r}
                aria-label={t(LABEL[part as "mute" | "solo"], { name: scene.trackName[r]! })}
                onFocus={() => onFocusRow(r)} onBlur={onBlur} onClick={() => onToggle(r, part)}
                style={{ position: "absolute", left: `calc(var(--sw-${part === "mute" ? "mx" : "sx"}, 0px) - 1px)`, top: `calc(${r * LANE - 1}px + var(--sw-top, 19px) + var(--sw-y, 0px))`,
                  inlineSize: 24, blockSize: 24, minInlineSize: 0, minBlockSize: 0, padding: 0, margin: 0, border: 0, borderRadius: 4, background: "transparent", color: "transparent", pointerEvents: "none" }} />
            );
          })}
        </div>
      ))}
    </div>
  );
}));
