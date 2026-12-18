# 0024 Interchange: importing other editors' projects (CapCut first)
**Status**: accepted (engineering, 2026-12-18, CapCut import thread; additive, no ABI bump; the owner may overrule).

**Context.** The owner asked to open CapCut projects in OverCut (PM-15, pulled into M5). PM-14 (EDL, FCPXML, OpenTimelineIO) is planned for
M7 and will need the same kind of code: read a foreign timeline, map it onto `app-model`, say what did not map. That code is pure (text in,
`Project` out), must run the same on the web and in the desktop app, and must not grow `app-model` (the document) or `app-timeline` (edits)
with foreign formats.

**Decision.**
1. A new crate **`app-interchange`** (`crates/interchange`) holds importers. It depends on `app-model` (to build the project) and `app-fx`
   (to name built-in effects and transitions); nothing depends on it except the bindings. Module map: `model -> fx -> interchange`, beside
   `render`/`export`, no back edge.
2. Each importer returns a whole new `Project` plus a **report** (counts, close matches, left-out items, media to find). It does not go through
   edit operations: an import creates a project, like opening a `.overcut`, so there is nothing to undo inside it.
3. One door: `Engine.importCapcut(bytes)` on both backends (wasm `capcut_import`, Tauri command `capcut_import`). Input is bytes (zip, one
   draft, or a folder bundle) so the browser never hands the engine a path. Fresh ids come from a seed the client passes.
4. Media stay **references** (`path:` uris, no hash); the existing relink flow finds them. The importer never reads media.

**Consequences.** CapCut import ships in M5 with no schema change; PM-14 later adds `interchange::fcpxml` etc. next to `capcut` with the same
report shape. The wasm package grows by the CapCut mapping (serde_json and zip were already linked). CapCut's format is undocumented and
changes: the importer reads defensively (missing fields never panic) and the report says what was approximated.

**Options considered.** (a) Parse CapCut in TypeScript in the UI: fast to write, but the desktop app and tests would duplicate it and the UI
would build `Project` JSON by hand. (b) Put importers in `app-model`: mixes foreign formats into the document crate. (c) **A separate engine
crate (chosen)**.
