import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import en from "../../apps/web/src/i18n/en";
import { createTranslator, directionOf, negotiateLocale, pseudoLocalize } from "../../apps/web/src/i18n/core";

const tr = createTranslator("en", en);

test("ICU plural: English one/other", () => {
  assert.equal(tr.t("timeline.playheadText", { seconds: 1 }), "1 second");
  assert.equal(tr.t("timeline.playheadText", { seconds: 0 }), "0 seconds");
  assert.equal(tr.t("timeline.playheadText", { seconds: 2.5 }), "2.5 seconds");
});

test("ICU plural: other languages use their own rules (Polish few/many, Arabic zero/two)", () => {
  const msg = "{n, plural, zero {zero} one {one} two {two} few {few} many {many} other {other}}";
  const pl = createTranslator("pl", { m: msg });
  assert.deepEqual([1, 2, 5, 22, 1.5].map((n) => pl.t("m", { n })), ["one", "few", "many", "few", "other"]);
  const ar = createTranslator("ar", { m: msg });
  assert.deepEqual([0, 1, 2, 3, 11, 100].map((n) => ar.t("m", { n })), ["zero", "one", "two", "few", "many", "other"]);
});

test("arguments are substituted; a missing key returns the key; a broken message does not throw", () => {
  assert.equal(tr.t("engine.ready", { name: "app", version: "0.1.0", backend: "wasm" }), "Engine app v0.1.0 (wasm)");
  assert.equal(tr.t("no.such.key"), "no.such.key");
  assert.equal(createTranslator("en", { bad: "{unclosed" }).t("bad"), "{unclosed");
});

test("a locale missing a key falls back to English", () => {
  const fr = createTranslator("fr", { "player.play": "Lecture" }, en);
  assert.equal(fr.t("player.play"), "Lecture");
  assert.equal(fr.t("player.pause"), "Pause");
});

test("locale negotiation: exact, truncation, regional variant, fallback", () => {
  const have = ["en", "de", "pt-BR", "zh-Hant"];
  assert.equal(negotiateLocale(["de-AT", "en"], have), "de");
  assert.equal(negotiateLocale(["pt"], have), "pt-BR");
  assert.equal(negotiateLocale(["zh-Hant-TW"], have), "zh-Hant");
  assert.equal(negotiateLocale(["PT-br"], have), "pt-BR");
  assert.equal(negotiateLocale(["ja", "fr"], have), "en");
  assert.equal(negotiateLocale([], have), "en");
  assert.equal(negotiateLocale(["fr", "de"], have), "de");
});

test("direction: Arabic, Hebrew, Persian, Urdu are RTL; others LTR", () => {
  for (const l of ["ar", "ar-EG", "he", "fa", "ur", "ps"]) assert.equal(directionOf(l), "rtl", l);
  for (const l of ["en", "de", "ja", "zh-Hant", "pt-BR", "ru"]) assert.equal(directionOf(l), "ltr", l);
  assert.equal(directionOf("en-XB"), "rtl"); // pseudo-bidi test locale
  assert.equal(directionOf("not a locale!"), "ltr");
});

test("pseudo-locales keep ICU syntax valid and plurals working", () => {
  const xa = createTranslator("en-XA", pseudoLocalize(en, "accent"));
  assert.equal(xa.t("timeline.playheadText", { seconds: 1 }).includes("1"), true);
  assert.notEqual(xa.t("player.play"), "Play");
  assert.match(xa.t("engine.ready", { name: "app", version: "1", backend: "wasm" }), /app.*1.*wasm/);
  const xb = pseudoLocalize(en, "bidi");
  assert.ok(xb["player.play"]!.startsWith("‮"));
  for (const k of Object.keys(en)) assert.doesNotThrow(() => createTranslator("en", xb).t(k, { name: "a", version: "1", backend: "b", message: "m", seconds: 2, milestone: "M1", tool: "x", theme: "y" }), k);
});

test("every message in the catalog parses", () => {
  for (const [k, v] of Object.entries(en)) {
    const out = createTranslator("en", { [k]: v }).t(k, { name: "a", version: "1", backend: "b", message: "m", seconds: 2, milestone: "M1", tool: "x", theme: "y" });
    assert.ok(out.length > 0, k);
  }
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
}

test("every t(\"key\") used in the web app exists in the English catalog", () => {
  const root = new URL("../../apps/web/src", import.meta.url).pathname;
  const used = new Set<string>();
  for (const f of walk(root).filter((p) => /\.tsx?$/.test(p))) {
    for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*(["'`])([\w.:-]+)\1/g)) used.add(m[2]!);
    for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*`([\w.:-]*)\$\{/g)) assert.ok(Object.keys(en).some((k) => k.startsWith(m[1]!)), `no keys with prefix ${m[1]}`);
  }
  assert.deepEqual([...used].filter((k) => !(k in en)), []);
});

test("every catalog key is used (no dead strings)", () => {
  const root = new URL("../../apps/web/src", import.meta.url).pathname;
  const src = walk(root).filter((p) => /\.tsx?$/.test(p)).map((p) => readFileSync(p, "utf8")).join("\n");
  const dynamicPrefixes = [...src.matchAll(/\bt\(\s*`([\w.:-]*)\$\{/g)].map((m) => m[1]!);
  const dead = Object.keys(en).filter((k) => !src.includes(`"${k}"`) && !dynamicPrefixes.some((p) => k.startsWith(p)));
  assert.deepEqual(dead, []);
});

// Pinned snapshot of the merged catalogue; it changes with every copy change (M2.1 T1-05/R-03: +14 export keys, "X" preset and editing-note copy).
test("catalogue split: merged en equals the pinned catalogue (1066 keys, same values), and a duplicate key across files throws", async () => {
  const { default: merged, EN_PARTS, mergeParts } = await import("../../apps/web/src/i18n/en");
  const keys = Object.keys(merged);
  assert.equal(keys.length, 1066);
  const digest = createHash("sha256").update(JSON.stringify(Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : 1)))).digest("hex");
  assert.equal(digest, "c0dd2594f7f4224d443fa92facb17b32281441f645ac84b4c5f8652d347f3a14"); // before the split: 5e7f2886... (1052 keys); updated with T1-05/R-03
  assert.equal(Object.values(EN_PARTS).reduce((n, p) => n + Object.keys(p).length, 0), keys.length);
  assert.throws(() => mergeParts({ a: { x: "1" }, b: { x: "2" } }), /duplicate key "x" in en\/b\.json/);
});
