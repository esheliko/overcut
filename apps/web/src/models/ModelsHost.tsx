import { Suspense, lazy, useEffect, useState } from "react";
import { OPEN_MODELS_EVENT } from "./manager";

const ModelsDialog = lazy(() => import("./ModelsDialog").then((m) => ({ default: m.ModelsDialog })));

/** Mounted once by the app: shows the Models section when `openModels()` is called (app menu, or a feature whose model is missing). */
export function ModelsHost() {
  const [open, setOpen] = useState<{ id: string | null } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setOpen({ id: (e as CustomEvent<string | null>).detail ?? null });
    window.addEventListener(OPEN_MODELS_EVENT, on);
    return () => window.removeEventListener(OPEN_MODELS_EVENT, on);
  }, []);
  if (!open) return null;
  return <Suspense fallback={null}><ModelsDialog focusId={open.id} onClose={() => setOpen(null)} /></Suspense>;
}
