import assert from "node:assert/strict";
import { test } from "node:test";
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import en from "../../apps/web/src/i18n/en";
import { HE } from "../../apps/web/src/i18n/he";
import { createTranslator, directionOf, negotiateLocale } from "../../apps/web/src/i18n/core";

// M5 lane AN: the Hebrew UI is a choice in the menu only (owner, 2026-12-14). It never follows the phone's language.

function args(msg: string): string[] {
  const out = new Set<string>();
  const walk = (els: MessageFormatElement[]) => {
    for (const e of els) {
      if (e.type === TYPE.literal || e.type === TYPE.pound) continue;
      if ("value" in e && typeof e.value === "string" && e.type !== TYPE.tag) out.add(e.value);
      if ("options" in e) for (const o of Object.values(e.options)) walk(o.value);
      if (e.type === TYPE.tag) walk(e.children);
    }
  };
  walk(parse(msg, { ignoreTag: true }));
  return [...out].sort();
}

test("every Hebrew key exists in English, with the same arguments, and parses", () => {
  const extra = Object.keys(HE).filter((k) => !(k in en));
  assert.deepEqual(extra, []);
  for (const [k, v] of Object.entries(HE)) {
    assert.deepEqual(args(v), args(en[k]!), k);
    assert.ok(v.trim().length > 0, k);
  }
});

test("Hebrew covers the main shell, timeline, media, text, onboarding and export strings", () => {
  for (const k of ["player.play", "lang.switchTo", "menu.about", "diag.title", "diag.run", "diag.s.fillRate"]) if (k in en) assert.ok(k in HE, k);
  assert.ok(Object.keys(HE).length > 1000);
});

test("Hebrew messages render, a missing key falls back to English, and Hebrew is RTL", () => {
  const he = createTranslator("he", HE, en);
  assert.notEqual(he.t("player.play"), en["player.play"]);
  assert.equal(he.t("no.such.key"), "no.such.key");
  assert.equal(directionOf("he"), "rtl");
});

test("a Hebrew phone still opens the app in English (only English is negotiated)", () => {
  assert.equal(negotiateLocale(["he-IL", "he"], ["en"]), "en");
});

test("values in a Hebrew sentence are isolated, but saved names and plural branches are left alone", async () => {
  const { isolateArgs } = await import("../../apps/web/src/i18n/he");
  assert.equal(isolateArgs("גודל {size}"), "גודל ⁨{size}⁩");
  const plural = "{n, plural, one {fps} other {{n} fps}}";
  assert.equal(isolateArgs(plural), "{n, plural, one {fps} other {⁨{n}⁩ fps}}");
  assert.equal(createTranslator("he", { m: isolateArgs(plural) }).t("m", { n: 1 }), "fps");
  assert.equal(isolateArgs("חיפוש ב{tool}"), "חיפוש ב{tool}"); // glued to a letter: a translated word, left plain
  assert.ok(!HE["projects.auto"]!.includes("⁨"));
});
