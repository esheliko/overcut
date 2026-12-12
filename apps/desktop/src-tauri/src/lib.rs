//! Native shell. Commands here mirror `packages/engine-client/src/tauri.ts`; keep them thin and forward to `app-core` / `app-timeline`.

mod desktop;
mod model_store;
mod models;
#[cfg(feature = "native-media")]
mod native;
#[cfg(any(test, feature = "native-media"))]
mod proxy_store;
pub mod speech;

use std::collections::HashMap;
use std::sync::Mutex;
use tauri::State;

/// The one open project (a window edits one project at a time in M1).
#[derive(Default)]
struct EditorState(Mutex<Option<app_timeline::Editor>>);

fn with_editor<T>(
    state: &State<'_, EditorState>,
    f: impl FnOnce(&mut app_timeline::Editor) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state
        .0
        .lock()
        .map_err(|_| "editor state poisoned".to_string())?;
    f(guard.as_mut().ok_or("no project is open")?)
}

#[tauri::command]
fn engine_info() -> String {
    app_core::engine_info_json()
}

#[tauri::command]
fn editor_open(state: State<'_, EditorState>, project_json: String) -> Result<(), String> {
    let editor = app_timeline::Editor::open(&project_json)?;
    *state
        .0
        .lock()
        .map_err(|_| "editor state poisoned".to_string())? = Some(editor);
    Ok(())
}

#[tauri::command]
fn editor_apply(
    state: State<'_, EditorState>,
    op_json: String,
    coalesce: Option<u32>,
) -> Result<String, String> {
    with_editor(&state, |e| e.apply_json(&op_json, coalesce))
}

#[tauri::command]
fn editor_undo(state: State<'_, EditorState>) -> Result<String, String> {
    with_editor(&state, |e| e.undo_json())
}

#[tauri::command]
fn editor_set_undo_limit(state: State<'_, EditorState>, limit: u32) -> Result<u32, String> {
    with_editor(&state, |e| Ok(e.set_undo_limit(limit as usize) as u32))
}

#[tauri::command]
fn editor_redo(state: State<'_, EditorState>) -> Result<String, String> {
    with_editor(&state, |e| e.redo_json())
}

#[tauri::command]
fn editor_project(state: State<'_, EditorState>) -> Result<String, String> {
    with_editor(&state, |e| Ok(e.project_json()))
}

#[tauri::command]
fn editor_journal(state: State<'_, EditorState>) -> Result<String, String> {
    with_editor(&state, |e| Ok(e.journal_jsonl()))
}

/// The webview's raw probe, normalised, plus the facts only the native side knows.
#[tauri::command]
fn capabilities(probe_json: String) -> Result<String, String> {
    let native = app_core::NativeInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cores: std::thread::available_parallelism()
            .ok()
            .map(|n| n.get() as u32),
    };
    app_core::capabilities_json(&probe_json, "tauri", Some(&native))
}

#[tauri::command]
fn editor_take_log(state: State<'_, EditorState>) -> Result<String, String> {
    with_editor(&state, |e| Ok(e.take_log()))
}

#[tauri::command]
fn editor_checkpoint(state: State<'_, EditorState>) -> Result<String, String> {
    with_editor(&state, |e| Ok(e.checkpoint_json()))
}

/// Replaces the open editor with one rebuilt from a base, a checkpoint and the commit log; returns the `Recovery` report JSON.
#[tauri::command]
fn editor_recover(
    state: State<'_, EditorState>,
    base_json: Option<String>,
    checkpoint_json: Option<String>,
    log: String,
) -> Result<String, String> {
    let (editor, report) =
        app_timeline::Editor::recover_json(base_json.as_deref(), checkpoint_json.as_deref(), &log)?;
    *state
        .0
        .lock()
        .map_err(|_| "editor state poisoned".to_string())? = Some(editor);
    Ok(report)
}

/// Reads an `.srt` / `.vtt` file (M3 T1-05); same answer as the wasm `subtitles_parse`.
#[tauri::command]
fn subtitles_parse(src: String, name: String) -> Result<String, String> {
    app_timeline::subtitles::parse_json(&src, &name)
}

