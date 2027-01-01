import assert from "node:assert/strict";
import { test } from "node:test";
import { KEY_UPLOAD, createUsageLog, type Store, type Visit, type VisitInfo } from "../../apps/web/src/usage/usageLog";
import { EXIT_GAP_MS, LIVE_ENDPOINT, MAX_EXIT_CHARS, batches, sendNew, usageEndpoint } from "../../apps/web/src/usage/upload";
// @ts-expect-error plain .mjs function, no types
import { USAGE_REPO, handle, parseUsage, resetLimits, usagePath } from "../../apps/web/server/report.mjs";

const memStore = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, String(v)), removeItem: (k) => void data.delete(k) };
};
const info = (): VisitInfo => ({ app: "0.5.0", shell: "browser", form: "phone", os: "android", browser: "chrome", lang: "he" });
const DAY = Date.parse("2026-12-30T10:00:00Z");
const EP = { endpoint: "/api/report", online: true, automated: false } as const;
/** A clock for sends, past the gap between sends on leaving each time it is read. */
let clock = DAY;
const later = () => (clock += EXIT_GAP_MS + 1000);

/** Two earlier visits (page loads) and the log of this one; sending is on by default, stopped when `send` is false. */
function withVisits(store = memStore(), send = true) {
  let t = DAY - 3 * 3600_000;
  for (let i = 0; i < 2; i++) {
    const log = createUsageLog({ store, info, now: () => t });
    if (i === 0 && !send) log.stopUpload();
    log.record("tap", "export-go"); t += 1000; log.record("edit", "split");
    log.flush();
    t += 3600_000;
  }
  const log = createUsageLog({ store, info, now: () => t });
  return { store, log, tick: (ms: number) => { t += ms; } };
}

type Sent = { body: string; keepalive: boolean; type: string };
const okFetch = (seen: Sent[]) => (async (_url: string, init: { body: string; keepalive?: boolean; headers: Record<string, string> }) => {
  seen.push({ body: init.body, keepalive: !!init.keepalive, type: init.headers["content-type"]! });
  const ids = (JSON.parse(init.body) as { visits: { id: string }[] }).visits.map((v) => v.id);
  return { ok: true, status: 200, json: async () => ({ ok: true, visits: ids }) };
}) as unknown as typeof fetch;
const pieces = (b: string) => (JSON.parse(b) as { visits: Visit[] }).visits;

test("on leaving, only the lines since the last send go, once; nothing new, nothing sent", async () => {
  const { store, log } = withVisits();
  log.record("tap", "menu-open"); // this visit, in progress
  const seen: Sent[] = [];
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "sent");
  assert.equal(seen.length, 1);
  assert.ok(seen[0]!.body.startsWith('{"v":1,"kind":"usage","device":'));
  assert.equal(seen[0]!.keepalive, true);
  assert.match(seen[0]!.type, /^text\/plain/); // a simple request: no preflight from the app shells
  assert.equal(pieces(seen[0]!.body).length, 3);
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "nothing");
  // More happens in the same visit: only the new line goes, with its offset.
  log.record("edit", "trim_out");
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "sent");
  const [p] = pieces(seen[1]!.body);
  assert.equal(p!.from, 1);
  assert.deepEqual(p!.lines.map((l) => l[2]), ["trim_out"]);
  assert.equal(store.data.get(KEY_UPLOAD), undefined); // never asked: sent by default
  assert.ok(log.sent().ok);
});

test("a send that fails or is lost goes again next time", async () => {
  const { log } = withVisits();
  const down = (async () => ({ ok: false, status: 503, json: async () => ({ ok: false, error: "not set up" }) })) as unknown as typeof fetch;
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: down }), "failed");
  assert.equal(log.unsent().length, 2);
  const seen: Sent[] = [];
  assert.equal(await sendNew(log, { ...EP, now: later(), fetchImpl: okFetch(seen) }), "sent"); // the next open
  assert.equal(seen[0]!.keepalive, false);
  assert.equal(log.unsent().length, 0);
});

