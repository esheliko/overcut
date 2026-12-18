/// <reference lib="webworker" />
/** Asks the browser which formats it can encode (`probeExportFormats`, `probeTransparentExport`) off the UI thread. Each `isConfigSupported` for a big
 *  picture can hold the thread that asks for tens to hundreds of milliseconds (a software encoder is set up to answer): measured on a 48 MP photo import,
 *  the ahead-of-time probe of every export size added up to ~750 ms of main-thread time. `unavailable`: this browser has no encoder in a Worker, so the
 *  page asks itself. */
import { probeExportFormats, probeTransparentExport } from "@app/engine-client";

export type ProbeReq = { id: number; kind: "formats" | "alpha"; width: number; height: number; fps: number };
export type ProbeRes = { id: number; value?: unknown; unavailable?: true };

const post = (m: ProbeRes) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<ProbeReq>) => {
  const { id, kind, width, height, fps } = e.data;
  if (typeof VideoEncoder === "undefined" || typeof AudioEncoder === "undefined") return post({ id, unavailable: true });
  const size = { width, height, fps };
  (kind === "formats" ? probeExportFormats(size) : probeTransparentExport(size)).then(
    (value) => post({ id, value }),
    () => post({ id, unavailable: true }),
  );
};
