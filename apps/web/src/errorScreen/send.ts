/**
 * "Send report" (ADR 0019): posts a report the person chose to send to the app's own `/api/report` (apps/web/server/report.mjs), which files it
 * for the developer. Only ever called from a tap; the report is the same redacted text as "Copy crash report". Pure enough to unit test.
 */
export const REPORT_ENDPOINT = "/api/report";

export type SendResult = { ok: true; issue: number | null } | { ok: false; reason: "offline" | "unavailable" | "refused" };

/** The web app on http(s) can reach its own endpoint; the desktop app (a tauri: or ipc page) has none, so it offers Copy and Save only. */
export function canSendReports(loc: { protocol: string } | undefined = typeof location === "undefined" ? undefined : location): boolean {
  return !!loc && /^https?:$/.test(loc.protocol);
}

export async function sendReport(report: string, note = "", fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  let r: Response;
  try {
    r = await fetchImpl(REPORT_ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ v: 1, report, note: note.slice(0, 1000) }), cache: "no-store" });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (!r.ok) return { ok: false, reason: r.status === 404 || r.status === 405 || r.status >= 500 ? "unavailable" : "refused" };
  try {
    const j = (await r.json()) as { ok?: boolean; issue?: number };
    return j.ok ? { ok: true, issue: typeof j.issue === "number" ? j.issue : null } : { ok: false, reason: "refused" };
  } catch {
    return { ok: false, reason: "unavailable" }; // a page (the app's index.html) instead of the endpoint: not deployed here
  }
}
