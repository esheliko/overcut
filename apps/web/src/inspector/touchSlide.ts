import { useRef, type PointerEvent } from "react";

/**
 * Touch must scroll the Details panel, not edit it (owner report: swiping the edit panel on a phone kept changing rotation / opacity).
 * A touch edits a value only once the finger has clearly moved sideways: SLOP px, and mostly horizontal. A swipe that goes vertical first is a scroll
 * and never edits. A tap on a slider track does not jump the value; a sideways drag moves it from where it is (relative, like the number scrub).
 */
export const SLOP = 10;

export type Intent = "pending" | "edit" | "scroll";

/** What a touch that has moved (dx, dy) from where it went down is: still undecided, a sideways edit, or a scroll. */
export function intentOf(dx: number, dy: number, slop = SLOP): Intent {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ay >= slop && ay >= ax) return "scroll";
  if (ax >= slop && ax > ay * 1.5) return "edit";
  if (ax >= slop * 2 || ay >= slop * 2) return "scroll"; // a long diagonal: leave it to the browser
  return "pending";
}

/** A slider's value after a sideways drag of `dx` px along a `width` px track, from `start`: snapped to `step`, inside min..max. */
export function slideValue(start: number, dx: number, width: number, min: number, max: number, step: number): number {
  const raw = start + (width > 0 ? (dx / width) * (max - min) : 0);
  const snapped = step > 0 ? Math.round((raw - min) / step) * step + min : raw;
  return Math.min(max, Math.max(min, Math.round(snapped * 1e6) / 1e6));
}

type Slide = { id: number; x: number; y: number; v: number; input: HTMLInputElement; intent: Intent };

/**
 * Touch handlers for a value row (`.insp-field`). On touch screens the row's range input takes no pointer events (CSS), so the browser can scroll
 * through it; these handlers turn a sideways drag that starts on the slider's track into value changes. `begin` / `end` bracket one undo step.
 */
export function touchSlide(state: { current: Slide | null }, on: { begin(): void; set(value: number): void; end(): void }) {
  const finish = () => {
    const s = state.current;
    state.current = null;
    if (s?.intent === "edit") on.end();
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "touch" || e.target !== e.currentTarget) return;
      const input = e.currentTarget.querySelector<HTMLInputElement>('input[type="range"]');
      if (!input || input.disabled) return;
      // The whole row height is the grab band (M2.1-UX-21: was the track's own 14 px band), across the slider's width: a phone row is 44 px and its track is a
      // line near the bottom, so a thumb that lands on the name above it still edits. The row itself must be the target (not the number, a button or a label box).
      const r = input.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right) return;
      state.current = { id: e.pointerId, x: e.clientX, y: e.clientY, v: Number(input.value), input, intent: "pending" };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = state.current;
      if (!s || s.id !== e.pointerId || s.intent === "scroll") return;
      const dx = e.clientX - s.x;
      if (s.intent === "pending") {
        s.intent = intentOf(dx, e.clientY - s.y);
        if (s.intent === "scroll") { state.current = null; return; }
        if (s.intent === "pending") return;
        e.currentTarget.setPointerCapture(e.pointerId);
        on.begin();
      }
      const { input } = s;
      on.set(slideValue(s.v, dx, input.getBoundingClientRect().width, Number(input.min), Number(input.max), Number(input.step) || 1));
    },
    onPointerUp: finish,
    onPointerCancel: finish,
  };
}

/** `touchSlide` with its own state: `<div {...useTouchSlide(on)}>` around one range input (M5P-4: effect, mask, colour and transition sliders too). */
export function useTouchSlide(on: Parameters<typeof touchSlide>[1]) {
  const state = useRef<Slide | null>(null);
  return touchSlide(state, on);
}
