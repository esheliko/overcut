// "Send report" endpoint (ADR 0019, docs/features/error-screen.md): the one server part of OverCut. A Vercel Node function at /api/report,
// copied into the deploy by scripts/vercel-output.mjs. The person taps "Send report"; the app posts the same redacted JSON report that
// "Copy crash report" gives (error, stack, app version, device and browser; never media, project data or file names). This turns it into a
// GitHub issue on the app's repository when OVERCUT_REPORT_TOKEN is set (a fine-grained token with Issues: write on that repository only), and
// always writes it to the function log. No dependencies; a report costs a few milliseconds of CPU.

// It also takes the usage log's uploads, sent each time a person leaves OverCut unless they tapped Stop sending (docs/features/usage-log.md): `{ v: 1, kind: 'usage', ... }` is written as one JSON file
// to the private repository USAGE_REPO with OVERCUT_USAGE_TOKEN (a fine-grained token with Contents: write on that repository only). Kept in
// this one function so the deploy needs no second one.

export const REPO = 'esheliko/overcut';
export const LABEL = 'error-report';
export const MAX_BODY = 48 * 1024;
/** A usage upload is bigger than a report (a day of visits); the client splits anything larger. */
export const MAX_USAGE_BODY = 512 * 1024;
export const USAGE_REPO = 'esheliko/overcut-usage';
/** Per running instance and address: a family on one Wi-Fi sends a small piece each time someone leaves the app; this only stops a loop. */
export const USAGE_LIMITS = { perIpPerHour: 120 };
const MAX_REPORT = 40 * 1024;
const MAX_NOTE = 1000;
/** Per running instance (there is no shared store): enough for a family, a ceiling against a runaway loop. */
export const LIMITS = { perIpPer10Min: 5, perInstancePerHour: 60 };

const hits = new Map(); // ip -> timestamps (ms)
let hourly = [];
const usageHits = new Map(); // ip -> timestamps (ms)
export const resetLimits = () => { hits.clear(); hourly = []; usageHits.clear(); };

