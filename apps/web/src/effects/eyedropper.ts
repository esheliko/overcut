import { useSyncExternalStore } from "react";
import { canPick, isPicking, listeners } from "./pickStore";

export { cancelPick, canPick, finishPick, setPixelSampler, startPick } from "./pickStore";

const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const usePicking = (): boolean => useSyncExternalStore(subscribe, isPicking, () => false);
export const useCanPick = (): boolean => useSyncExternalStore(subscribe, canPick, () => false);
