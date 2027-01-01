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

test("catalogue split: merged en equals the pre-split en.json (1052 keys, same values), and a duplicate key across files throws", async () => {
  const { default: merged, EN_PARTS, mergeParts } = await import("../../apps/web/src/i18n/en");
  const keys = Object.keys(merged);
  // Keys added after the split (by prefix) are left out of the comparison with the pre-split file; everything else must be unchanged.
  const ADDED_AFTER_SPLIT = ["media.sort.newest", "preview.missing.", "preview.waiting", "media.wrongPick.", "media.relinked", "about.", "menu.about", "keyframe.say.", "audiotool.", "export.savedGallery", "timeline.say.reorderRefused", "strip.beats", "ramp.", "history.op.set_clip_ramp", "timeline.err.BadRamp", "effects.", "nested.", "cmd.nest.", "history.op.add_sequence", "history.op.remove_sequence", "timeline.err.BadNesting", "timeline.err.SequenceInUse", "fxtool.", "cmd.fx.", "cmdk.", "cmd.view.panel.effects", "inspector.fxHint", "masks.", "history.op.add_mask", "history.op.remove_mask", "history.op.move_mask", "history.op.set_mask", "timeline.err.BadMask", "timeline.err.NoMask", "inspector.blend", "curves.", "history.op.add_effect", "history.op.remove_effect", "history.op.move_effect", "history.op.set_effect_", "history.op.set_clip_transition", "history.op.set_clip_blend", "timeline.err.BadEffect", "timeline.err.NoEffect", "a11y.", "guide.", "text.", "details.tab.text", "details.tab.place", "strip.text", "history.op.set_clip_text", "timeline.err.BadText", "timeline.say.range.lifted", "timeline.say.splitBetween", "timeline.say.range.extracted", "media.proxy.", "media.quality.", "diag.e3.", "keep.unfinished.", "keep.noRoom", "export.resume.", "export.queued", "export.another", "export.warn.compat", "export.warn.restarted", "export.chip.queue", "export.resumed", "export.queue.", "export.notify.", "export.kind.", "export.image.",
    "timeline.detachAudio", "timeline.attachAudio", "timeline.say.detached", "timeline.label.detached", "timeline.say.attached", "timeline.label.attached", "timeline.why.picture", "timeline.why.detached", "timeline.why.pair", "timeline.why.media", "timeline.why.sync", "strip.attach", "cmd.clip.detachAudio", "cmd.clip.attachAudio", "formats.", "transitions.another", "transitions.valueOf",
    "marker.list", "marker.jumpTo", "marker.renameNamed", "marker.deleteNamed", "timeline.marker.list", "timeline.why.markers", "timeline.say.markerJumped", "timeline.say.gapSelected",
    "timeline.moveEarlier", "timeline.volumeTo", "timeline.volumeUndo", "timeline.say.volumeAll", "timeline.moveLater", "timeline.why.cantHop", "strip.group", "cmd.view.panel.", "strip.ungroup", "clip.menu.", "timeline.why.few", "timeline.why.grouped", "timeline.why.ungrouped", "timeline.say.grouped", "timeline.say.ungrouped", "cmd.clip.group", "cmd.clip.ungroup", "cmd.clip.copyEffects", "cmd.clip.pasteEffects", "palette.why.pasteEffects",
    // T2-03 editor side: classic edits (replace, extend, insert, overwrite).
    "timeline.replace", "timeline.insertAtPlayhead", "timeline.overwriteAtPlayhead", "timeline.extendEdit", "timeline.binMenu.", "timeline.drop.", "strip.replace", "strip.extend",
    "timeline.why.noMedia", "timeline.why.noTrack", "timeline.why.kind", "timeline.why.short", "timeline.why.same", "timeline.why.atEdge", "timeline.why.noOther",
    "timeline.say.replaced", "timeline.say.inserted", "timeline.say.overwritten", "timeline.say.extended", "timeline.label.replaced", "timeline.label.inserted", "timeline.label.overwritten", "timeline.label.extended",
    "cmd.edit.insert", "cmd.edit.overwrite", "cmd.edit.extend", "cmd.clip.replace", "cmd.view.nextRegion", "cmd.view.prevRegion",
    "app.beta", "transitions.", "colour.",
    "crash.save", "crash.includeNames", "crash.keep", "crash.privacy.", "report.", "crash.kept.", "crash.session",
    "freeze.", "reverse.", "loop.", "speed.cannot", "speed.noRoomOther", "speed.beyond",
    "export.transparent", // M4 T2-06
    "export.saveWhere.", "timeline.speedFollow", // M5 lane L
    "export.preset.youtube.plain", "export.preset.whatsapp.noAac", "export.whatsapp.noAac", "export.refit", "export.over.", // M5 lane Y: size caps (M5F-1/2/15)
    "export.fmtchip.", "export.inout", // M5 lane AE: format chip names, Only In to Out (M5P-19)
    "speed.part.", "audio.part.", "crop.", "strip.more", "diag.gfx.running", "preview.undo.crop", "preview.cropFrame", // M5 lane G: phone sheet parts, More, on-picture Crop
    "strip.length", "length.", "timeline.say.length.", "keys.did", "models.downloadOnce", "models.recommended", "models.details", "models.more", // M5 lane N: newcomer doors
    "inspector.length", "colour.quick", "colour.undo.quick", "colour.compare", "colour.group.", "overlay.device", "export.saveWhere.", "export.res.up", "export.preset.vertical.up", "export.preset.youtube.up", "export.preset.facebook.up", "export.preset.x.up", "export.preset.yours", "export.gap.tail", "captions.firstTime", "audio.duck", "timeline.holdHint", "timeline.join.", "audio.endWithVideo", "inspector.corner", "details.gap.tail", "export.gap.showTail", "audio.endsWithVideo", // editing polish EP-17, audit 2
    // M2.1 W5: plain words for every engine edit error (W5-2), Select several (W5-3).
    "timeline.err.", "timeline.multi.",
    // M5 lane AG: blank space on the timeline, the Mark button, Remove all markers.
    "cmd.marker.clearAll", "cmd.edit.addBlank", "timeline.mark.", "timeline.markers.clear", "timeline.say.markers.", "timeline.label.markersCleared", "timeline.blank.", "strip.blank", "timeline.label.blank", "timeline.label.blankColour", "timeline.say.blank.", "blank.colour.", "timeline.space.", "strip.space.", "timeline.say.space.", "sample.edit.", "sample.shot.", // M5P-49: the sample edit
    "smart.", "cmd.clip.scenes", "cmd.clip.silence", "cmd.clip.beatEdit", // M5 lane AQ: Split into scenes, Remove silent parts, Cut to the beat
    "usage.", // XT-06c: the usage log (Privacy)
    "lang.", "timeline.canvas.", // M5 lane AN: the Language row (English / Hebrew), words drawn on the timeline canvas
    "timeline.say.noFootage", "timeline.trim.noFootage", // M5 lane AH: a trim held by the end of the footage says so (M5P-33)
    "track.switch.lock", "track.switch.hide", "track.switch.headers", // M5 lane AH: Lock and Hide of every track are Tab stops (M5P-56)
    // M5 lane AC: Trim one side (M5P-5), the Premiere preset note (M5P-7), Click / Tap words (M5P-14).
    "palette.kind.", "timeline.solo.", "preset.premiere.note", "inspector.sliderFine", "fxtool.empty.touch", "history.hint.touch", "masks.drawing.touch", "masks.drawLabel.touch",
    // M3 T1-09 / T2-04: Normalize loudness, measuring, the audio meters.
    "export.field.loudness", "export.loudness.", "export.measuring", "audio.meters", "audio.lufs", "audio.shortTerm", "audio.integrated",
    // M2-048 rest: the keyframe graph.
    "inspector.graph",
    // T3-02: the image background.
    "canvas.bg.image", "canvas.bg.picture", "canvas.bg.fit", "canvas.bg.noImage",
    // M2-052: collect media.
    "collect.",
    // UX r17 L3: Trim to the video, the marker list command.
    "timeline.fit.", "timeline.say.fit", "timeline.label.fitted", "timeline.why.noPicture", "timeline.why.fits", "cmd.marker.list", "cmd.clip.fitToVideo",
    // M3 T2-07: sound-only export and the sound-only preview.
    "export.kind.audio", "export.audio.", "preview.soundOnly",
    // UX r17 (M2.1-UX-15): the canvas toast.
    "export.canvasSet",
    // UX r17 L2 (M2.1-UX-20/24/25): the bin tile menu (Preview, Remove), the first-clip trim hint, the editor's hidden heading, the off-picture note.
    "media.menu", "media.preview", "media.remove", "hint.", "editor.heading", "inspector.offCanvas", "details.gap.", "preview.undo.",
    // UX r17 L5b (M2.1-UX-33): the phone Media sheet's search icon and the short Import label.
    "media.search", "media.importShort",
    // UX r17 L5c (M2.1-UX-34): History step names, the "Trim to the video" note, the gap menu, the export banner's fix.
    "history.op.", "timeline.fit.done", "timeline.fit.undo", "timeline.gapMenu", "export.gap.fitMusic", "export.gap.fitted",
    // M3 T1-05 / T2-06: subtitles.
    "subtitles.",
    // M3 T1-02: auto captions.
    "captions.",
    // M3 B-01 / B-03: the phone strip's Volume, the track header's Mute / Solo buttons.
    "strip.volume", "track.switch.",
    // M3 AU-02: the mixer.
    "mixer.", "cmd.view.mixer",
    // M3 T1-08: Reduce noise in the clip's Audio tab.
    "audio.denoise",
    // M3 T2-03: sound presets (clip Audio tab; the mixer's are under "mixer.").
    "audio.fx",
    // M3 T3-03 / T3-04: beat markers, Cut to beat, voice effects.
    "audio.voice", "timeline.beats.", "timeline.say.beats.", "timeline.why.sound", "timeline.why.beats", "timeline.label.beat", "cmd.marker.detectBeats", "cmd.marker.cutToBeat", "cmd.marker.clearBeats",
    // M3 W2A-3: the export's Burn in subtitles switch.
    "export.burn",
    // M3 T1-02: the AI models section (app menu).
    "models.", "menu.models", "update.",
    // M3 W5 (W1A-4): the phone clip strip's "Tools" label on Back.
    "strip.back.short",
    // M3 T1-11: the Captions check (CAP) on /diagnostics.
    "diag.cap.",
    // M4 lane G: the Effects check (GPU) on /diagnostics.
    "diag.fx.",
    // M3 T2-06: chapters (the marker list's Chapters view, the done card's Save chapters).
    "export.chapters", "marker.chapters", "marker.filter", "timeline.chapter.",
    // M3 T2-05: voice-over recording.
    "record.", "tool.record.", "cmd.record.",
    // M3 C-11 (FF-2): a damaged file named like a container every platform opens.
    "media.err.damaged",
    // M3 T3-07 / T3-05: in-app help, the preview's safe areas.
    "help.", "menu.help", "cmd.app.help", "cmd.app.shortcuts", "player.goTo", "preview.safe",
    // M3 T3-06 (EX-08): Copy and the per-platform Save notes on the export's done card.
    "export.copy", "export.copied", "export.saveSheet.", "export.downloaded.",
    // M3 T3-02: shapes, lines, arrows and SVG graphics.
    "shapes.",
    // M4 T2-05: the scopes panel.
    "scopes.", "cmd.view.scopes", "cmdk.view.scopes",
    // M5 PM-15: import a CapCut project (Import file is a two-item menu now).
    "capcut.", "projects.import.",
    // MB-05: the Android app's update check in the network log.
    "net.from.app-update"];
  // Copy deliberately reworded after the split (M2.1 R-03): compared with its pre-split text, so any other change still fails.
  const REWORDED_AFTER_SPLIT: Record<string, string> = {
    // Android audit (2026-12-31): the missing-file frame says it is the project's own file and why it is not here.
    "preview.missing": "Media missing", "preview.reopen": "Choose this file again",
    // M5 lane AF (family polish): the pre-split wording of keys reworded for first-timers.
    "media.sort.added": "Date added", "timeline.say.duplicated": "{count, plural, one {Duplicated # clip} other {Duplicated # clips}}",
    "timeline.label.split": "{count, plural, one {split # clip} other {split # clips}}", "timeline.label.duplicated": "{count, plural, one {duplicate of # clip} other {duplicate of # clips}}",
    // M5 lane AI (M5P-34): the palette also finds clips, titles and markers.
    "palette.placeholder": "Type a command, e.g. split, ripple, zoom",
    // M5 lane AC (M5P-38): neutral words where one string serves a mouse and a finger.
    "audio.fx.hint": "One tap for a better sound: EQ, compression or a gate, tuned for voice or music. Amount sets how strong.",
    "tool.filters.blurb": "One-tap colour looks.",
    "effects.preset.none": "Save this clip's effects as a preset to put the same stack on another clip in one tap. Presets stay on this device.",
    "effects.pick.hint": "Click the colour to key out",
    "diag.test.hint": "Keep this page open and in front while it runs. If you are sending us the result, tap Run, wait for it to finish, then tap Copy results.",
    "inspector.noneEmpty": "Add media to the timeline, then click a clip to change its position, size, speed and more here.",
    "inspector.none": "Click a clip on the timeline to change its position, size, speed and more here. The project settings below can be changed now.",
    "inspector.graph.empty": "No keyframes yet. Double-click the line, or use the diamond next to the value, to add one.",
    "media.importHint": "Videos, photos and audio. Drop files here, or tap to choose.",
    "models.intro": "AI features such as auto captions run on this device. A model is downloaded only when you click Download, and then works offline.",
    "timeline.say.noTrack": "Select a clip (or click a track) first",
    "timeline.join.add": "Add a transition here (click). Drag to trim.",
    "timeline.join.change": "Change this transition (click). Drag to trim.",
    // M5 lane AC (M5P-14): a mouse clicks, a finger taps; the "Tap" wording moved to the .touch keys.
    "fxtool.empty": "Tap a clip on the timeline, then pick an effect, a look or a transition.",
    "history.hint": "Tap a step to go back or forward to it. Steps after the marked one are undone; a new edit replaces them.",
    "masks.drawing": "Tap the preview to place corners ({n} placed, {min} to {max}).",
    "masks.drawLabel": "Drawing surface: tap to place a corner",
    // EP-16: exposure, contrast, saturation and warmth are Adjust sliders now, so the tools note names what is left.
    "colour.none": "Add a tool to correct exposure, contrast, saturation, white balance and more.",
    // EP-18: the overlay picker opens the device's picker itself, so an empty bin is no dead end.
    "overlay.none": "Import a video or photo first, then choose it here.",
    // Audit 2 R4: a plain number in the timing fields is seconds now ("3" = 3 s, not frame 3).
    "timing.hint": "Type minutes:seconds:frames ({fps} frames per second), for example 00:12:15. A bare number is frames.",
    "timing.invalid": "That is not a time. Use minutes:seconds:frames, for example 00:12:15.",
    // EP-2 / EP-9: the timeline key summary names the new keys (arrows always step; Ctrl+B and C split; Q / W trim).
    "timeline.keys": "Arrow keys move the playhead; once a clip is selected (click, tap, or Enter to pick the clip at the playhead) they move the selection between clips and Alt with arrows steps the playhead. Shift with arrows steps a second. S splits at the playhead, Delete removes the selection, comma and period nudge it a frame, left and right brackets trim its start or end to the playhead, Alt with comma or period trims its end by a frame (add Shift for its start), Control or Command with Z undoes and with Shift redoes, Escape clears the selection, plus and minus zoom, 0 fits the project, Page Up and Page Down scroll, Up and Down arrows scroll tracks.",
    "export.preset.x": "X", "export.awake": "Editing is paused until it finishes. Keep this screen open.", "export.awake.paused": "The app was in the background, so the export may have paused. Stay on this screen until it finishes.",
    // T3-04: local-only crash reports (copy and save) replaced the diagnostics-report wording.
    "crash.copy": "Copy diagnostics report", "crash.report": "Diagnostics report",
    "crash.privacy": "The report stays on this device unless you paste it somewhere. It describes the error and your device, never your project or files.",
    // W5-2: the reason is a plain sentence now, so the prefix is short.
    "timeline.notPossible": "That edit was not possible: {message}",
    // UX r17 (M2.1-UX-16/17): Advanced is chips named "1080p · project" / "30 · project"; no sound warning in the format name before export.
    "export.res.same": "Same as project ({size})", "export.fps.same": "Same as project ({fps} fps)", "export.format.mp4-h264.opus": "MP4 · the sound may not play in some apps",
    // UX r17 L5c (M2.1-UX-34 f): the image tab fits 320 px.
    "export.kind.image": "GIF & stills",
    // M5 lane Q (M5A-6/7/21): sizes in plain words ("about 9 MB"), the sound note names the phones.
    "export.preset.original.hint": "Same as your project, {size}", "export.preset.youtube.hint": "Full HD, {size}", "export.preset.vertical.hint": "Tall 9:16, {size}", "export.preset.vertical.up": "Tall 9:16, Full HD {size}, made larger from your {from} project", "export.preset.youtube.up": "Full HD {size}, made larger from your {from} project", "export.preset.facebook.up": "Feed and Reels, Full HD {size}, made larger from your {from} project", "export.preset.x.up": "Full HD {size} \u00b7 aims under {cap} \u00b7 made larger from your {from} project", "export.preset.small.hint": "720p, easy to send, {size}", "export.preset.x.hint": "Full HD at most, {size}", "export.preset.x.capped": "Full HD at most \u00b7 aims under {cap} \u00b7 stays {size}", "export.preset.facebook.hint": "Feed and Reels, Full HD, {size}", "export.preset.facebook.capped": "Feed and Reels \u00b7 Full HD at most \u00b7 no file-size cap set \u00b7 stays {size}", "export.preset.capped.hint": "Aims under {cap}, {size}", "export.estimate": "Up to about {size} \u00b7 {format}", "export.estimate.size": "Up to about {size}", "export.warn.limited": "Plays in browsers, VLC and most phones. Some older apps (e.g. QuickTime) may play it without sound.", "export.preset.youtube.capped": "Full HD at most \u00b7 no file-size cap set \u00b7 stays {size}", "export.preset.small.capped": "720p at most \u00b7 stays {size}, never enlarged", "export.preset.vertical.bars": "Tall 9:16 \u00b7 {size}, adds black bars",
    // M3 W5 (W1A-4): the clip strip's Back says where it goes ("‹ Tools").
    "strip.back": "Back",
    // M5 lane Z (M5F-10): the split note names the time, not a clip count.
    "timeline.say.split": "{count, plural, one {Split # clip} other {Split # clips}} at {time}",
    // Device run 1 (owner): the menu item that opens the device check was "About OverCut"; it says what it opens now.
    "menu.diagnostics": "About OverCut",
    // M5P-47 (family MVP): the phone hint fits the empty slot right of the playhead (the dimmed Export button says the rest).
    "timeline.empty.touch": "Import media to start. Export turns on once there is a clip." };
  const old = Object.entries(merged).filter(([k]) => !ADDED_AFTER_SPLIT.some((p) => k.startsWith(p))).map(([k, v]) => [k, REWORDED_AFTER_SPLIT[k] ?? v] as [string, string]);
  assert.equal(old.length, 1052);
  const digest = createHash("sha256").update(JSON.stringify(old.sort(([a], [b]) => (a < b ? -1 : 1)))).digest("hex");
  assert.equal(digest, "5e7f28862a2e240040ecad4c5b0fe8fff4933e4d47072b665d1670f382d32896"); // captured from en.json before the split
  assert.equal(Object.values(EN_PARTS).reduce((n, p) => n + Object.keys(p).length, 0), keys.length);
  assert.throws(() => mergeParts({ a: { x: "1" }, b: { x: "2" } }), /duplicate key "x" in en\/b\.json/);
});
