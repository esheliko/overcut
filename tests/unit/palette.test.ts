/** Command palette (M2-041): what it lists, how it ranks, and the recent list. */
import assert from "node:assert/strict";
import { test } from "node:test";
import en from "../../apps/web/src/i18n/en";
import { whyNot } from "../../apps/web/src/commands/availability";
import { PALETTE_COMMANDS, RECENT_MAX, pushRecent, searchCommands } from "../../apps/web/src/commands/palette";

const label = (id: string): string => (en as Record<string, string>)[`cmd.${id}`] ?? id;
const ids = (q: string, recent: string[] = []) => searchCommands(q, label, recent).map((d) => d.id);

test("every listed command has a label; the player's keys and the palette itself are not listed", () => {
  for (const d of PALETTE_COMMANDS) assert.ok((en as Record<string, string>)[`cmd.${d.id}`], `label for ${d.id}`);
  assert.ok(PALETTE_COMMANDS.every((d) => d.context !== "transport" && d.id !== "app.palette"));
  assert.ok(PALETTE_COMMANDS.some((d) => d.id === "edit.split"));
});

test("typed words must all match, in any order and case; nothing matches gibberish", () => {
  assert.ok(ids("split").includes("edit.split"));
  assert.ok(ids("TOOL RIPPLE").includes("tool.ripple"), "any order: 'Ripple trim tool'");
  assert.deepEqual(ids("zzzzqq"), []);
});

test("labels that start with the query come first; recent ones lead with no query", () => {
  const r = ids("zoom");
  assert.ok(r.length >= 3);
  assert.equal(label(r[0]!).toLowerCase().startsWith("zoom"), true);
  const all = ids("");
  assert.equal(all.length, PALETTE_COMMANDS.length);
  assert.deepEqual(ids("", ["tool.slip", "edit.split"]).slice(0, 2), ["tool.slip", "edit.split"], "most recent first");
});

test("recents: moved to the front, no duplicates, capped", () => {
  assert.deepEqual(pushRecent(["a", "b", "c"], "b"), ["b", "a", "c"]);
  assert.equal(pushRecent(Array.from({ length: RECENT_MAX }, (_, i) => `x${i}`), "new").length, RECENT_MAX);
});

test("commands that cannot run now sort below the runnable ones and say why", () => {
  const a = { canUndo: false, canRedo: true, selected: 0, copied: false, range: false };
  const r = searchCommands("", label, [], undefined, (d) => whyNot(d, a)).map((d) => d.id);
  assert.ok(r.indexOf("edit.redo") < r.indexOf("edit.undo"), "redo runs, undo does not");
  assert.ok(r.indexOf("edit.split") < r.indexOf("edit.delete"));
  assert.equal(whyNot(PALETTE_COMMANDS.find((d) => d.id === "edit.undo")!, a), "palette.why.undo");
  assert.equal(whyNot(PALETTE_COMMANDS.find((d) => d.id === "edit.delete")!, { ...a, selected: 2 }), null);
  for (const k of ["undo", "redo", "select", "paste"]) assert.ok((en as Record<string, string>)[`palette.why.${k}`]);
});

test("M4 UX-2: effects, transitions and looks are found by the words a first-timer types (0 of 20 queries hit in the journeys audit)", () => {
  const words = (d: { keywords?: string }) => (d.keywords ? (en as Record<string, string>)[d.keywords] ?? "" : "");
  const fx = (q: string) => searchCommands(q, label, [], undefined, undefined, words).map((d) => d.id);
  const want: Record<string, string> = {
    effect: "fx.addEffect", filter: "fx.addEffect", transition: "fx.addTransition", dissolve: "fx.addTransition", fade: "fx.addTransition", look: "fx.look",
    colour: "fx.look", lut: "fx.look", grade: "fx.look", blur: "fx.blur", chroma: "fx.chromaKey", "green screen": "fx.chromaKey", vignette: "fx.vignette", preset: "fx.look",
  };
  for (const [q, id] of Object.entries(want)) assert.ok(fx(q).includes(id), `"${q}" finds ${id}: ${fx(q).slice(0, 5).join(", ")}`);
  for (const d of PALETTE_COMMANDS.filter((d) => d.keywords)) assert.ok((en as Record<string, string>)[d.keywords!], `keywords for ${d.id}`);
  // A label match ranks above a keyword-only match: "blur" leads with Add blur, not Add an effect (whose keywords say blur too).
  assert.equal(fx("blur")[0], "fx.blur");
  assert.ok(fx("effects").indexOf("view.panel.effects") >= 0, "the panel itself");
});

// M5P-34: clips, titles and markers are found by name.
import { searchPlaces as places } from "../../apps/web/src/commands/palette";
test("searchPlaces finds clips, titles and markers by name, names that start with it first", () => {
  const scene = {
    id: ["a", "b", "c"], name: ["Beach day", "Opening title", "Day two"], tStart: [0, 10, 50], trackFirst: [0, 1, 3], trackText: [0, 1],
    markers: [{ id: "m", name: "Day end", ticks: 99 }, { id: "bt", name: "Day beat", ticks: 5, beat: true }],
  };
  assert.deepEqual(places("", scene), []);
  assert.deepEqual(places("day", scene).map((p) => [p.kind, p.name]), [["title", "Day two"], ["marker", "Day end"], ["clip", "Beach day"]]);
  assert.deepEqual(places("open title", scene).map((p) => [p.kind, p.clip]), [["title", "b"]]);
  assert.equal(places("zzz", scene).length, 0);
  // a linked pair (same name and start on two tracks) is one hit
  const pair = { ...scene, id: ["v", "a"], name: ["Trip", "Trip"], tStart: [0, 0], trackFirst: [0, 1, 2], trackText: [0, 0], markers: [] };
  assert.deepEqual(places("trip", pair).map((p) => p.clip), ["v"]);
});
