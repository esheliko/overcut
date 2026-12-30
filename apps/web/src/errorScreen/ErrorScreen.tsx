import { Component, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { buildCrashReport, currentSaveStatus, keepReport, messageOf, noteProblem, startCrashCapture, workState, type CrashInfo } from "./crash";
import { usageCrash } from "../usage/capture";
import { ReportActions } from "./ReportActions";

/** The calm screen shown when the app cannot continue. No stack trace here: it goes into the saved or copied report (T3-04). */
export function ErrorScreen({ crash }: { crash: CrashInfo }) {
  const { t } = useI18n();
  const work = workState(currentSaveStatus());
  // "Keep crash reports on this device" (off by default): the report without file names is kept locally, once per crash.
  useEffect(() => { keepReport(buildCrashReport(crash), messageOf(crash.error), crash.at); usageCrash(crash.source, crash.error); }, [crash]);
  return (
    <main className="crash" data-testid="error-screen" role="alert">
      <h1>{t("crash.title")}</h1>
      <p>{t("crash.body")}</p>
      <p className={`crash-work ${work}`} data-testid="crash-work" data-state={work}>{t(`crash.work.${work}`)}</p>
      <div className="crash-actions">
        <button className="primary" data-testid="crash-reload" onClick={() => location.reload()}>{t("crash.reload")}</button>
      </div>
      <ReportActions build={(names, caps) => buildCrashReport(crash, caps, { includeFileNames: names })} />
      <p className="crash-muted">{t("crash.privacy")}</p>
    </main>
  );
}

type Fatal = CrashInfo | null;
const BENIGN = /ResizeObserver loop/i;

/**
 * The top-level boundary: a render error, an uncaught exception, or `reportFatal` (engine or worker failure) swaps the app for `ErrorScreen`.
 * An unhandled promise rejection is recorded for the report but does not stop the app (a failed import is not a crash).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { fatal: Fatal }> {
  override state: { fatal: Fatal } = { fatal: null };
  static getDerivedStateFromError(error: unknown): { fatal: Fatal } { return { fatal: { source: "render", error, at: new Date() } }; }
  override componentDidMount(): void {
    startCrashCapture(); // the last actions and log lines, for the report (sent only if the person taps Send report)
    addEventListener("error", this.onError);
    addEventListener("unhandledrejection", this.onRejection);
    fatalListener = (crash) => this.setState((s) => (s.fatal ? s : { fatal: crash }));
  }
  override componentWillUnmount(): void {
    removeEventListener("error", this.onError);
    removeEventListener("unhandledrejection", this.onRejection);
    fatalListener = null;
  }
  private onError = (ev: ErrorEvent) => {
    if (BENIGN.test(ev.message)) return;
    this.setState((s) => (s.fatal ? s : { fatal: { source: "uncaught", error: ev.error ?? ev.message, at: new Date() } }));
  };
  private onRejection = (ev: PromiseRejectionEvent) => noteProblem("unhandled-rejection", ev.reason);
  override render(): ReactNode { return this.state.fatal ? <ErrorScreen crash={this.state.fatal} /> : this.props.children; }
}

let fatalListener: ((c: CrashInfo) => void) | null = null;
/** For failures that are not thrown through React: the engine could not start, a Worker died. Shows the error screen. */
export function reportFatal(source: string, error: unknown): void { fatalListener?.({ source, error, at: new Date() }); }

/** Test-only (`?e2e&force-error=<ms>`): throws while rendering after a delay, so smoke tests and screenshots can see the screen with the app running. */
export function ForcedError({ delay }: { delay: number }): null {
  const [boom, setBoom] = useState(false);
  // The clock starts once the engine is up (it starts after the first paint, so on a slow machine that is later than page load): the screen is seen with the app running, as the tests expect.
  useEffect(() => {
    let id = 0;
    const began = Date.now();
    const wait = window.setInterval(() => {
      if (!document.querySelector("[data-testid=engine][data-backend]") && Date.now() - began < 20_000) return;
      window.clearInterval(wait);
      id = window.setTimeout(() => setBoom(true), delay);
    }, 50);
    return () => { window.clearInterval(wait); window.clearTimeout(id); };
  }, [delay]);
  if (boom) throw new Error("Forced test error (force-error)");
  return null;
}
