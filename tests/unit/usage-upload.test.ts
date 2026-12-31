import assert from "node:assert/strict";
import { test } from "node:test";
import { KEY_UPLOAD, createUsageLog, type Store, type VisitInfo } from "../../apps/web/src/usage/usageLog";
import { LIVE_ENDPOINT, batches, dayOf, uploadDue, usageEndpoint } from "../../apps/web/src/usage/upload";
// @ts-expect-error plain .mjs function, no types
import { USAGE_REPO, handle, parseUsage, resetLimits, usagePath } from "../../apps/web/server/report.mjs";

const memStore = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, String(v)), removeItem: (k) => void data.delete(k) };
};
const info = (): VisitInfo => ({ app: "0.5.0", shell: "browser", form: "phone", os: "android", browser: "chrome", lang: "he" });
const DAY = Date.parse("2026-12-30T10:00:00Z");

/** A log with three finished visits (page loads), agreed to the upload unless `agree` is false. */
function withVisits(store = memStore(), agree = true) {
  let t = DAY - 3 * 3600_000;
  for (let i = 0; i < 3; i++) {
    const log = createUsageLog({ store, info, now: () => t });
    if (i === 0 && agree) log.agreeToUpload();
    log.record("tap", `export-go`); t += 1000; log.record("edit", "split");
    log.flush();
    t += 3600_000;
  }
  return { store, log: createUsageLog({ store, info, now: () => t }) };
}

const okFetch = (seen: string[]) => (async (_url: string, init: { body: string }) => {
  seen.push(init.body);
  const ids = (JSON.parse(init.body) as { visits: { id: string }[] }).visits.map((v) => v.id);
  return { ok: true, status: 200, json: async () => ({ ok: true, visits: ids }) };
}) as unknown as typeof fetch;

test("uploads finished visits once a day, never the same visit twice", async () => {
  const { store, log } = withVisits();
  log.record("tap", "menu-open"); // this page's visit is in progress: it waits for another day
  const seen: string[] = [];
  assert.equal(await uploadDue(log, { now: DAY, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "sent");
  assert.equal(seen.length, 1);
  assert.ok(seen[0]!.startsWith('{"v":1,"kind":"usage","device":'));
  assert.equal((JSON.parse(seen[0]!) as { visits: unknown[] }).visits.length, 3);
  assert.equal(await uploadDue(log, { now: DAY + 3600_000, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "done-today");
  assert.equal(await uploadDue(log, { now: DAY + 86_400_000, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "nothing");
  assert.equal(seen.length, 1);
  assert.equal(log.sent().ok, "2026-12-30");
  assert.equal(store.data.get(KEY_UPLOAD), "1");
});

test("a failed try waits for the next day and keeps the visits", async () => {
  const { log } = withVisits();
  const down = (async () => ({ ok: false, status: 503, json: async () => ({ ok: false, error: "not set up" }) })) as unknown as typeof fetch;
  assert.equal(await uploadDue(log, { now: DAY, fetchImpl: down, endpoint: "/api/report", online: true }), "failed");
  assert.equal(await uploadDue(log, { now: DAY + 60_000, fetchImpl: down, endpoint: "/api/report", online: true }), "done-today");
  assert.equal(log.unsent().length, 3);
  const seen: string[] = [];
  assert.equal(await uploadDue(log, { now: DAY + 86_400_000, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "sent");
  assert.equal(log.unsent().length, 0);
});

test("the log is always on, but nothing is sent until the person says yes, and Stop ends it", async () => {
  const { log } = withVisits(memStore(), false);
  const seen: string[] = [];
  assert.equal(log.enabled(), true);
  assert.equal(log.uploads(), false);
  assert.equal(await uploadDue(log, { now: DAY, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "off");
  log.agreeToUpload();
  assert.equal(await uploadDue(log, { now: DAY, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "sent");
  assert.equal(seen.length, 1);
  log.stopUpload();
  assert.equal(log.uploads(), false);
  assert.equal(await uploadDue(log, { now: DAY + 86_400_000, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "off");
  assert.equal(seen.length, 1);
});

test("off, offline and no endpoint send nothing", async () => {
  const seen: string[] = [];
  const off = createUsageLog({ store: memStore(), info }); // on (it always is), never agreed
  assert.equal(await uploadDue(off, { now: DAY, fetchImpl: okFetch(seen), endpoint: "/api/report", online: true }), "off");
  const { log } = withVisits();
  assert.equal(await uploadDue(log, { now: DAY, fetchImpl: okFetch(seen), endpoint: "/api/report", online: false }), "offline");
  assert.equal(await uploadDue(log, { now: DAY, fetchImpl: okFetch(seen), endpoint: null, online: true }), "off");
  assert.equal(seen.length, 0);
});

test("the endpoint: own site on the web, the live site from the app shells", () => {
  assert.equal(usageEndpoint({ protocol: "https:", host: "overcut-brown.vercel.app" }), "/api/report");
  assert.equal(usageEndpoint({ protocol: "http:", host: "tauri.localhost" }), LIVE_ENDPOINT);
  assert.equal(usageEndpoint({ protocol: "tauri:", host: "localhost" }), LIVE_ENDPOINT);
  assert.equal(usageEndpoint({ protocol: "file:", host: "" }), null);
  assert.equal(dayOf(DAY), "2026-12-30");
});

test("batches stay under the cap", () => {
  const { log } = withVisits();
  const vs = log.unsent();
  const one = batches("dev-123456", vs);
  assert.equal(one.length, 1);
  const tight = batches("dev-123456", vs, one[0]!.length - 1);
  assert.equal(tight.length, 2);
  for (const b of tight) assert.ok(b.length <= one[0]!.length - 1);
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
  // Media lines (missing files, relink results) are fixed words with a count.
  assert.deepEqual(parseUsage({ device: "dev-1a2b3c", visits: [visit({ lines: [[0, "media", "missing", 2]] })] }).visits[0].lines, [[0, "media", "missing", 2]]);
  // A desktop or phone app may post too.
  resetLimits();
  const fetch = async () => ({ ok: true, status: 201, json: async () => ({}) });
  assert.equal(((await handle(req(upload([visit()]), { origin: "http://tauri.localhost" }), { OVERCUT_USAGE_TOKEN: "t" }, { log, fetch })) as Out).status, 200);
});