test("sent by default; Stop sending is kept across visits, and Send it again resumes", async () => {
  const store = memStore();
  const { log } = withVisits(store, false);
  const seen: Sent[] = [];
  assert.equal(log.enabled(), true);
  assert.equal(log.uploads(), false);
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "off");
  assert.equal(createUsageLog({ store, info }).uploads(), false); // a new visit stays stopped
  log.startUpload();
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "sent");
  log.stopUpload();
  log.record("tap", "export-go");
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "off");
  assert.equal(seen.length, 1);
});

test("leaving and coming back alone sends nothing; an automated browser never sends", async () => {
  const { log } = withVisits();
  const seen: Sent[] = [];
  assert.equal(await sendNew(log, { ...EP, automated: true, now: later(), fetchImpl: okFetch(seen) }), "off");
  assert.equal(await sendNew(log, { ...EP, now: later(), fetchImpl: okFetch(seen) }), "sent");
  log.record("hidden"); log.record("shown"); log.record("hidden");
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "nothing");
  log.record("edit", "split");
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "sent");
  assert.deepEqual(pieces(seen[1]!.body)[0]!.lines.map((l) => l[1]), ["hidden", "shown", "hidden", "edit"]);
  assert.equal(seen.length, 2);
  // Leaving again within 3 minutes of a send waits (quick app switches); the next open or a later leave sends it.
  log.record("edit", "trim_out");
  assert.equal(await sendNew(log, { ...EP, exit: true, now: clock + 60_000, fetchImpl: okFetch(seen) }), "nothing");
  assert.equal(await sendNew(log, { ...EP, now: clock + 60_000, fetchImpl: okFetch(seen) }), "sent");
});

test("offline and no endpoint send nothing", async () => {
  const seen: Sent[] = [];
  const { log } = withVisits();
  assert.equal(await sendNew(log, { ...EP, online: false, fetchImpl: okFetch(seen) }), "offline");
  assert.equal(await sendNew(log, { ...EP, endpoint: null, fetchImpl: okFetch(seen) }), "off");
  assert.equal(seen.length, 0);
});

test("the endpoint: own site on the web, the live site from the app shells", () => {
  assert.equal(usageEndpoint({ protocol: "https:", host: "overcut-brown.vercel.app" }), "/api/report");
  assert.equal(usageEndpoint({ protocol: "http:", host: "tauri.localhost" }), LIVE_ENDPOINT);
  assert.equal(usageEndpoint({ protocol: "tauri:", host: "localhost" }), LIVE_ENDPOINT);
  assert.equal(usageEndpoint({ protocol: "file:", host: "" }), null);
});

test("batches stay under the cap and cut a long visit into pieces with offsets", async () => {
  const { log } = withVisits();
  for (let i = 0; i < 1500; i++) log.record("edit", i % 2 ? "split" : "move_clip");
  const vs = log.unsent();
  const all = batches("dev-123456", vs);
  assert.equal(all.length, 1);
  const small = batches("dev-123456", vs, MAX_EXIT_CHARS / 10);
  assert.ok(small.length > 2);
  for (const b of small) assert.ok(b.body.length <= MAX_EXIT_CHARS / 10);
  // Every line is in exactly one piece, in order.
  const big = vs.find((v) => v.lines.length >= 1500)!;
  const got = small.flatMap((b) => b.pieces).filter((p) => p.id === big.id);
  let next = 0;
  for (const p of got) { assert.equal(p.from, next); next += p.lines.length; }
  assert.equal(next, big.lines.length);
  // A send on leaving is one request under 60 KB (even a full log of short names fits); anything left goes at the next open.
  const seen: Sent[] = [];
  assert.equal(await sendNew(log, { ...EP, exit: true, now: later(), fetchImpl: okFetch(seen) }), "sent");
  assert.equal(seen.length, 1);
  assert.ok(seen[0]!.body.length <= MAX_EXIT_CHARS);
  await sendNew(log, { ...EP, now: later(), fetchImpl: okFetch(seen) });
  assert.equal(log.unsent().length, 0);
});

// ---- the server side (apps/web/server/report.mjs) ----

