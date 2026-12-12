/** In-app help (M3 T3-07) and the preview's safe-area guides (M3 T3-05): search, key tokens, the cheat sheet from the live keymap, guide geometry. */
import assert from "node:assert/strict";
import { test } from "node:test";
import en from "../../apps/web/src/i18n/en";
import bundled from "../../apps/web/src/help/articles/en.json";
import { cheatSheet, fillKeys, searchArticles, SHEET_GROUPS, type Article } from "../../apps/web/src/help/model";
import { COMMANDS, DEFAULT_SETTINGS, bind, buildKeymap, chordLabel, commandById, resolveKey } from "../../apps/web/src/commands/registry";
import { isVertical, safeAreas } from "../../apps/web/src/preview/safeAreas";

const ARTICLES = (bundled as { articles: Article[] }).articles;
const tr = en as Record<string, string>;
const name = (id: string) => tr[`cmd.${id}`] ?? id;

test("the bundled articles cover the required tasks, have unique ids, and every {key:...} names a real command", () => {
  const ids = ARTICLES.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const need of ["import", "trim", "titles", "captions", "sound", "voiceover", "export", "keyboard"]) assert.ok(ids.includes(need), need);
  for (const a of ARTICLES) {
    assert.ok(a.title && a.intro && a.steps.length > 0, a.id);
    for (const s of [a.intro, ...a.steps, ...(a.tips ?? [])]) for (const m of s.matchAll(/\{key:([\w.]+)\}/g)) assert.ok(commandById(m[1]!), `${a.id}: ${m[1]}`);
  }
});

test("search: every word must match; title beats keyword beats body; empty query lists all in order", () => {
  assert.deepEqual(searchArticles(ARTICLES, "").map((a) => a.id), ARTICLES.map((a) => a.id));
  assert.equal(searchArticles(ARTICLES, "caption")[0]?.id, "captions");
  assert.equal(searchArticles(ARTICLES, "  Captions ")[0]?.id, "captions");
  assert.equal(searchArticles(ARTICLES, "ducking")[0]?.id, "sound");
  assert.equal(searchArticles(ARTICLES, "denoise")[0]?.id, "sound");
  assert.equal(searchArticles(ARTICLES, "voice over")[0]?.id, "voiceover");
  assert.equal(searchArticles(ARTICLES, "chapters")[0]?.id, "export");
  assert.equal(searchArticles(ARTICLES, "sound only")[0]?.id, "export");
  assert.equal(searchArticles(ARTICLES, "split")[0]?.id, "trim");
  assert.deepEqual(searchArticles(ARTICLES, "zebra xylophone"), []);
});

test("key tokens show the key in force, a fallback when the command has none", () => {
  const km = buildKeymap(bind(DEFAULT_SETTINGS, "edit.split", "Q"));
  const label = (id: string) => { const k = km.get(id)?.[0]; return k ? chordLabel(k) : ""; };
  assert.equal(fillKeys("press {key:edit.split}", label), "press Q");
  assert.equal(fillKeys("press {key:edit.unlink}", label, "no key"), "press no key");
});

test("cheat sheet: built from the live keymap (a remap shows), only commands with keys, filtered by name or key", () => {
  const before = cheatSheet(buildKeymap(DEFAULT_SETTINGS), name);
  const row = (groups: ReturnType<typeof cheatSheet>, id: string) => groups.flatMap((g) => g.rows).find((r) => r.id === id);
  assert.deepEqual(row(before, "edit.split")?.keys, ["S", "Ctrl+B", "C"]);
  assert.equal(row(before, "edit.unlink"), undefined); // no key: not on a cheat sheet
  const after = cheatSheet(buildKeymap(bind(DEFAULT_SETTINGS, "edit.split", "Mod+Shift+P")), name);
  assert.deepEqual(row(after, "edit.split")?.keys, ["Ctrl+Shift+P"]);
  assert.deepEqual(row(cheatSheet(buildKeymap(bind(DEFAULT_SETTINGS, "edit.split", "Mod+Shift+P")), name, true), "edit.split")?.keys, ["⌘⇧P"]);
  const q = cheatSheet(buildKeymap(DEFAULT_SETTINGS), name, false, "split");
  assert.ok(q.flatMap((g) => g.rows).every((r) => /split/i.test(r.name)));
  // Every command with a key lands in some group (no prefix is forgotten), groups come in the shortcuts dialog's order.
  const shown = new Set(before.flatMap((g) => g.rows.map((r) => r.id)));
  for (const d of COMMANDS) if (d.keys.length) assert.ok(shown.has(d.id), d.id);
  assert.deepEqual(before.map((g) => g.group), SHEET_GROUPS.filter((g) => before.some((x) => x.group === g)));
});

test("help has a command: ? (Shift+/ on most layouts) opens it, it has a label, and its key is free", () => {
  const km = buildKeymap(DEFAULT_SETTINGS);
  const ev = { key: "?", code: "Slash", ctrlKey: false, metaKey: false, shiftKey: true, altKey: false };
  assert.equal(resolveKey(ev, "global", km)?.id, "app.help");
  assert.ok(tr["cmd.app.help"]);
  assert.equal(COMMANDS.filter((d) => d.keys.includes("?")).length, 1);
});

test("safe areas: action safe 90%, title safe 80%, centred; the social zones only on a vertical canvas", () => {
  const land = safeAreas({ width: 1920, height: 1080 });
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  assert.ok(near(land.action.x, 0.05) && near(land.action.y, 0.05) && land.action.w === 0.9 && land.action.h === 0.9);
  assert.ok(near(land.title.x, 0.1) && near(land.title.y, 0.1) && land.title.w === 0.8 && land.title.h === 0.8);
  assert.deepEqual(land.social, []);
  assert.equal(isVertical({ width: 1080, height: 1080 }), false);
  const tall = safeAreas({ width: 1080, height: 1920 });
  assert.deepEqual(tall.social.map((z) => z.id), ["top", "side", "caption"]);
  for (const z of tall.social) assert.ok(z.box.x >= 0 && z.box.y >= 0 && z.box.x + z.box.w <= 1 + 1e-9 && z.box.y + z.box.h <= 1 + 1e-9, z.id);
});
