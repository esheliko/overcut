/**
 * Where the model list comes from: the registry in packages/engine-client/src/models/store.ts. The smoke test replaces it with a tiny
 * fixture model through `window.__overcutModelRegistry` (set before load).
 */
import { MODEL_REGISTRY, type ModelEntry } from "@app/engine-client";

declare global {
  interface Window { __overcutModelRegistry?: ModelEntry[] }
}

export function modelRegistry(): readonly ModelEntry[] {
  const hook = typeof window !== "undefined" ? window.__overcutModelRegistry : undefined;
  return Array.isArray(hook) ? hook : MODEL_REGISTRY;
}
