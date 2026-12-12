/** Editing polish round 1, keys (EP-2, EP-8, EP-9): arrows always step the playhead, CapCut / Premiere keys work in the default map, no chord is bound twice, typed times read like Premiere. */
import assert from "node:assert/strict";
import { test } from "node:test";
import en from "../../apps/web/src/i18n/en";
import { searchCommands, PALETTE_COMMANDS } from "../../apps/web/src/commands/palette";
import { COMMANDS, PRESETS, buildKeymap, chordLabel, findConflicts, resolveKey, type Context, type KeyLike } from "../../apps/web/src/commands/registry";
import { parseTypedTime } from "../../apps/web/src/timecode";

const key = (o: Partial<KeyLike>): KeyLike => ({ key: "", code: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
const defaults = buildKeymap();
const pick = (e: Partial<KeyLike>, ctx: Context, sel = false, km = defaults) => resolveKey(key(e), ctx, km, sel)?.id ?? null;
const label = (id: string) => (en as Record<string, string>)[`cmd.${id}`] ?? id;

test("EP-2: plain and Shift arrows step the playhead with a clip selected; Mod+arrow selects the previous / next clip", () => {
  for (const sel of [false, true]) {
    assert.equal(pick({ key: "ArrowLeft" }, "canvas", sel), "view.stepBack", `selection ${sel}`);
    assert.equal(pick({ key: "ArrowRight" }, "canvas", sel), "view.stepForward", `selection ${sel}`);
    assert.equal(pick({ key: "ArrowLeft", shiftKey: true }, "canvas", sel), "view.secondBack", `selection ${sel}`);
    assert.equal(pick({ key: "ArrowRight", shiftKey: true }, "canvas", sel), "view.secondForward", `selection ${sel}`);
  }
  assert.equal(pick({ key: "ArrowLeft", ctrlKey: true }, "canvas", true), "select.left");
  assert.equal(pick({ key: "ArrowRight", metaKey: true }, "canvas", true), "select.right");
  assert.equal(pick({ key: "ArrowRight", ctrlKey: true, altKey: true }, "canvas", true), "clip.hopForward", "Mod+Alt+arrow is still hop");
  assert.equal(pick({ key: "ArrowRight", ctrlKey: true }, "canvas", false), null, "nothing to select without a selection");
});

test("EP-9: the default keys split on S, Ctrl/Cmd+B and C, and trim to the playhead on Q / W as well as [ and ]", () => {
  assert.equal(pick({ key: "s" }, "global"), "edit.split");
  assert.equal(pick({ key: "b", ctrlKey: true }, "global"), "edit.split");
  assert.equal(pick({ key: "B", metaKey: true }, "global"), "edit.split");
  assert.equal(pick({ key: "c" }, "global"), "edit.split");
  assert.equal(pick({ key: "c", ctrlKey: true }, "global"), "edit.copy", "Ctrl+C is still copy");
  assert.equal(pick({ key: "b" }, "global"), "tool.ripple", "plain B is still the ripple tool");
  assert.equal(pick({ key: "q" }, "canvas"), "clip.trimStartToPlayhead");
  assert.equal(pick({ key: "w" }, "canvas"), "clip.trimEndToPlayhead");
  assert.equal(pick({ key: "[", code: "BracketLeft" }, "canvas"), "clip.trimStartToPlayhead");
  assert.equal(pick({ key: "]", code: "BracketRight" }, "canvas"), "clip.trimEndToPlayhead");
  assert.equal(pick({ key: "w" }, "global"), null, "W is not insert by default");
  assert.equal(pick({ key: "d" }, "global"), "edit.overwrite");
  assert.equal(pick({ key: "e" }, "global"), "edit.extend");
});

test("EP-9: W inserts only in the Final Cut preset (where trim end moves to Alt+])", () => {
  for (const p of PRESETS) {
    const km = buildKeymap({ preset: p.id, overrides: {} });
    const w = pick({ key: "w" }, "global", false, km);
    if (p.id === "finalcut") {
      assert.equal(w, "edit.insert");
      assert.equal(pick({ key: "]", code: "BracketRight", altKey: true }, "canvas", false, km), "clip.trimEndToPlayhead");
      assert.equal(pick({ key: "d" }, "global", false, km), "edit.overwrite");
      assert.equal(pick({ key: "e" }, "global", false, km), "edit.extend");
    } else assert.equal(w, null, p.id);
  }
});

test("no preset (nor the defaults) has two commands on one chord in the same scope", () => {
  const norm = (k: string): string => chordLabel(k).toLowerCase();
  for (const p of [...PRESETS.map((x) => x.id)]) {
    const km = buildKeymap({ preset: p, overrides: {} });
    assert.deepEqual(findConflicts(km), [], p);
    // Strictly: the same context and the same `when` (or none) must never share a chord, whatever `overlaps` allows.
    const seen = new Map<string, string>();
    for (const d of COMMANDS) for (const k of km.get(d.id) ?? d.keys) {
      const slot = `${d.context}|${d.when ?? "any"}|${norm(k)}`;
      assert.equal(seen.get(slot), undefined, `${p}: ${k} is on both ${seen.get(slot)} and ${d.id}`);
      seen.set(slot, d.id);
      if (!d.when) for (const w of ["selection", "noSelection"]) assert.equal(seen.get(`${d.context}|${w}|${norm(k)}`), undefined, `${p}: ${k} on ${d.id} and ${seen.get(`${d.context}|${w}|${norm(k)}`)}`);
    }
  }
});

test("EP-9: `?` is the Help command on the Keyboard tab, and the palette finds the shortcut list", () => {
  const help = resolveKey(key({ key: "?", shiftKey: true }), "global", defaults);
  assert.equal(help?.id, "app.help");
  assert.deepEqual(help?.command, { c: "help", tab: "keys" });
  const kw = (d: { keywords?: string }) => (d.keywords ? (en as Record<string, string>)[d.keywords] ?? "" : "");
  for (const q of ["short", "keys", "keyboard", "shortcuts"]) {
    const hits = searchCommands(q, label, [], PALETTE_COMMANDS, undefined, kw).map((d) => d.id);
    assert.ok(hits.includes("app.shortcuts"), `"${q}" finds Keyboard shortcuts`);
  }
  assert.deepEqual(COMMANDS.find((d) => d.id === "app.shortcuts")?.command, { c: "help", tab: "keys" });
});

test("EP-8: typed times read like Premiere (digits fill from the right), with colons each group is a field, overflow carries", () => {
  const f = 30;
  assert.equal(parseTypedTime("5", f), 5, "5 is frame 5");
  assert.equal(parseTypedTime("12", f), 12);
  assert.equal(parseTypedTime("100", f), 30, "1 s 0 frames");
  assert.equal(parseTypedTime("1012", f), 10 * 30 + 12);
  assert.equal(parseTypedTime("10:12", f), 10 * 30 + 12);
  assert.equal(parseTypedTime("00:00:10:12", f), 10 * 30 + 12);
  assert.equal(parseTypedTime("1:02:03:04", f), ((1 * 60 + 2) * 60 + 3) * 30 + 4);
  assert.equal(parseTypedTime("10000", f), 60 * 30, "1 minute");
  assert.equal(parseTypedTime("90", f), 90, "90 frames is 3 s at 30 fps");
  assert.equal(parseTypedTime("1:90", f), 30 + 90);
  assert.equal(parseTypedTime(" 1.12 ", f), 42, "a dot works like a colon");
  assert.equal(parseTypedTime("1012", 24), 10 * 24 + 12, "uses the project's frame rate");
  assert.equal(parseTypedTime("1.5s", f), 45, "a unit means seconds (round 11, audit 6 N9; was refused)");
  for (const bad of ["", " ", ":", "ab", "-5", "123456789", "1:2:3:4:5", "1e3"]) assert.equal(parseTypedTime(bad, f), null, JSON.stringify(bad));
});
