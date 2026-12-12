/**
 * The effect catalogue for the UI (`Engine.effects.catalog()`): the same Rust manifests on every backend. The shell hands over the engine once
 * it is ready; panels read the list with `useEffectCatalog`. Until then it is empty (the panel says so), never an error.
 */
import { useEffect, useState } from "react";
import type { Engine, EffectManifest } from "@app/engine-client";

let loaded: readonly EffectManifest[] | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Called by the shell when the engine is ready. Safe to call again with the same engine. */
export function provideEffectsEngine(engine: Pick<Engine, "effects">): void {
  if (loaded || pending) return;
  pending = engine.effects.catalog().then(
    (m) => { loaded = m; listeners.forEach((f) => f()); },
    () => { pending = null; }, // fail soft: the panel stays empty; the next call retries
  );
}

export function useEffectCatalog(): readonly EffectManifest[] {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return loaded ?? [];
}

/** The catalogue as loaded so far (empty until the engine answered), for code outside React (the palette's effect commands). */
export const catalogNow = (): readonly EffectManifest[] => loaded ?? [];

/** For tests: what the next `useEffectCatalog` sees. */
export function setEffectCatalogForTest(m: readonly EffectManifest[] | null): void {
  loaded = m;
  pending = m ? Promise.resolve() : null;
  listeners.forEach((f) => f());
}