const oneLine = (s, n) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/** GitHub must never ping anyone or render markup from report text: break `@name` and keep text inside fences. */
const quiet = (s) => String(s).replace(/@/g, '@\u200b').replace(/```/g, "'''");

function limited(ip, now) {
  hourly = hourly.filter((t) => now - t < 3600_000);
  const mine = (hits.get(ip) ?? []).filter((t) => now - t < 600_000);
  if (mine.length >= LIMITS.perIpPer10Min || hourly.length >= LIMITS.perInstancePerHour) { hits.set(ip, mine); return true; }
  mine.push(now);
  hits.set(ip, mine);
  hourly.push(now);
  return false;
}

/** Same site only: the app's own page (any deployment of it) or the desktop app. Anything else is refused. */
export function allowedOrigin(origin, host) {
  if (!origin) return false;
  if (/^(tauri:\/\/localhost|https?:\/\/(tauri|ipc)\.localhost)$/.test(origin)) return true;
  try { return new URL(origin).host === host; } catch { return false; }
}

function usageLimited(ip, now) {
  const mine = (usageHits.get(ip) ?? []).filter((t) => now - t < 3600_000);
  if (mine.length >= USAGE_LIMITS.perIpPerHour) { usageHits.set(ip, mine); return true; }
  mine.push(now);
  usageHits.set(ip, mine);
  return false;
}

const USAGE_KINDS = new Set(['screen', 'tap', 'key', 'edit', 'undo', 'redo', 'error', 'freeze', 'ready', 'media', 'hidden', 'shown', 'wait', 'slow', 'scroll', 'turns', 'zoom']);
const WORD = /^[A-Za-z0-9#+_. -]{0,80}$/;
const FIELD = /^[A-Za-z0-9._+-]{0,40}$/;

/**
 * Checks a usage upload line by line: only the shapes the app writes (names made of plain words, numbers), so nothing else can be stored in the
 * private repository through this door. Returns the clean upload or a reason.
 */
export function parseUsage(body) {
  if (typeof body.device !== 'string' || !/^[A-Za-z0-9-]{6,40}$/.test(body.device)) return { error: 'no device' };
  if (!Array.isArray(body.visits) || body.visits.length === 0 || body.visits.length > 60) return { error: 'no visits' };
  const visits = [];
  for (const v of body.visits) {
    if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !/^[A-Za-z0-9-]{6,40}$/.test(v.id)) return { error: 'bad visit' };
    if (!Number.isFinite(v.start) || !Number.isFinite(v.end) || !Array.isArray(v.lines) || v.lines.length > 2000) return { error: 'bad visit' };
    const info = {};
    for (const k of ['app', 'shell', 'form', 'os', 'browser', 'lang']) {
      info[k] = typeof v[k] === 'string' && FIELD.test(v[k]) ? v[k] : '?';
    }
    const lines = [];
    for (const l of v.lines) {
      if (!Array.isArray(l) || l.length < 3 || l.length > 4 || !Number.isFinite(l[0]) || !USAGE_KINDS.has(l[1]) || typeof l[2] !== 'string' || (l.length === 4 && !Number.isFinite(l[3]))) return { error: 'bad line' };
      const name = WORD.test(l[2]) ? l[2] : '?'; // a key such as "/" is fine to drop; nothing but plain words is stored
      lines.push(l.length === 4 ? [l[0], l[1], name, l[3]] : [l[0], l[1], name]);
    }
    visits.push({ id: v.id, start: v.start, end: v.end, ...info, ...(Number.isInteger(v.from) && v.from >= 0 ? { from: v.from } : {}), lines, ...(Number.isFinite(v.dropped) ? { dropped: v.dropped } : {}) });
  }
  return { device: body.device, visits };
}

/** Where one upload goes in the private repository: `logs/2026-12-30/<device>-<time>.json`, one new file per upload (never overwritten). */
export function usagePath(device, now) {
  const iso = new Date(now).toISOString();
  return `logs/${iso.slice(0, 10)}/${device}-${iso.slice(11, 19).replace(/:/g, '')}${String(now % 1000).padStart(3, '0')}.json`;
}

async function handleUsage(req, body, env, deps, now) {
  const log = deps.log ?? console.log;
  if (req.body.length > MAX_USAGE_BODY) return { status: 413, json: { ok: false, error: 'too large' } };
  const u = parseUsage(body);
  if (u.error) return { status: 400, json: { ok: false, error: u.error } };
  if (usageLimited(req.ip || 'unknown', now)) return { status: 429, json: { ok: false, error: 'too many uploads, try again later' } };
  const token = env.OVERCUT_USAGE_TOKEN;
  // Without the token nothing is kept anywhere (the function log is public to no one, but it keeps only an hour): the app keeps the visits and tries again another day.
  if (!token) { log(`overcut-usage not set up (${u.visits.length} visits refused)`); return { status: 503, json: { ok: false, error: 'not set up' } }; }
  const path = usagePath(u.device, now);
  const file = JSON.stringify({ overcut_usage_log: 1, device: u.device, received: new Date(now).toISOString(), visits: u.visits });
  try {
    const r = await (deps.fetch ?? fetch)(`https://api.github.com/repos/${USAGE_REPO}/contents/${path}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'overcut-usage', 'x-github-api-version': '2022-11-28' },
      body: JSON.stringify({ message: `usage: ${u.device} ${u.visits.length} visits`, content: Buffer.from(file, 'utf8').toString('base64') }),
    });
    if (!r.ok) { log(`overcut-usage github ${r.status}`); return { status: 502, json: { ok: false, error: 'could not store' } }; }
    log(`overcut-usage stored ${path} (${u.visits.length} visits)`);
    return { status: 200, json: { ok: true, stored: path, visits: u.visits.map((v) => v.id) } };
  } catch (e) {
    log(`overcut-usage github failed ${e instanceof Error ? e.message : String(e)}`);
    return { status: 502, json: { ok: false, error: 'could not store' } };
  }
}

/** Validates the posted body. Returns the parsed report or a reason. */
export function parseBody(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return { error: 'empty body' };
  if (raw.length > MAX_BODY) return { error: 'too large' };
  let body;
  try { body = JSON.parse(raw); } catch { return { error: 'not JSON' }; }
  if (!body || typeof body !== 'object' || body.v !== 1) return { error: 'unknown format' };
  if (typeof body.report !== 'string' || body.report.length > MAX_REPORT) return { error: 'no report' };
  let report;
  try { report = JSON.parse(body.report); } catch { return { error: 'report is not JSON' }; }
  if (!report || typeof report !== 'object' || report.overcut_crash_report !== 1) return { error: 'not an OverCut report' };
  const note = typeof body.note === 'string' ? body.note.slice(0, MAX_NOTE) : '';
  return { report, text: body.report, note };
}

