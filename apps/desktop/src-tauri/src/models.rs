//! Tauri commands for downloaded AI models (M3 T1-02): thin wrappers over `model_store`. Only `models_download` touches the network, and
//! only from the person's click. Progress arrives as `overcut://model-progress` (`[id, done, total]`); every request, when it ends, as
//! `overcut://model-request` (`[id, url, bytes]`) for the network log (XT-06). Failures reject with `{"code": ..., "message": ...}`.

use crate::desktop::app_data;
use crate::model_store::{self as store, Failure, ModelFile};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Emitter;

/// Cancel flags of the downloads that are running, by model id.
#[derive(Default)]
pub struct ModelDownloads(Mutex<HashMap<String, Arc<AtomicBool>>>);

/// `{"status": "missing"|"partial"|"ready", "bytes": n, "dir": path}` for one model version.
#[tauri::command]
pub fn models_state(
    app: tauri::AppHandle,
    id: String,
    version: String,
    names: Vec<String>,
) -> Result<String, String> {
    let root = app_data(&app)?;
    let (status, bytes) = store::state(&root, &id, &version, &names);
    let dir = store::version_dir(&root, &id, &version);
    Ok(format!(
        r#"{{"status":"{status}","bytes":{bytes},"dir":{}}}"#,
        store::json_str(&dir.to_string_lossy())
    ))
}

/// Downloads the model's missing files (parallel lists: one entry per file). Only ever called from the person's click.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn models_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, ModelDownloads>,
    id: String,
    version: String,
    names: Vec<String>,
    urls: Vec<String>,
    sha256: Vec<String>,
    bytes: Vec<u64>,
) -> Result<(), String> {
    if names.len() != urls.len() || names.len() != sha256.len() || names.len() != bytes.len() {
        return Err(Failure::Io("bad file list".into()).to_json());
    }
    let files: Vec<ModelFile> = (0..names.len())
        .map(|i| ModelFile {
            name: names[i].clone(),
            url: urls[i].clone(),
            sha256: sha256[i].clone(),
            bytes: bytes[i],
        })
        .collect();
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut running = state.0.lock().map_err(|e| e.to_string())?;
        if running.contains_key(&id) {
            return Err(r#"{"code":"io","message":"The download is already running."}"#.into());
        }
        running.insert(id.clone(), cancel.clone());
    }
    let root = app_data(&app);
    let handle = app.clone();
    let key = id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(), Failure> {
        let root = root.map_err(Failure::Io)?;
        let mut last = std::time::Instant::now();
        store::download(
            &root,
            &id,
            &version,
            &files,
            &store::HttpFetcher,
            &cancel,
            &mut |done, total| {
                if last.elapsed().as_millis() >= 100 || done == total {
                    last = std::time::Instant::now();
                    let _ = handle.emit("overcut://model-progress", (&id, done, total));
                }
            },
            &mut |url, n| {
                let _ = handle.emit("overcut://model-request", (&id, url, n));
            },
        )
    })
    .await;
    if let Ok(mut running) = state.0.lock() {
        running.remove(&key);
    }
    result.map_err(|e| e.to_string())?.map_err(|f| f.to_json())
}

/// Stops a running download of `id` (it then rejects with code `cancelled`; the partial file stays for a resume).
#[tauri::command]
pub fn models_cancel(state: tauri::State<'_, ModelDownloads>, id: String) {
    if let Ok(running) = state.0.lock() {
        if let Some(c) = running.get(&id) {
            c.store(true, Ordering::SeqCst);
        }
    }
}

/// Deletes every stored version of `id`, freeing its space.
#[tauri::command]
pub fn models_remove(
    app: tauri::AppHandle,
    state: tauri::State<'_, ModelDownloads>,
    id: String,
) -> Result<(), String> {
    models_cancel(state, id.clone());
    let root = app_data(&app)?;
    store::remove(&root, &id).map_err(|f| f.to_json())
}
