/**
 * Sending the usage log (docs/features/usage-log.md, ADR 0025): by default (unless this person tapped Stop sending), each time they leave
 * OverCut the lines logged since the last send go to `/api/report` (apps/web/server/report.mjs), which writes them to a private repository.
 * Nothing new (or only leaving and coming back), nothing sent; an automated browser (tests, journey checks on the live site) never sends.
 * A send while the page closes is small (a keepalive request) and may be lost; whatever was not confirmed goes again at the next open, so a
 * piece can arrive twice: each piece carries its visit id and line offset (`from`), and readers join them by that. Unit tested with a fake fetch.
 */
import type { UsageLog, Visit } from "./usageLog";

/** The live site's endpoint, for the phone and desktop apps (their pages are not served by it). */
export const LIVE_ENDPOINT = "https://overcut-brown.vercel.app/api/report";
/** One request at an open stays under the server's 512 KB cap. */
export const MAX_UPLOAD_CHARS = 400_000;
/** A request sent while the page closes: browsers keep at most 64 KB of such requests in flight. */
export const MAX_EXIT_CHARS = 60_000;
/** At an open, at most this many requests (a full log is about one); the rest waits for the next exit or open. */
const MAX_REQUESTS = 3;

/** The web app posts to its own site; the app shells (tauri: or tauri.localhost pages) post to the live site. */
export function usageEndpoint(loc: { protocol: string; host: string } | undefined = typeof location === "undefined" ? undefined : location): string | null {
  if (!loc) return null;
  if (/^(tauri|ipc):$/.test(loc.protocol) || /^(tauri|ipc)\.localhost$/.test(loc.host)) return LIVE_ENDPOINT;
  return /^https?:$/.test(loc.protocol) ? "/api/report" : null;
}

const bodyOf = (device: string, vs: readonly Visit[]) => JSON.stringify({ v: 1, kind: "usage", device, visits: vs }); // `{"v":1,"kind":"usage"` first: the server tells it from a report by that

/**
 * The pieces in requests under `cap`, oldest first. A piece too large for one request is cut into shorter runs of lines (each with its own
 * offset), so nothing is left behind for being big.
 */
export function batches(device: string, pieces: readonly Visit[], cap = MAX_UPLOAD_CHARS): { body: string; pieces: Visit[] }[] {
  const out: { body: string; pieces: Visit[] }[] = [];
  let cur: Visit[] = [];
  const push = () => { if (cur.length > 0) { out.push({ body: bodyOf(device, cur), pieces: cur }); cur = []; } };
  for (const p of pieces) {
    let rest = p;
    while (rest.lines.length > 0) {
      if (bodyOf(device, [...cur, rest]).length <= cap) { cur.push(rest); break; }
      // Fit as many lines as the room left allows (binary search); with no room, start a new request first.
      let lo = 0, hi = rest.lines.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (bodyOf(device, [...cur, { ...rest, lines: rest.lines.slice(0, mid) }]).length <= cap) lo = mid; else hi = mid - 1;
      }
      if (lo === 0) { if (cur.length === 0) break; push(); continue; } // one line larger than the cap cannot be sent
      cur.push({ ...rest, lines: rest.lines.slice(0, lo) });
      push();
      rest = { ...rest, from: (rest.from ?? 0) + lo, lines: rest.lines.slice(lo) };
    }
  }
  push();
  return out;
}

/** A send on leaving waits this long after the last one (quick app switches); what it skips goes at the next leave or open. Keeps Vercel CPU small. */
export const EXIT_GAP_MS = 3 * 60_000;
/** Lines that alone are not worth a request (switching apps back and forth); they go with the next real send. */
const QUIET = new Set(["hidden", "shown"]);

export type UploadResult = "off" | "nothing" | "offline" | "sent" | "failed";

/**
 * Sends what is new. `exit`: the page is closing (one small keepalive request). Never throws. What the server confirms is marked sent; the
 * rest goes next time.
 */
export async function sendNew(log: UsageLog, opts: { exit?: boolean; now?: number; fetchImpl?: typeof fetch; endpoint?: string | null; online?: boolean; automated?: boolean } = {}): Promise<UploadResult> {
  try {
    const endpoint = opts.endpoint === undefined ? usageEndpoint() : opts.endpoint;
    const automated = opts.automated ?? (typeof navigator !== "undefined" && navigator.webdriver === true);
    if (!log.uploads() || !endpoint || automated) return "off";
    log.flush();
    const due = log.unsent();
    if (due.every((v) => v.lines.every((l) => QUIET.has(l[1])))) return "nothing";
    const last = Date.parse(log.sent().ok);
    if (opts.exit && Number.isFinite(last) && (opts.now ?? Date.now()) - last < EXIT_GAP_MS) return "nothing";
    if (opts.online === false || (opts.online === undefined && typeof navigator !== "undefined" && navigator.onLine === false)) return "offline";
    const device = log.file().device;
    if (!device) return "off";
    let sent = 0;
    for (const { body, pieces } of batches(device, due, opts.exit ? MAX_EXIT_CHARS : MAX_UPLOAD_CHARS).slice(0, opts.exit ? 1 : MAX_REQUESTS)) {
      try {
        // text/plain keeps it a simple request (no preflight), which a keepalive request from the app shells needs; the server reads the text.
        const r = await (opts.fetchImpl ?? fetch)(endpoint, { method: "POST", headers: { "content-type": "text/plain;charset=UTF-8" }, body, cache: "no-store", keepalive: !!opts.exit });
        const j = (await r.json().catch(() => null)) as { ok?: boolean } | null;
        if (!r.ok || !j?.ok) break;
        log.markSent(pieces, new Date(opts.now ?? Date.now()).toISOString());
        sent++;
      } catch { break; }
    }
    return sent > 0 ? "sent" : "failed";
  } catch { return "failed"; }
}
