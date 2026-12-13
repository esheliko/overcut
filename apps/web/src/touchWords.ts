/** M5P-14: words that name the gesture. A mouse clicks, a finger taps: `tapKey("fxtool.empty", "fxtool.empty.touch")` is the key to look up (both spelled out so the dead-string check sees them). */
export const isTouchScreen = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
export const tapKey = (click: string, touch: string): string => (isTouchScreen() ? touch : click);
