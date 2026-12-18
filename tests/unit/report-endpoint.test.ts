import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain .mjs function, no types
import { LIMITS, allowedOrigin, handle, issueFor, parseBody, resetLimits } from "../../apps/web/server/report.mjs";
import { canSendReports, sendReport } from "../../apps/web/src/errorScreen/send";
import { buildCrashReport, importFailure, noteImportFailure, resetCrashState } from "../../apps/web/src/errorScreen/crash";

type Out = { status: number; json: { ok: boolean; stored?: string; issue?: number; error?: string } | null };
const report = (message = "Decoder failed") => JSON.stringify({ overcut_crash_report: 1, at: "2026-12-18T10:00:00.000Z", source: "import", error: { name: "Error", message, stack: "Error: x\n at https://overcut-brown.vercel.app/assets/a.js:1:2" }, device: { app: "0.1.0 wasm", ua: "Mozilla/5.0 (Linux; Android 14)" } });
const post = (body: unknown, extra: Record<string, unknown> = {}) => ({ method: "POST", origin: "https://overcut-brown.vercel.app", host: "overcut-brown.vercel.app", ip: "1.2.3.4", body: typeof body === "string" ? body : JSON.stringify(body), ...extra });

test("the endpoint takes a report from the app's own page and files a GitHub issue with the token", async () => {
  resetLimits();
  const calls: { url: string; init: { headers: Record<string, string>; body: string } }[] = [];
  const logs: string[] = [];
  const fetch = async (url: string, init: { headers: Record<string, string>; body: string }) => { calls.push({ url, init }); return { ok: true, status: 201, json: async () => ({ number: 612 }) }; };
  const out = (await handle(post({ v: 1, report: report(), note: "importing a video from @someone" }), { OVERCUT_REPORT_TOKEN: "t0k" }, { fetch, log: (l: string) => logs.push(l) })) as Out;
  assert.deepEqual(out, { status: 200, json: { ok: true, stored: "issue", issue: 612 } });
  assert.equal(calls[0]!.url, "https://api.github.com/repos/esheliko/overcut/issues");
  assert.equal(calls[0]!.init.headers.authorization, "Bearer t0k");
  const issue = JSON.parse(calls[0]!.init.body) as { title: string; body: string; labels: string[] };
  assert.equal(issue.title, "Error report: import: Decoder failed");
  assert.deepEqual(issue.labels, ["error-report"]);
  assert.match(issue.body, /Android 14/);
  assert.ok(!issue.body.includes("@someone"), "a note never pings a GitHub user");
  assert.ok(logs.some((l) => l.startsWith("overcut-report Error report: import")), "always logged");
});

test("without a token the report is only logged, and the app is still told it was received", async () => {
  resetLimits();
  const logs: string[] = [];
  const out = (await handle(post({ v: 1, report: report() }), {}, { log: (l: string) => logs.push(l) })) as Out;
  assert.deepEqual(out, { status: 200, json: { ok: true, stored: "log" } });
  assert.ok(logs.some((l) => l.includes("overcut-report-part 0") && l.includes("Decoder failed")));
});

test("GitHub failing still answers ok (the log has it)", async () => {
  resetLimits();
  const out = (await handle(post({ v: 1, report: report() }), { OVERCUT_REPORT_TOKEN: "t" }, { fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }), log: () => undefined })) as Out;
  assert.deepEqual(out.json, { ok: true, stored: "log" });
});

test("refuses other sites, other methods, junk and floods", async () => {
  resetLimits();
  const quiet = { log: () => undefined };
  assert.equal(((await handle({ method: "GET" }, {}, quiet)) as Out).status, 405);
  assert.equal(((await handle(post({ v: 1, report: report() }, { origin: "https://evil.example" }), {}, quiet)) as Out).status, 403);
  assert.equal(((await handle(post({ v: 1, report: report() }, { origin: undefined }), {}, quiet)) as Out).status, 403);
  assert.equal(((await handle(post("nope"), {}, quiet)) as Out).status, 400);
  assert.equal(((await handle(post({ v: 1, report: "{}" }), {}, quiet)) as Out).status, 400);
  assert.equal(((await handle(post({ v: 1, report: "x".repeat(50_000) }), {}, quiet)) as Out).status, 400);
  for (let i = 0; i < LIMITS.perIpPer10Min; i++) assert.equal(((await handle(post({ v: 1, report: report() }), {}, quiet)) as Out).status, 200);
  assert.equal(((await handle(post({ v: 1, report: report() }), {}, quiet)) as Out).status, 429);
  assert.equal(((await handle(post({ v: 1, report: report() }, { ip: "5.6.7.8" }), {}, quiet)) as Out).status, 200, "another person is not held up");
});

test("origins: the app on any of its hosts and the desktop app", () => {
  assert.equal(allowedOrigin("https://overcut-git-x.vercel.app", "overcut-git-x.vercel.app"), true);
  assert.equal(allowedOrigin("tauri://localhost", "overcut-brown.vercel.app"), true);
  assert.equal(allowedOrigin("https://overcut-brown.vercel.app.evil.com", "overcut-brown.vercel.app"), false);
  assert.equal(parseBody(JSON.stringify({ v: 2, report: report() })).error, "unknown format");
  assert.ok(issueFor(JSON.parse(report("a\nb ```x```")), report(), "").title.indexOf("\n") < 0);
});

test("the app posts the report and reads the answer; offline and a missing endpoint are told apart", async () => {
  let sent: { url: string; body: string } | null = null;
  const ok = (async (url: string, init: { body: string }) => { sent = { url, body: init.body }; return new Response(JSON.stringify({ ok: true, issue: 9 }), { status: 200 }); }) as unknown as typeof fetch;
  assert.deepEqual(await sendReport(report(), "my note", ok), { ok: true, issue: 9 });
  assert.equal(sent!.url, "/api/report");
  assert.deepEqual(JSON.parse(sent!.body), { v: 1, report: report(), note: "my note" });
  const down = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
  assert.deepEqual(await sendReport(report(), "", down), { ok: false, reason: "offline" });
  const page = (async () => new Response("<!doctype html>", { status: 200 })) as unknown as typeof fetch;
  assert.deepEqual(await sendReport(report(), "", page), { ok: false, reason: "unavailable" });
  assert.equal(canSendReports({ protocol: "https:" }), true);
  assert.equal(canSendReports({ protocol: "tauri:" }), false);
});

test("a failed import keeps its real error for the card's Send report, without the file name", () => {
  resetCrashState();
  assert.equal(importFailure(), null);
  const e = new Error("VideoDecoder: unsupported config for 'holiday clip.mov'");
  noteImportFailure("m1", e, { ext: "MOV", type: "video/quicktime", mb: 812.4 });
  const info = importFailure("m1")!;
  assert.equal(info.source, "import");
  assert.equal(importFailure()?.error, e);
  const text = buildCrashReport(info);
  const r = JSON.parse(text) as { source: string; error: { message: string }; detail: string; recent: { source: string; stack?: string }[] };
  assert.equal(r.source, "import");
  assert.ok(!text.includes("holiday clip"), "file name removed");
  assert.match(r.detail, /video\/quicktime/);
  assert.equal(r.recent[0]!.source, "import");
  assert.ok(r.recent[0]!.stack, "the problem list keeps the stack");
});
