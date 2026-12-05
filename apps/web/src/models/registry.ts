/**
 * Where the model list comes from. The registry data is the captions lane's (packages/engine-client/src/models/, not merged yet): until it
 * lands the list is empty. The smoke test replaces it with a tiny fixture model through `window.__overcutModelRegistry` (set before load).
 */
import type { ModelEntry } from "./storeTypes";

declare global {
  interface Window { __overcutModelRegistry?: ModelEntry[] }
}

const BUILT_IN: readonly ModelEntry[] = [];

export function modelRegistry(): readonly ModelEntry[] {
  const hook = typeof window !== "undefined" ? window.__overcutModelRegistry : undefined;
  return Array.isArray(hook) ? hook : BUILT_IN;
}
