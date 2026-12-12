import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * UX-5: after an effect, a look or a preset is added, keyboard focus must land on its first control instead of falling to the page start
 * (78 Tab presses back). `request(selector)` remembers what to focus; after the next renders the first match inside `root` gets focus and the
 * request is forgotten. A request that never finds its element (the change was refused) expires after a few renders.
 */
export function useFocusAfter(root: RefObject<HTMLElement | null>): (selector: string) => void {
  const want = useRef<{ selector: string; tries: number } | null>(null);
  useLayoutEffect(() => {
    const w = want.current;
    const el = root.current;
    if (!w || !el) return;
    const hit = el.querySelector<HTMLElement>(w.selector);
    if (hit && !(hit as HTMLInputElement).disabled) {
      hit.focus({ preventScroll: false });
      // The focus scroll leaves a control that is only partly under the sticky tabs where it is: put its whole row (name, number) first, under the tabs.
      // M4 drawer rethink: a new effect's card shows from its name row (the name, on/off, remove), so the person sees what was added.
      (hit.closest("li.fx-card") ?? hit.closest(".fx-field") ?? hit).scrollIntoView?.({ block: "start" });
      want.current = null;
    } else if (++w.tries > 6) want.current = null;
  });
  return (selector) => { want.current = { selector, tries: 0 }; };
}

/** The first control of an effect's card. */
export const firstControlOf = (effectId: string): string => `[data-effect-id="${effectId}"] :is(input:not([type="hidden"]), select):not(:disabled)`;
