import type { Locator, Page } from "@playwright/test";

/**
 * The control that opens the Canvas dialog. Editing polish EP-12 (round 2): on a phone the player row's shape chip left (that row is now time | Play |
 * Undo, Redo, full screen, like CapCut) and the tool strip's Canvas opens it; wider layouts keep the chip. Both are named with the canvas summary
 * ("Canvas: 9:16 · 1080 × 1920 · 30 fps. Change canvas settings").
 */
export const canvasOpen = (page: Page): Locator => page.locator('[data-testid="canvas-open"]:visible, [data-testid="strip-canvas"]:visible').first();
