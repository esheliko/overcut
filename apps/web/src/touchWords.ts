/** M5P-14: words that name the gesture. A mouse clicks, a finger taps: `tapKey("fxtool.empty")` is the key to look up (`<key>.touch` on a touch screen, else `<key>`). */
export const isTouchScreen = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
export const tapKey = (key: string): string => (isTouchScreen() ? `${key}.touch` : key);
