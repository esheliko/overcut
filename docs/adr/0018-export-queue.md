# 0018 Export queue and resume
**Status**: accepted (engineering, M2.1 T1-05; web). S12 bar met in the container (`tests/smoke/export-resume.spec.ts`, headless Chromium, software VP9): an export killed by a page reload after 120 of 270 frames resumed from frame 120 and produced a file **byte-identical** to an uninterrupted export (SHA-256 equal, 1 087 993 bytes, 270 of 270 frames); lost work < one segment (at most 4 s of video). **Desktop: not resumable yet** (see Consequences).

**Context.** A reload, a crashed tab or a phone that kills a background page lost a running export with no message (audit DESK-4, PHONE-3: 37% and 172 s of work gone). EX-03 asks for a persisted queue that resumes after a restart at the last safe segment. The browser export streamed encoder output straight into the muxer (Mediabunny), whose state lives only in memory, so a killed tab could not continue the file.

**Options.**
1. *No resume on web* (restart from zero, say so): the S12 fallback. Honest, but the work is lost.
2. *Serialize the muxer state*: Mediabunny keeps its index in memory and does not support it; a fork would be ours to maintain.
3. *Separate files per segment, concatenated at the end*: every segment would carry its own audio priming and headers; the join is a remux anyway.
4. *Chunk log + final mux* (chosen): the encoders write encoded chunks to an append-only log in OPFS; the muxer runs once at the end from the logs.

**Decision.**
- **Segments.** The picture is encoded in segments of `SEGMENT_SECONDS` = 4 s rounded up to whole keyframe intervals (120 frames at 30 fps, GOP 2 s). Every segment starts with a keyframe and is encoded by a **fresh `VideoEncoder`**. An uninterrupted run does exactly the same, so a resumed segment is encoded exactly as it would have been (byte-identical with a deterministic encoder, frame-equal with any). A fresh encoder must give the same decoder config (parameter sets) as the first one, or the export fails as `encode_failed` and the compatibility ladder takes over (one MP4 cannot hold two avcC).
- **Chunk logs.** `overcut-exports/jobs/<id>/video.log` and `audio.log`: `[kind][key][pad][timestamp f64 µs][duration f64 µs][bytes u32]` + data, written through a `FileSystemSyncAccessHandle` in the export worker. At a segment end the log is flushed, then the record moves on.
- **Job record.** `record-0.json` / `record-1.json` (written alternately, the reader keeps the highest `seq` that parses, so a write torn by a killed tab loses nothing) with: settings (without the files; `creationTime` pinned at the first start), a hash of the project snapshot (the snapshot itself is `project.json`), fingerprints of the source files (name, size, modified time), total and segment frames, `safeFrames` (a segment boundary) and `videoBytes` (log length at that point), the codec strings, the video decoder config, and `state` (`running` / `done` + where the finished file is).
- **Resume** (`ExportApi.resume(id, sources)`): the worker reads the record, cuts the video log back to `videoBytes`, and continues at `safeFrames`. If the record no longer fits (snapshot hash, length, encoder or a source file changed) it starts over and says so in the result's warnings.
- **Sound** is one pass after the picture into `audio.log` (mixing and encoding sound is cheap next to video), redone whole if the tab died during it; that keeps the audio encoder continuous (no Opus/AAC priming at segment joins).
- **Final mux**: both logs, merged by timestamp (video first on a tie), into the output file through the same muxer as before (fast-start MP4 or WebM). Then the logs are emptied and the record says `done`; a reload before the file is saved offers it again ("Export ready"). `result.remove()` / `discard()` delete the folder.
- **Queue** (`createExportQueue`, engine-client): runs one job at a time in arrival order; a second Export while one runs is queued ("Added to the export queue (2nd)"). The queue lives in the page; the jobs it runs are persisted as above. The queue panel is T1-06.
- `cleanupStaleExports()` keeps stored jobs and their output files.

**Consequences.**
- Storage: the encoded video is written twice (log, then file) and read once; at export bitrates (1 to 20 Mbps) that is small next to decoding and compositing. Peak OPFS use is about twice the file size until the mux ends.
- Each segment end drains the encoder (one flush per 4 s of video). Not measured on a device yet; the export speed numbers in `docs/features/export.md` are to be re-taken on the reference devices with this path.
- Cancel and failed jobs delete their folder; only a killed page leaves a resumable job.
- **Desktop (Tauri)**: the native encoder (libav, `apps/desktop/native-media`) writes the MP4 itself and gives no encoded chunks, so desktop jobs are not persisted: `resumable()` is empty and `resume()` answers `not_yet`. Follow-up: have the native encoder return encoded packets (then the same log + mux path applies), or write per-segment files and remux them.
- Not persisted: the queue order of jobs that had not started yet (only started jobs have a record).