/// The built-in effect and transition manifests (EF-20, ADR 0022); same answer as the wasm `effects_catalog`.
#[tauri::command]
fn effects_catalog() -> String {
    app_fx::catalog_json()
}

/// Writes cues as an `srt` / `vtt` file (M3 T2-06); same answer as the wasm `subtitles_write`.
#[tauri::command]
fn subtitles_write(cues_json: String, format: String) -> Result<String, String> {
    app_timeline::subtitles::write_json(&cues_json, &format)
}

#[tauri::command]
fn media_fingerprint(size: f64, first: Vec<u8>, last: Vec<u8>) -> Result<String, String> {
    if !(size >= 0.0 && size.fract() == 0.0 && size < 9_007_199_254_740_992.0) {
        return Err(
            r#"{"code":"invalid","message":"file size must be a whole number of bytes"}"#.into(),
        );
    }
    app_model::fingerprint(size as u64, &first, &last).map_err(|e| e.to_json())
}

/// Project folders live under the projects root: the folder the person chose, else `<app data>/projects` (`app_store::desktop`).
fn project_dir(app: &tauri::AppHandle, project: &str) -> Result<app_store::ProjectDir, String> {
    app_store::desktop::project_dir(&desktop::app_data(app)?, project).map_err(|e| e.to_string())
}

