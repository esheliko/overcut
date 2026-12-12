/**
 * Applying a waiting update (M5 MB-05 / XT-07). Pure: the page, the worker and the reload come in as `deps`, so the unit test drives it.
 * Never automatic: it runs only from the person's tap on "Reload". It refuses while an export runs, saves the open project first, then
 * tells the waiting worker to take over and reloads once it has.
 */
export interface ApplyDeps {
  /** True while an export runs (its progress chip or dialog is on screen). */
  exporting(): boolean;
  /** Saves the open project (`overcut:flush-save` listeners); resolves when it is on disk or when the app has nothing to save. */
  flush(): Promise<void>;
  /** Asks the waiting worker to activate; resolves once it controls the page. */
  activate(): Promise<void>;
  reload(): void;
}

export type ApplyResult = "busy" | "reloading" | "failed";

export async function applyUpdate(d: ApplyDeps): Promise<ApplyResult> {
  if (d.exporting()) return "busy";
  try {
    await d.flush();
    // The export may have been started while the save ran.
    if (d.exporting()) return "busy";
    await d.activate();
  } catch {
    return "failed";
  }
  d.reload();
  return "reloading";
}

export const FLUSH_EVENT = "overcut:flush-save";

/** Dispatches the flush event; listeners push their promises into `detail.wait`. A listener that never settles cannot block the update past `ms`. */
export async function flushSaves(target: Pick<EventTarget, "dispatchEvent"> = window, ms = 4000): Promise<void> {
  const wait: Promise<unknown>[] = [];
  target.dispatchEvent(new CustomEvent(FLUSH_EVENT, { detail: { wait } }));
  await Promise.race([Promise.allSettled(wait), new Promise((r) => setTimeout(r, ms))]);
}

/** An export is running while its chip, or its dialog in the running phase, is on the page (apps/web/src/export/ExportDialog*.tsx). */
export const exportRunning = (doc: Pick<Document, "querySelector"> = document): boolean =>
  !!doc.querySelector('[data-testid="export-chip"], [data-testid="export-dialog"][data-phase="running"]');