/** The issue: a short title from the error, the report pretty-printed in a fence. */
export function issueFor(report, text, note) {
  const source = oneLine(report.source, 30) || 'unknown';
  const message = oneLine(report.error?.message, 90) || 'no message';
  const device = report.device && typeof report.device === 'object' ? report.device : {};
  let pretty = text;
  try { pretty = JSON.stringify(report, null, 2); } catch { /* keep the text as sent */ }
  const lines = [
    `Sent from the app's **Send report** button (${oneLine(report.at, 30)}).`,
    '',
    `- Where: \`${quiet(source)}\``,
    `- Error: \`${quiet(message)}\``,
    `- App: \`${quiet(oneLine(device.app, 60) || 'unknown')}\``,
    `- Browser: \`${quiet(oneLine(device.ua, 200) || 'unknown')}\``,
  ];
  if (note) lines.push('', 'What they were doing (their words):', '', '```text', quiet(note), '```');
  lines.push('', '<details open><summary>Report</summary>', '', '```json', quiet(pretty), '```', '', '</details>');
  return { title: `Error report: ${source}: ${message}`.slice(0, 200), body: lines.join('\n'), labels: [LABEL] };
}

/**
 * The whole request, without Node's request object (unit tested): `req` = { method, origin, host, ip, body }. `deps.fetch` reaches GitHub,
 * `deps.log` is the function log. Returns { status, json }.
 */
export async function handle(req, env = {}, deps = {}) {
  const log = deps.log ?? console.log;
  const now = deps.now ?? Date.now();
  if (req.method === 'OPTIONS') return { status: 204, json: null };
  if (req.method !== 'POST') return { status: 405, json: { ok: false, error: 'POST only' } };
  if (!allowedOrigin(req.origin, req.host)) return { status: 403, json: { ok: false, error: 'wrong origin' } };
  if (typeof req.body === 'string' && req.body.startsWith('{"v":1,"kind":"usage"')) {
    let body;
    try { body = JSON.parse(req.body); } catch { return { status: 400, json: { ok: false, error: 'not JSON' } }; }
    return handleUsage(req, body, env, deps, now);
  }
  const parsed = parseBody(req.body);
  if (parsed.error) return { status: 400, json: { ok: false, error: parsed.error } };
  if (limited(req.ip || 'unknown', now)) return { status: 429, json: { ok: false, error: 'too many reports, try again later' } };

  const issue = issueFor(parsed.report, parsed.text, parsed.note);
  // The log keeps every report even without a token (Vercel keeps function logs for a short time); long lines are split so none is cut.
  log(`overcut-report ${issue.title}`);
  for (let i = 0; i < parsed.text.length; i += 3500) log(`overcut-report-part ${i / 3500} ${parsed.text.slice(i, i + 3500)}`);
  if (parsed.note) log(`overcut-report-note ${oneLine(parsed.note, MAX_NOTE)}`);

  const token = env.OVERCUT_REPORT_TOKEN;
  if (!token) return { status: 200, json: { ok: true, stored: 'log' } };
  try {
    const r = await (deps.fetch ?? fetch)(`https://api.github.com/repos/${REPO}/issues`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'overcut-report', 'x-github-api-version': '2022-11-28' },
      body: JSON.stringify(issue),
    });
    if (!r.ok) { log(`overcut-report github ${r.status}`); return { status: 200, json: { ok: true, stored: 'log' } }; }
    const made = await r.json();
    return { status: 200, json: { ok: true, stored: 'issue', issue: made.number } };
  } catch (e) {
    log(`overcut-report github failed ${e instanceof Error ? e.message : String(e)}`);
    return { status: 200, json: { ok: true, stored: 'log' } };
  }
}

/** Vercel's Node entry point. */
export default async function handler(req, res) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_USAGE_BODY) { res.statusCode = 413; res.setHeader('content-type', 'application/json'); res.end('{"ok":false,"error":"too large"}'); return; }
    chunks.push(c);
  }
  const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  const out = await handle({
    method: req.method,
    origin: req.headers.origin,
    host: req.headers['x-forwarded-host'] ?? req.headers.host,
    ip: fwd || req.socket?.remoteAddress,
    body: Buffer.concat(chunks).toString('utf8'),
  }, process.env);
  res.statusCode = out.status;
  res.setHeader('cache-control', 'no-store');
  // The phone and desktop apps post from their own origin (tauri.localhost): allow exactly the origins `allowedOrigin` accepts.
  const origin = req.headers.origin;
  if (origin && allowedOrigin(origin, req.headers['x-forwarded-host'] ?? req.headers.host)) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type');
    res.setHeader('vary', 'origin');
  }
  if (out.json === null) { res.end(); return; }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(out.json));
}