type Out = { status: number; json: { ok: boolean; stored?: string; visits?: string[]; error?: string } };
const visit = (over: Record<string, unknown> = {}) => ({ id: "3f9a1c2b-1a2b", start: DAY, end: DAY + 5000, app: "0.3.0", shell: "browser", form: "phone", os: "android", browser: "chrome", lang: "he", lines: [[0, "tap", "export-go"], [10, "key", "/"], [20, "freeze", "", 1900]], ...over });
const upload = (visits: unknown[]) => JSON.stringify({ v: 1, kind: "usage", device: "dev-1a2b3c", visits });
const req = (body: string, extra: Record<string, unknown> = {}) => ({ method: "POST", origin: "https://overcut-brown.vercel.app", host: "overcut-brown.vercel.app", ip: "1.2.3.4", body, ...extra });

test("the server writes one new file per upload to the private repository", async () => {
  resetLimits();
  const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => { calls.push({ url, init }); return { ok: true, status: 201, json: async () => ({}) }; };
  const out = (await handle(req(upload([visit()])), { OVERCUT_USAGE_TOKEN: "tok" }, { fetch, log: () => undefined, now: DAY })) as Out;
  assert.equal(out.status, 200);
  assert.deepEqual(out.json.visits, ["3f9a1c2b-1a2b"]);
  assert.equal(calls[0]!.url, `https://api.github.com/repos/${USAGE_REPO}/contents/${usagePath("dev-1a2b3c", DAY)}`);
  assert.equal(calls[0]!.init.method, "PUT");
  assert.equal(calls[0]!.init.headers.authorization, "Bearer tok");
  const file = JSON.parse(Buffer.from((JSON.parse(calls[0]!.init.body) as { content: string }).content, "base64").toString("utf8")) as { visits: { lines: unknown[][] }[] };
  assert.deepEqual(file.visits[0]!.lines, [[0, "tap", "export-go"], [10, "key", "?"], [20, "freeze", "", 1900]]); // only plain words are stored
  assert.match(usagePath("dev-1a2b3c", DAY), /^logs\/2026-12-30\/dev-1a2b3c-100000000\.json$/);
});

test("the server refuses without a token, from other sites, and anything that is not a usage log", async () => {
  resetLimits();
  const log = () => undefined;
  assert.equal(((await handle(req(upload([visit()])), {}, { log })) as Out).status, 503);
  assert.equal(((await handle(req(upload([visit()]), { origin: "https://evil.example" }), { OVERCUT_USAGE_TOKEN: "t" }, { log })) as Out).status, 403);
  assert.equal(((await handle(req(upload([visit({ lines: [[0, "notes", "my secret"]] })])), { OVERCUT_USAGE_TOKEN: "t" }, { log })) as Out).status, 400);
  assert.equal(((await handle(req(upload([])), { OVERCUT_USAGE_TOKEN: "t" }, { log })) as Out).status, 400);
  assert.equal(parseUsage({ device: "x", visits: [visit()] }).error, "no device");
  assert.equal(parseUsage({ device: "dev-1a2b3c", visits: [visit({ app: "Noa's phone" })] }).visits[0].app, "?");
  // A piece keeps its offset; media lines (missing files, relink results) are fixed words with a count.
  assert.equal(parseUsage({ device: "dev-1a2b3c", visits: [visit({ from: 12 })] }).visits[0].from, 12);
  assert.equal(parseUsage({ device: "dev-1a2b3c", visits: [visit({ from: "x" })] }).visits[0].from, undefined);
  assert.deepEqual(parseUsage({ device: "dev-1a2b3c", visits: [visit({ lines: [[0, "media", "missing", 2]] })] }).visits[0].lines, [[0, "media", "missing", 2]]);
  // Waits, slow answers, scrolling and zooming (2027-01-01): fixed words with a number.
  const moves: [number, string, string, number][] = [[1, "wait", "import", 820], [2, "slow", "strip-media", 640], [3, "scroll", "timeline", 340], [3, "turns", "timeline", 3], [4, "zoom", "timeline", 25], [5, "ready", "preview-webgl2", 12400]];
  assert.deepEqual(parseUsage({ device: "dev-1a2b3c", visits: [visit({ lines: moves })] }).visits[0].lines, moves);
  // A desktop or phone app may post too.
  resetLimits();
  const fetch = async () => ({ ok: true, status: 201, json: async () => ({}) });
  assert.equal(((await handle(req(upload([visit()]), { origin: "http://tauri.localhost" }), { OVERCUT_USAGE_TOKEN: "t" }, { log, fetch })) as Out).status, 200);
});