// Storage errors cross as `{"code","message"}` JSON so the UI can say what happened (disk full, no permission) instead of failing silently.
fn io_err(e: std::io::Error) -> String {
    let code = match e.kind() {
        std::io::ErrorKind::PermissionDenied => "permission",
        std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded => "quota",
        _ => "io",
    };
    let message = e.to_string().replace('\\', "\\\\").replace('"', "\\\"");
    format!(r#"{{"code":"{code}","message":"{message}"}}"#)
}

#[tauri::command]
fn store_read(
    app: tauri::AppHandle,
    project: String,
    name: String,
) -> Result<Option<Vec<u8>>, String> {
    project_dir(&app, &project)?.read(&name).map_err(io_err)
}

#[tauri::command]
fn store_write_atomic(
    app: tauri::AppHandle,
    project: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    project_dir(&app, &project)?
        .write_atomic(&name, &bytes)
        .map_err(io_err)
}

#[tauri::command]
fn store_append(
    app: tauri::AppHandle,
    project: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    project_dir(&app, &project)?
        .append(&name, &bytes)
        .map_err(io_err)
}

#[tauri::command]
fn store_truncate(
    app: tauri::AppHandle,
    project: String,
    name: String,
    size: u64,
) -> Result<(), String> {
    project_dir(&app, &project)?
        .truncate(&name, size)
        .map_err(io_err)
}

#[tauri::command]
fn store_remove(app: tauri::AppHandle, project: String, name: String) -> Result<(), String> {
    project_dir(&app, &project)?.remove(&name).map_err(io_err)
}

/// Same contract as `project_open` in `crates/wasm`. Bytes cross IPC as JSON arrays for now (project files are small).
#[tauri::command]
fn project_open(bytes: Vec<u8>) -> Result<String, String> {
    app_model::open_json(&bytes).map_err(|e| e.to_json())
}

#[tauri::command]
fn project_save(project_json: String, previous: Vec<u8>) -> Result<Vec<u8>, String> {
    app_model::save_bytes(&project_json, &previous).map_err(|e| e.to_json())
}

#[tauri::command]
fn editor_evaluate(
    state: State<'_, EditorState>,
    sequence: String,
    ticks: i64,
    audio_samples: u32,
) -> Result<String, String> {
    with_editor(&state, |e| e.evaluate_json(&sequence, ticks, audio_samples))
}

#[tauri::command]
fn editor_snap(
    state: State<'_, EditorState>,
    sequence: String,
    params: String,
) -> Result<String, String> {
    with_editor(&state, |e| e.snap_json(&sequence, &params))
}

/// Waveform jobs and parsed peaks files, by id (mirrors `PeaksJob` / `PeaksView` in `crates/wasm`).
#[derive(Default)]
struct PeaksState {
    next: u32,
    jobs: HashMap<u32, app_audio::peaks::PeaksBuilder>,
    views: HashMap<u32, app_audio::peaks::Peaks>,
}

fn with_peaks<T>(
    state: &State<'_, Mutex<PeaksState>>,
    f: impl FnOnce(&mut PeaksState) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state
        .lock()
        .map_err(|_| "peaks state poisoned".to_string())?;
    f(&mut guard)
}

/// Starts an extraction; returns `{id, next_frame}` JSON. `resume` is a cached partial file (empty = fresh).
#[tauri::command]
fn peaks_job_begin(
    state: State<'_, Mutex<PeaksState>>,
    sample_rate: u32,
    channels: u16,
    resume: Vec<u8>,
) -> Result<String, String> {
    with_peaks(&state, |s| {
        let b = if resume.is_empty() {
            app_audio::peaks::PeaksBuilder::new(sample_rate, channels)
        } else {
            app_audio::peaks::PeaksBuilder::resume(&resume, channels).map_err(|e| e.to_string())?
        };
        s.next += 1;
        let (id, next_frame) = (s.next, b.next_frame());
        s.jobs.insert(id, b);
        Ok(format!("{{\"id\":{id},\"next_frame\":{next_frame}}}"))
    })
}

#[tauri::command]
fn peaks_job_push(
    state: State<'_, Mutex<PeaksState>>,
    id: u32,
    pcm: Vec<i16>,
) -> Result<(), String> {
    with_peaks(&state, |s| {
        s.jobs.get_mut(&id).ok_or("no such job")?.push(&pcm);
        Ok(())
    })
}

#[tauri::command]
fn peaks_job_snapshot(state: State<'_, Mutex<PeaksState>>, id: u32) -> Result<Vec<u8>, String> {
    with_peaks(&state, |s| {
        Ok(s.jobs.get(&id).ok_or("no such job")?.snapshot().to_bytes())
    })
}

#[tauri::command]
fn peaks_job_finish(state: State<'_, Mutex<PeaksState>>, id: u32) -> Result<Vec<u8>, String> {
    with_peaks(&state, |s| {
        Ok(s.jobs.remove(&id).ok_or("no such job")?.finish().to_bytes())
    })
}

#[tauri::command]
fn peaks_job_drop(state: State<'_, Mutex<PeaksState>>, id: u32) -> Result<(), String> {
    with_peaks(&state, |s| {
        s.jobs.remove(&id);
        Ok(())
    })
}

/// Parses a peaks file; returns `{id, sample_rate, frames, complete}` JSON.
#[tauri::command]
fn peaks_view_open(state: State<'_, Mutex<PeaksState>>, bytes: Vec<u8>) -> Result<String, String> {
    with_peaks(&state, |s| {
        let p = app_audio::peaks::Peaks::from_bytes(&bytes).map_err(|e| e.to_string())?;
        s.next += 1;
        let id = s.next;
        let json = format!(
            "{{\"id\":{id},\"sample_rate\":{},\"frames\":{},\"complete\":{}}}",
            p.sample_rate, p.frames, p.complete
        );
        s.views.insert(id, p);
        Ok(json)
    })
}

#[tauri::command]
fn peaks_view_columns(
    state: State<'_, Mutex<PeaksState>>,
    id: u32,
    start_frame: f64,
    frames_per_px: f64,
    count: usize,
) -> Result<Vec<i16>, String> {
    with_peaks(&state, |s| {
        let mut pairs = Vec::with_capacity(count);
        s.views.get(&id).ok_or("no such peaks view")?.columns(
            start_frame,
            frames_per_px,
            count,
            &mut pairs,
        );
        Ok(pairs.into_iter().flatten().collect())
    })
}

#[tauri::command]
fn peaks_view_close(state: State<'_, Mutex<PeaksState>>, id: u32) -> Result<(), String> {
    with_peaks(&state, |s| {
        s.views.remove(&id);
        Ok(())
    })
}

/// Proxy plan (ADR 0016): `ProxyInput` JSON -> `ProxyPlan` JSON. Same code as the web (`app_media::proxy`).
#[tauri::command]
fn proxy_plan(input: String) -> Result<String, String> {
    app_media::proxy::plan_json(&input)
}

/// Proxy resume: a plan's shape, the stored manifest and the segment files present -> `{job, drop}` JSON.
#[tauri::command]
fn proxy_resume(shape: String, manifest: String, files: Vec<u32>) -> Result<String, String> {
    app_media::proxy::resume_json(&shape, &manifest, &files)
}

/// One event applied to a proxy job; rejects an invalid transition.
#[tauri::command]
fn proxy_step(job: String, event: String) -> Result<String, String> {
    app_media::proxy::step_json(&job, &event)
}

macro_rules! handlers {
    ($($extra:path),*) => {
        tauri::generate_handler![
            engine_info,
            editor_open,
            editor_apply,
            editor_undo,
            editor_redo,
            editor_set_undo_limit,
            editor_project,
            editor_journal,
            capabilities,
            editor_take_log,
            editor_checkpoint,
            editor_recover,
            media_fingerprint,
            subtitles_parse,
            subtitles_write,
            effects_catalog,
            store_read,
            store_write_atomic,
            store_append,
            store_truncate,
            store_remove,
            project_open,
            project_save,
            editor_evaluate,
            editor_snap,
            peaks_job_begin,
            peaks_job_push,
            peaks_job_snapshot,
            peaks_job_finish,
            peaks_job_drop,
            peaks_view_open,
            peaks_view_columns,
            peaks_view_close,
            desktop::desktop_launch_files,
            desktop::desktop_pick_media,
            desktop::desktop_file_size,
            desktop::desktop_read_range,
            desktop::desktop_projects_folder,
            desktop::desktop_choose_projects_folder,
            desktop::desktop_save_export,
            desktop::desktop_open_project,
            desktop::desktop_save_project,
            desktop::desktop_reveal,
            desktop::desktop_pick_folder,
            desktop::desktop_collect_copy,
            desktop::desktop_codecs,
            proxy_plan,
            proxy_resume,
            proxy_step,
            desktop::desktop_enable_h264,
            desktop::desktop_cancel_h264,
            models::models_state,
            models::models_download,
            models::models_cancel,
            models::models_remove,
            speech::commands::speech_native_info,
            speech::commands::speech_transcribe,
            speech::commands::speech_cancel $(, $extra)*]
    };
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(desktop::on_window_event)
        .manage(EditorState::default())
        .manage(desktop::H264Download::default())
        .manage(desktop::LaunchFiles::default())
        .manage(models::ModelDownloads::default())
        .manage(speech::commands::SpeechJobs::default())
        .manage(Mutex::new(PeaksState::default()))
        .setup(|app| {
            // An OpenH264 library the person downloaded earlier is loaded before libav is first used. No network call, nothing when absent.
            #[cfg(feature = "native-media")]
            if let Ok(dir) = desktop::app_data(app.handle()) {
                app_native_media::openh264::preload_installed(&dir);
            }
            // "Open with" / double-click on Windows and Linux pass the files as arguments; the page takes them with `desktop_launch_files`.
            desktop::queue_launch_files(
                app.handle(),
                std::env::args_os().skip(1).map(std::path::PathBuf::from),
            );
            Ok(())
        });
    #[cfg(feature = "native-media")]
    let builder = builder
        .manage(native::NativeState::default())
        .invoke_handler(handlers![
            native::native_info,
            native::native_stash_begin,
            native::native_stash_append,
            native::native_stash_end,
            native::native_stash_remove,
            native::native_media_open,
            native::native_media_frame,
            native::native_media_audio,
            native::native_media_close,
            native::native_export_begin,
            native::native_export_video,
            native::native_export_audio,
            native::native_export_finish,
            native::native_export_cancel,
            native::native_export_read,
            native::native_export_remove,
            native::native_export_write,
            native::native_proxy_segment,
            native::native_proxy_files,
            native::native_proxy_clear,
            native::native_proxy_manifest,
            native::native_proxy_save_manifest,
            native::native_proxy_drop,
            native::native_proxy_evict
        ]);
    #[cfg(not(feature = "native-media"))]
    let builder = builder.invoke_handler(handlers![]);
    builder
        .build(tauri::generate_context!())
        .expect("error while building the application")
        .run(|app, event| {
            // macOS (and iOS) deliver "Open with" as an event, not as arguments.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = event {
                desktop::queue_launch_files(app, urls.iter().filter_map(|u| u.to_file_path().ok()));
            }
            #[cfg(not(any(target_os = "macos", target_os = "ios")))]
            let _ = (app, event);
        });
}
