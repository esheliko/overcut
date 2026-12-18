import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addMarkerOp, addTrackOp, createEditing, deleteMarkerOp, moveMarkerOp, moveTrackOp, newMarker, setMarkerPropsOp, setRangeOp, parseEditOutcome, removeTrackOp, setTrackPropsOp, type RawEditing } from "../../packages/engine-client/src/editing";
import type { Op } from "../../packages/engine-client/src/types";
import type { Project } from "../../packages/engine-client/src/model.generated";

const contract = JSON.parse(readFileSync(new URL("../../packages/engine-client/schema/edit-contract.json", import.meta.url), "utf8")) as {
  ops: Op[];
  outcome: unknown;
};
const first = contract.ops[0] as Op;
const argsOf = (calls: Array<[string, unknown[]]>, i: number): unknown[] => calls[i]?.[1] ?? [];

/** A recording stand-in for an engine backend: what it receives is what the real wasm/Tauri backends would receive. */
function fake(over: Partial<RawEditing> = {}) {
  const calls: Array<[string, unknown[]]> = [];
  const outcome = JSON.stringify(contract.outcome);
  const raw: RawEditing = {
    open: (...a) => void calls.push(["open", a]),
    apply: (...a) => (calls.push(["apply", a]), outcome),
    undo: () => (calls.push(["undo", []]), outcome),
    redo: () => (calls.push(["redo", []]), outcome),
    setUndoLimit: (n) => (calls.push(["setUndoLimit", [n]]), 3),
    project: () => '{"schema_version":1}',
    journal: () => '{"op":"delete"}\n',
    evaluate: () => "{}",
    snap: () => '{"time":0,"delta":0,"hit":null}',
    takeLog: () => '{"n":1,"r":"undo"}\n',
    checkpoint: () => '{"seq":0,"project":{}}',
    recover: () => '{"replayed":1,"dropped":0,"full_history":true,"valid_log":"x"}',
    ...over,
  };
  return { editing: createEditing(raw), calls };
}

test("the contract holds one example of every op the Op type allows", () => {
  assert.deepEqual(contract.ops.map((o) => o.op).sort(), ["add_effect", "add_marker", "add_mask", "add_media", "add_sequence", "add_track", "attach_audio", "batch", "close_gap", "delete", "delete_keyframe", "delete_marker", "detach_audio", "extend_edit", "group", "insert_clip", "insert_edit", "move", "move_effect", "move_keyframe", "move_marker", "move_mask", "move_track", "overwrite_edit", "remove_effect", "remove_mask", "remove_media", "remove_sequence", "remove_track", "reorder", "replace_media", "ripple_delete", "ripple_trim", "roll", "set_background", "set_canvas", "set_clip", "set_clip_audio", "set_clip_blend", "set_clip_ramp", "set_clip_reverse", "set_clip_speed", "set_clip_text", "set_clip_transform", "set_clip_transition", "set_easing", "set_effect_enabled", "set_effect_lut", "set_effect_value", "set_group", "set_keyframe", "set_link", "set_marker_props", "set_mask", "set_media", "set_media_tags", "set_range", "set_sequence_format", "set_track_props", "slide", "slip", "split", "trim_in", "trim_out", "ungroup"]);
});

test("a single op and a list go over as JSON (a list is one undo step); the coalesce key rides along", async () => {
  const { editing, calls } = fake();
  const out = await editing.apply(first, 7);
  assert.deepEqual(out, contract.outcome);
  await editing.apply(contract.ops);
  assert.deepEqual(JSON.parse(argsOf(calls, 0)[0] as string), first);
  assert.equal(argsOf(calls, 0)[1], 7);
  assert.deepEqual(JSON.parse(argsOf(calls, 1)[0] as string), contract.ops);
  assert.equal(argsOf(calls, 1)[1], undefined);
});

test("undo, redo, project and journal reach the engine and parse what comes back", async () => {
  const { editing, calls } = fake();
  assert.equal((await editing.undo()).can_undo, true);
  assert.equal((await editing.redo()).changed, true);
  assert.equal(((await editing.project()) as Project).schema_version, 1);
  assert.equal(await editing.journal(), '{"op":"delete"}\n');
  assert.deepEqual(calls.map((c) => c[0]), ["undo", "redo"]);
});

test("open sends the project as JSON", async () => {
  const { editing, calls } = fake();
  await editing.open({ schema_version: 1 } as Project);
  assert.equal(argsOf(calls, 0)[0], '{"schema_version":1}');
});

test("engine failures (thrown strings from wasm, rejections from Tauri) surface as Errors", async () => {
  const boom = { apply: () => { throw "Overlap { with: 1 }"; }, undo: () => Promise.reject("nothing"), open: () => { throw new Error("bad project"); } };
  const { editing } = fake(boom);
  await assert.rejects(editing.apply(first), (e: unknown) => e instanceof Error && /Overlap/.test(e.message));
  await assert.rejects(editing.undo(), (e: unknown) => e instanceof Error && e.message === "nothing");
  await assert.rejects(editing.open({} as Project), /bad project/);
});

test("a coalesce key outside u32 is refused before it reaches the engine", async () => {
  const { editing, calls } = fake();
  for (const bad of [-1, 1.5, 2 ** 32]) await assert.rejects(editing.apply(first, bad), /coalesce key/);
  assert.equal(calls.length, 0);
});

