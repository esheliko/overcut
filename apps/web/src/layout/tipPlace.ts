/**
 * M2.1-UX-6: a toolbar tooltip stays inside the window. It opens above its button (so a timeline toolbar tip never covers the ruler or the top
 * lane), flips below when there is no room above (the top bar), and slides sideways to stay 8 px inside the left and right edges. It is fixed to
 * the window (panels clip what overflows them), placed when it shows (hover or keyboard focus) through CSS variables `--tip-x` / `--tip-y`.
 */
const EDGE = 8, GAP = 6;

export function placeTip(wrap: HTMLElement): void {
  const tip = wrap.querySelector<HTMLElement>(":scope > .tb-tip");
  if (!tip) return;
  requestAnimationFrame(() => {
    const t = tip.getBoundingClientRect();
    if (t.width === 0) return; // not shown (touch, or an open menu)
    const b = wrap.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const above = b.top - GAP - t.height;
    const y = above >= EDGE ? above : Math.min(b.bottom + GAP, vh - EDGE - t.height);
    const x = Math.min(Math.max(EDGE, b.left + b.width / 2 - t.width / 2), vw - EDGE - t.width);
    tip.style.setProperty("--tip-x", `${Math.round(x)}px`);
    tip.style.setProperty("--tip-y", `${Math.round(y)}px`);
    tip.dataset.placed = "";
  });
}
