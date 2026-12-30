/**
 * The usage log's daily upload (docs/features/usage-log.md, ADR 0025): at most once a day, and only where the person turned the log on under the
 * text that says it uploads, the finished visits not sent yet go to `/api/report` (apps/web/server/report.mjs), which writes them to a private
 * repository. A failed try (offline, not set up) waits for the next day; the visits stay on the device either way. Unit tested with a fake fetch.
 */
import type { UsageLog, Visit } from "./usageLog";

/** The live site's endpoint, for the phone and desktop apps (their pages are not served by it). */
export const LIVE_ENDPOINT = "https://overcut-brown.vercel.app/api/report";
/** One request stays under the server's 512 KB cap. */
export const MAX_UPLOAD_CHARS = 400_000;

/** The web app posts to its own site; the app shells (tauri: or tauri.localhost pages) post to the live site. */
export function usageEndpoint(loc: { protocol: string; host: string } | undefined = typeof location === "undefined" ? undefined : location): string | null {
  if (!loc) return null;
  if (/^(tauri|ipc):$/.test(loc.protocol) || /^(tauri|ipc)\.localhost$/.test(loc.host)) return LIVE_ENDPOINT;
  return /^https?:$/.test(loc.protocol) ? "/api/report" : null;
}

/** The day as the upload counts it (UTC, so a device that changes time zone does not upload twice). */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Visits in requests under the size cap, oldest first; a single visit larger than the cap is left for nobody (it cannot be stored). */
export function batches(device: string, visits: readonly Visit[], cap = MAX_UPLOAD_CHARS): string[] {
  const out: string[] = [];
  let cur: Visit[] = [];
  const body = (vs: Visit[]) => JSON.stringify({ v: 1, kind: "usage", device, visits: vs }); // `{"v":1,"kind":"usage"` first: the server tells it from a report by that
  for (const v of visits) {
    if (body([v]).length > cap) continue;
    if (cur.length > 0 && body([...cur, v]).length > cap) { out.push(body(cur)); cur = []; }
    cur.push(v);
  }
  if (cur.length > 0) out.push(body(cur));
  return out;
}

export type UploadResult = "off" | "done-today" | "nothing" | "offline" | "sent" | "failed";

/**
 * Uploads what is due. `now` and `fetchImpl` for tests. Never throws. At most three requests per day (a full log is about 400 K characters, one
 * request); whatever fails is tried again the next day.
 */
export async function uploadDue(log: UsageLog, opts: { now?: number; fetchImpl?: typeof fetch; endpoint?: string | null; online?: boolean } = {}): Promise<UploadResult> {
  try {
    const now = opts.now ?? Date.now();
    const endpoint = opts.endpoint === undefined ? usageEndpoint() : opts.endpoint;
    if (!log.uploads() || !endpoint) return "off";
    const day = dayOf(now);
    if (log.sent().day === day) return "done-today";
    const due = log.unsent();
    if (due.length === 0) return "nothing";
    if (opts.online === false || (opts.online === undefined && typeof navigator !== "undefined" && navigator.onLine === false)) return "offline";
    const device = log.file().device;
    if (!device) return "off";
    const stored: string[] = [];
    let failed = false;
    for (const body of batches(device, due).slice(0, 3)) {
      try {
        const r = await (opts.fetchImpl ?? fetch)(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store" });
        const j = (await r.json().catch(() => null)) as { ok?: boolean; visits?: unknown } | null;
        if (r.ok && j?.ok && Array.isArray(j.visits)) stored.push(...j.visits.filter((x): x is string => typeof x === "string"));
        else { failed = true; break; }
      } catch { failed = true; break; }
    }
    log.markSent(day, stored);
    return failed && stored.length === 0 ? "failed" : "sent";
  } catch { return "failed"; }
}
