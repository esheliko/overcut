import { StrictMode, Suspense, createElement, lazy } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyLocale, initialLocale, I18nProvider, loadLocale } from "./i18n";
import { startNetworkCapture } from "./privacy/networkLog";
import { startUsageCapture } from "./usage/capture";
import { watchInstallPrompt } from "./install";
import { installSelectOnFocus } from "./a11y/selectOnFocus";
import { ErrorBoundary, ForcedError } from "./errorScreen/ErrorScreen";
import { applyAccent, applyTheme, loadAccent, loadPref, redrawWhenFontsLoad } from "./theme/theme";
import "./theme/fonts.css";
import "./theme/tokens.css";
import "./styles.css";
import "./interaction-states.css";
import { UpdateNotice } from "./update/UpdateNotice";
import { markUpdateWaiting, setPending, watchRegistration } from "./update/state";
import { startAppUpdates } from "./update/app";
import { appUpdater } from "@app/engine-client";

// Set theme, language and direction before the first paint so there is no flash of the wrong theme.
applyTheme(loadPref());
applyAccent(loadAccent());
redrawWhenFontsLoad(); // the timeline canvas draws once with the fallback font, then again as soon as Inter is in (same width everywhere)
watchInstallPrompt(); // the browser fires `beforeinstallprompt` early: keep it until the menu can offer it
applyLocale(initialLocale());
installSelectOnFocus(); // EP-10: a number field selects its text on focus
startNetworkCapture(); // the visible network log (Privacy menu, /diagnostics)
startUsageCapture(); // the usage log, only when turned on in Privacy (docs/features/usage-log.md)

// `/#timeline-bench` opens the S8 benchmark page (lazy chunk, not linked from the UI).
const Diagnostics = lazy(() => import("./diagnostics/Diagnostics"));
const onDiagnostics = location.pathname.replace(/\/+$/, "") === "/diagnostics";
const bench = location.hash.startsWith("#timeline-bench") ? lazy(() => import("./TimelineBench").then((m) => ({ default: m.TimelineBench }))) : null;

// `/#export-harness` drives the export pipeline on a synthetic project (M1-022; the real dialog is M1-035).
const harness =
  location.hash === "#export-harness" ? lazy(() => import("./ExportHarness").then((m) => ({ default: m.ExportHarness })))
  // `/#fx-golden`: the EF-20 golden-frame harness (ADR 0022, tests/smoke/fx-golden.spec.ts)
  : location.hash === "#fx-golden" ? lazy(() => import("./FxGolden").then((m) => ({ default: m.FxGolden })))
  // `/#transitions`: the transition picker alone (M4 T1-05, tests/smoke/transitions.spec.ts)
  : location.hash === "#transitions" ? lazy(() => import("./transitions/TransitionsHarness").then((m) => ({ default: m.TransitionsHarness })))
  : null;

// Test-only: `?e2e&force-error=<ms>` makes the app fail after <ms> so the error screen can be checked (tests/smoke/error-screen.spec.ts).
const params = new URLSearchParams(location.search);
const forced = params.has("e2e") && params.has("force-error") ? Number(params.get("force-error")) || 0 : null;

// A chosen translation (the Language setting) loads first, so the app never flashes English (English: nothing to wait for).
void loadLocale(initialLocale()).then(() => {
  applyLocale(initialLocale());
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {bench ? <Suspense fallback={null}>{createElement(bench)}</Suspense> : harness ? <Suspense fallback={null}>{createElement(harness)}</Suspense> : <I18nProvider>{onDiagnostics ? <Suspense fallback={null}><Diagnostics /></Suspense> : <ErrorBoundary>{forced !== null && <ForcedError delay={forced} />}<App /><UpdateNotice /></ErrorBoundary>}</I18nProvider>}
    </StrictMode>,
  );
});

// The Android app has no service worker (its files are inside the APK): it updates itself through the shell (update/app.ts).
const updater = appUpdater();
if (updater) addEventListener("load", () => void startAppUpdates(updater).catch(() => undefined));

if ("serviceWorker" in navigator && import.meta.env.PROD && !("__TAURI_INTERNALS__" in window)) {
  addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").then((reg) => { watchRegistration(reg, navigator.serviceWorker); return cacheLoadedAssets(); }).catch(() => undefined));
}

/**
 * First visit: files loaded before the service worker took control (the JS chunks, the engine .wasm) never passed through it, so they are
 * not in its cache and the app would not start offline. Once it controls the page, re-request each same-origin file the page has loaded or
 * loads later (served from the HTTP cache, no new download) so the worker stores it. Best effort; offline use is checked by tests/smoke/network.spec.ts.
 */
async function cacheLoadedAssets(): Promise<void> {
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise<void>((done) => navigator.serviceWorker.addEventListener("controllerchange", () => done(), { once: true }));
  const seen = new Set<string>();
  // buffered: also the files loaded before this point; the engine chunks arrive a little later, so keep observing
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (new URL(e.name).origin !== location.origin || seen.has(e.name)) continue;
      seen.add(e.name);
      void fetch(e.name).catch(() => undefined);
    }
  }).observe({ type: "resource", buffered: true });
}

// Smoke tests (`?e2e`): show the "new version is ready" line without building a second version of the app.
if (params.has("e2e")) {
  (window as unknown as { __overcutUpdateWaiting: () => void }).__overcutUpdateWaiting = () => markUpdateWaiting({ postMessage: () => undefined } as unknown as ServiceWorker);
  // The Android app's Install line (a new version that needs a newer Android part), shown without an APK.
  (window as unknown as { __overcutUpdateInstall: (phase?: "ready" | "downloading" | "allow" | "failed") => void }).__overcutUpdateInstall = (phase = "ready") =>
    setPending({ kind: "install", phase, progress: 0.4, install: () => undefined });
}
