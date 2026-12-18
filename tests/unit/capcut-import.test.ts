import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CapcutNoteCode, CapcutReport } from "@app/engine-client";
import en from "../../apps/web/src/i18n/en";
import { createTranslator } from "../../apps/web/src/i18n/core";
import { CAPCUT_FILES, bundleFolder } from "../../apps/web/src/capcut/pick";
import { importErrorKey, reportWords } from "../../apps/web/src/capcut/words";

const { t } = createTranslator("en", en, en);
const list = (parts: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(parts);
const file = (path: string, text = "{}", size = text.length) => ({ path, size, text: async () => text });

test("a picked folder sends only the project's small JSON files, by path", async () => {
  const bytes = await bundleFolder([
    file("Trip/draft_info.json", '{"tracks":[]}'),
    file("Trip/Timelines/project.json"),
    file("Trip/Timelines/ABC/draft_info.json"),
    file("Trip/draft_meta_info.json"),
    file("Trip/Resources/video/clip.mp4", "binary"),
    file("Trip/draft_cover.jpg", "jpeg"),
    file("Trip/template-2.tmp", "x", 65 << 20), // over 64 MB: not read
  ]);
  const got = JSON.parse(new TextDecoder().decode(bytes)) as { capcut_files: Record<string, string> };
  assert.deepEqual(Object.keys(got.capcut_files).sort(), ["Trip/Timelines/ABC/draft_info.json", "Trip/Timelines/project.json", "Trip/draft_info.json", "Trip/draft_meta_info.json"]);
  assert.equal(got.capcut_files["Trip/draft_info.json"], '{"tracks":[]}');
});

test("the folder file list matches the engine's", () => {
  const rust = readFileSync(new URL("../../crates/interchange/src/capcut/source.rs", import.meta.url), "utf8");
  const wanted = rust.slice(rust.indexOf("const WANTED"), rust.indexOf("];", rust.indexOf("const WANTED")));
  assert.deepEqual([...wanted.matchAll(/"([^"]+)"/g)].map((m) => m[1]), CAPCUT_FILES);
});

const report: CapcutReport = {
  app: "CapCut 9.5.0", file: "draft_info.json", clips: 3, titles: 2, sounds: 1, transitions: 1, effects: 0,
  media: [
    { media: "1", name: "beach.mp4", path: "/x/beach.mp4", capcut_library: false },
    { media: "2", name: "7123.m4a", path: "/x/CapCut/7123.m4a", capcut_library: true },
  ],
  close: [{ what: "transition", count: 1 }, { what: "speed_curve", count: 2 }],
  left_out: [{ what: "sticker", count: 1 }],
};

test("the report says what came over, what is close and what was left out, in plain words", () => {
  const w = reportWords(report, t, list);
  assert.equal(w.brought, "3 clips, 2 titles, 1 sound, and 1 transition");
  assert.deepEqual(w.close, ["Transitions use OverCut's nearest one (1)", "Speed curves play at their average speed (2)", "Fonts and text sizes are OverCut's closest"]);
  assert.deepEqual(w.left, ["Stickers (1)"]);
  assert.equal(w.files, 2);
  assert.equal(w.library, 1);
});

test("every report code has words in both lists, and every error has a message", () => {
  const codes: CapcutNoteCode[] = ["transition", "effect", "filter", "speed_curve", "reverse", "keyframe_easing", "volume_above_200", "text_ranges", "text_animation", "overlap", "hidden_clip", "sticker", "mask", "clip_animation", "keyframes_other", "volume_keyframes", "background_image", "other_clip"];
  // The Rust side's codes are the ones the TypeScript union lists.
  const rust = ["convert.rs", "mod.rs"].map((f) => readFileSync(new URL(`../../crates/interchange/src/capcut/${f}`, import.meta.url), "utf8")).join("\n");
  const used = new Set([...rust.matchAll(/\.(?:close|left_out|left_out_n)\(\s*(?:if [^{]+\{\s*)?"([a-z_0-9]+)"/g)].map((m) => m[1]!));
  for (const m of rust.matchAll(/\{\s*"([a-z_]+)"\s*\}\s*else\s*\{\s*"([a-z_]+)"\s*\}/g)) { used.add(m[1]!); used.add(m[2]!); }
  for (const u of used) assert.ok((codes as string[]).includes(u), `Rust reports "${u}" but CapcutNoteCode does not list it`);
  for (const c of codes) assert.ok(`capcut.close.${c}` in en || `capcut.left.${c}` in en, c);
  for (const n of [...report.close, ...report.left_out]) assert.ok(!t(`capcut.${report.close.includes(n) ? "close" : "left"}.${n.what}`, { count: 1 }).startsWith("capcut."));
  for (const code of ["encrypted", "not_capcut", "empty", "corrupt", "limits", "unknown"]) assert.ok(importErrorKey(code) in en, code);
});