test("parseEditOutcome rejects the wrong shape", () => {
  assert.deepEqual(parseEditOutcome(JSON.stringify(contract.outcome)), contract.outcome);
  assert.throws(() => parseEditOutcome("null"), /not an object/);
  assert.throws(() => parseEditOutcome('{"revision":1}'), /wrong shape/);
});

test("evaluate sends the sequence, an exact tick count (bigint) and the audio window, and parses the frame description", async () => {
  const desc = { time: 5, frame: 0, video_time: 0, sample: 0, audio_samples: 8, layers: [], audio: [] };
  const { editing, calls } = fake({ evaluate: (...a) => (calls.push(["evaluate", a]), JSON.stringify(desc)) });
  assert.deepEqual(await editing.evaluate("seq", 5, 8), desc);
  assert.deepEqual(argsOf(calls, 0), ["seq", 5n, 8]);
  await editing.evaluate("seq", 9);
  assert.equal(argsOf(calls, 1)[2], 0);
});

test("evaluate refuses ticks that are not exact integers and bad window sizes", async () => {
  const { editing, calls } = fake();
  await assert.rejects(editing.evaluate("s", 1.5), /safe integer/);
  await assert.rejects(editing.evaluate("s", 2 ** 60), /safe integer/);
  await assert.rejects(editing.evaluate("s", 0, -1), /audioSamples/);
  assert.equal(calls.length, 0);
});

test("track op builders produce exactly the wire shapes pinned in the contract", () => {
  const byOp = (name: string) => contract.ops.find((o) => o.op === name);
  const add = byOp("add_track") as Extract<Op, { op: "add_track" }>;
  assert.deepEqual(addTrackOp(add.sequence, add.track, add.index), add);
  const rm = byOp("remove_track") as Extract<Op, { op: "remove_track" }>;
  assert.deepEqual(removeTrackOp(rm.track), rm);
  const mv = byOp("move_track") as Extract<Op, { op: "move_track" }>;
  assert.deepEqual(moveTrackOp(mv.track, mv.index), mv);
  const props = byOp("set_track_props") as Extract<Op, { op: "set_track_props" }>;
  const patch: Record<string, unknown> = { ...props };
  delete patch.op;
  delete patch.track;
  assert.deepEqual(setTrackPropsOp(props.track, patch), props);
  // `null` (reset) must survive JSON, an omitted field must stay omitted.
  assert.equal(JSON.stringify(setTrackPropsOp(props.track, { height: null })), `{"op":"set_track_props","track":"${props.track}","height":null}`);
});

test("snap sends the query as JSON, parses the answer and rejects non-integer or negative-tolerance input before the engine", async () => {
  const answer = { time: 100, delta: -3, hit: { time: 100, kind: "clip_edge" } };
  const { editing, calls } = fake({ snap: (...a) => (calls.push(["snap", a]), JSON.stringify(answer)) });
  assert.deepEqual(await editing.snap("seq", { t: 103, tolerance: 10, exclude: [], markers: [7], span: 50 }), answer);
  assert.equal(argsOf(calls, 0)[0], "seq");
  assert.deepEqual(JSON.parse(argsOf(calls, 0)[1] as string), { t: 103, tolerance: 10, exclude: [], markers: [7], span: 50 });
  await assert.rejects(editing.snap("seq", { t: 1.5, tolerance: 10 }));
  await assert.rejects(editing.snap("seq", { t: 1, tolerance: -1 }));
  assert.equal(calls.length, 1);
});

test("marker and range helpers build exactly the contract's ops", () => {
  const byOp = (name: string) => contract.ops.find((o) => o.op === name) as Op;
  const add = byOp("add_marker") as Extract<Op, { op: "add_marker" }>;
  assert.deepEqual(addMarkerOp(add.sequence, newMarker(add.marker.id, add.marker.time, { kind: "chapter", name: "Intro", colour: "#2de2d6" })), add);
  const mv = byOp("move_marker") as Extract<Op, { op: "move_marker" }>;
  assert.deepEqual(moveMarkerOp(mv.marker, mv.time), mv);
  const props = byOp("set_marker_props") as Extract<Op, { op: "set_marker_props" }>;
  assert.deepEqual(setMarkerPropsOp(props.marker, { name: "Part one", kind: "marker", colour: null }), props);
  assert.equal(JSON.stringify(setMarkerPropsOp(props.marker, { colour: null })), `{"op":"set_marker_props","marker":"${props.marker}","colour":null}`);
  const del = byOp("delete_marker") as Extract<Op, { op: "delete_marker" }>;
  assert.deepEqual(deleteMarkerOp(del.marker), del);
  const range = byOp("set_range") as Extract<Op, { op: "set_range" }>;
  assert.deepEqual(setRangeOp(range.sequence, range.range, true), range);
  assert.equal(JSON.stringify(setRangeOp(range.sequence, null)), `{"op":"set_range","sequence":"${range.sequence}","range":null}`);
});

test("setUndoLimit crosses as an integer and resolves to the dropped count; bad limits never reach the engine", async () => {
  const { editing, calls } = fake();
  assert.equal(await editing.setUndoLimit(300), 3);
  assert.equal(await editing.setUndoLimit(0), 3);
  assert.deepEqual(calls, [["setUndoLimit", [300]], ["setUndoLimit", [0]]]);
  await assert.rejects(editing.setUndoLimit(-1), /undo limit/);
  await assert.rejects(editing.setUndoLimit(1.5), /undo limit/);
  assert.equal(calls.length, 2);
});
