//! Auto captions on the native ONNX Runtime (M3 T1-02b, ADR 0008 "Results", `docs/features/captions.md` "Desktop"). The page's captions
//! Worker mixes the sequence to 16 kHz mono; this module runs Whisper over it with the same Rust pipeline as the web
//! (`app_ai::stt::Transcriber`), only the two networks run here, on ONNX Runtime through the `ort` crate.
//!
//! ONNX Runtime is loaded at run time (`ort`'s `load-dynamic`): the shell builds and starts without it, and when no library is found the
//! page keeps the web path (onnxruntime-web, tiny). [`runtime_candidates`] lists where the library is looked for.
//!
//! The networks sit behind [`Graphs`], so the decoder's input/output contract (the merged `_timestamped` export: key/value caches, the
//! `use_cache_branch` switch, cross-attention outputs for word timings) is unit-tested without a model; [`OrtGraphs`] is the real one.

use app_ai::stt::{
    self, DecodeOut, SpeechModel, SttError, SttOptions, Transcriber, Vocab, WhisperConfig,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Encoder frames per 30 s window (the cross-attention's last axis).
const FRAMES: usize = 1500;

/// The files a Whisper model needs, as the registry names them (the desktop store flattens `/` to `_` on disk).
pub const MODEL_FILES: [&str; 5] = [
    "onnx/encoder_model.onnx",
    "onnx/decoder_model_merged.onnx",
    "config.json",
    "generation_config.json",
    "vocab.json",
];

/// The decoder's shape (`config.json`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Dims {
    pub layers: usize,
    pub heads: usize,
    pub head_dim: usize,
    pub mels: usize,
}

impl Dims {
    pub fn from_config_json(json: &str) -> Result<Dims, SttError> {
        let v: serde_json::Value =
            serde_json::from_str(json).map_err(|e| SttError::Model(format!("config.json: {e}")))?;
        let get = |k: &str| {
            v.get(k)
                .and_then(serde_json::Value::as_u64)
                .map(|n| n as usize)
        };
        let (layers, heads, d_model) = match (
            get("decoder_layers"),
            get("decoder_attention_heads"),
            get("d_model"),
        ) {
            (Some(l), Some(h), Some(d)) if l > 0 && h > 0 && d % h == 0 => (l, h, d),
            _ => return Err(SttError::Model("config.json: no decoder shape".into())),
        };
        Ok(Dims {
            layers,
            heads,
            head_dim: d_model / heads,
            mels: get("num_mel_bins").unwrap_or(80),
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Net {
    Encoder,
    Decoder,
}

/// Runs the two networks on named tensors. `Value` is the runtime's own tensor, so caches stay inside it between steps.
pub trait Graphs {
    type Value;
    fn f32(&self, shape: &[usize], data: Vec<f32>) -> Result<Self::Value, SttError>;
    fn i64(&self, shape: &[usize], data: Vec<i64>) -> Result<Self::Value, SttError>;
    fn bool(&self, shape: &[usize], data: Vec<bool>) -> Result<Self::Value, SttError>;
    /// The shape and data of a float tensor.
    fn read<'a>(&self, v: &'a Self::Value) -> Result<(Vec<usize>, &'a [f32]), SttError>;
    fn run(
        &mut self,
        net: Net,
        inputs: &[(&str, &Self::Value)],
    ) -> Result<HashMap<String, Self::Value>, SttError>;
}

/// The key/value caches of one token sequence: self-attention (grows per step) and cross-attention (fixed per window), per layer `[key, value]`.
pub struct KvCache<V> {
    decoder: Vec<V>,
    encoder: Vec<V>,
}

/// Whisper over any [`Graphs`]: the `SpeechModel` the pipeline drives.
pub struct Whisper<G: Graphs> {
    graphs: G,
    dims: Dims,
    heads: Vec<(usize, usize)>,
}

fn take<V>(out: &mut HashMap<String, V>, name: &str) -> Result<V, SttError> {
    out.remove(name)
        .ok_or_else(|| SttError::Model(format!("the model has no output {name}")))
}

impl<G: Graphs> Whisper<G> {
    pub fn new(graphs: G, dims: Dims, alignment_heads: Vec<(usize, usize)>) -> Whisper<G> {
        Whisper {
            graphs,
            dims,
            heads: alignment_heads,
        }
    }
}

impl<G: Graphs> SpeechModel for Whisper<G> {
    type Features = G::Value;
    type Cache = Option<KvCache<G::Value>>;

    fn encode(&mut self, mel: &[f32]) -> Result<G::Value, SttError> {
        let m = self.dims.mels;
        let input = self.graphs.f32(&[1, m, mel.len() / m], mel.to_vec())?;
        let mut out = self
            .graphs
            .run(Net::Encoder, &[("input_features", &input)])?;
        take(&mut out, "last_hidden_state")
    }

    fn new_cache(&mut self) -> Self::Cache {
        None
    }

    fn decode_step(
        &mut self,
        tokens: &[u32],
        features: &G::Value,
        cache: &mut Self::Cache,
        attention: bool,
    ) -> Result<DecodeOut, SttError> {
        let Dims {
            layers,
            heads,
            head_dim,
            ..
        } = self.dims;
        let n = tokens.len();
        let ids = self
            .graphs
            .i64(&[1, n], tokens.iter().map(|&t| t as i64).collect())?;
        let use_cache = self.graphs.bool(&[1], vec![cache.is_some()])?;
        let empty = if cache.is_none() {
            Some(self.graphs.f32(&[1, heads, 0, head_dim], Vec::new())?)
        } else {
            None
        };
        let names: Vec<String> = (0..layers)
            .flat_map(|l| {
                ["decoder", "encoder"].into_iter().flat_map(move |kind| {
                    ["key", "value"].map(|kv| format!("past_key_values.{l}.{kind}.{kv}"))
                })
            })
            .collect();
        let mut inputs: Vec<(&str, &G::Value)> = vec![
            ("input_ids", &ids),
            ("encoder_hidden_states", features),
            ("use_cache_branch", &use_cache),
        ];
        for (k, name) in names.iter().enumerate() {
            // k = (layer * 2 + kind) * 2 + kv, as `names` is built.
            let (l, kind, kv) = (k / 4, (k / 2) % 2, k % 2);
            let v = match (cache.as_ref(), empty.as_ref()) {
                (Some(c), _) if kind == 0 => &c.decoder[l * 2 + kv],
                (Some(c), _) => &c.encoder[l * 2 + kv],
                (None, Some(e)) => e,
                (None, None) => return Err(SttError::Protocol("no past for the decoder")),
            };
            inputs.push((name.as_str(), v));
        }
        let mut out = self.graphs.run(Net::Decoder, &inputs)?;

        let mut decoder = Vec::with_capacity(layers * 2);
        for l in 0..layers {
            for kv in ["key", "value"] {
                decoder.push(take(&mut out, &format!("present.{l}.decoder.{kv}"))?);
            }
        }
        match cache {
            Some(c) => c.decoder = decoder,
            None => {
                let mut encoder = Vec::with_capacity(layers * 2);
                for l in 0..layers {
                    for kv in ["key", "value"] {
                        encoder.push(take(&mut out, &format!("present.{l}.encoder.{kv}"))?);
                    }
                }
                *cache = Some(KvCache { decoder, encoder });
            }
        }

        let logits_v = take(&mut out, "logits")?;
        let (shape, all) = self.graphs.read(&logits_v)?;
        let vocab = *shape.last().unwrap_or(&0);
        if vocab == 0 || all.len() < n * vocab {
            return Err(SttError::Model("the decoder returned no logits".into()));
        }
        let logits = all[(n - 1) * vocab..n * vocab].to_vec();
        let mut attn = Vec::new();
        if attention {
            attn = vec![0f32; self.heads.len() * n * FRAMES];
            for (i, &(layer, head)) in self.heads.iter().enumerate() {
                let v = out
                    .get(&format!("cross_attentions.{layer}"))
                    .ok_or_else(|| SttError::Model(format!("the model has no output cross_attentions.{layer} (not a _timestamped export?)")))?;
                let (s, src) = self.graphs.read(v)?;
                let f = *s.get(3).unwrap_or(&0);
                if s.len() != 4 || head >= s[1] || s[2] != n || src.len() < s[1] * n * f {
                    return Err(SttError::Model(format!(
                        "cross_attentions.{layer} has shape {s:?}"
                    )));
                }
                let keep = f.min(FRAMES);
                for r in 0..n {
                    let from = (head * n + r) * f;
                    let to = (i * n + r) * FRAMES;
                    attn[to..to + keep].copy_from_slice(&src[from..from + keep]);
                }
            }
        }
        Ok(DecodeOut {
            logits,
            attention: attn,
        })
    }
}

/// The model's text files, read once.
pub struct WhisperText {
    pub dims: Dims,
    pub cfg: WhisperConfig,
    pub vocab: Vocab,
}

/// Where a model file is in a model folder: the desktop store's flattened name, or the registry's nested one (a test cache).
pub fn model_file(dir: &Path, name: &str) -> PathBuf {
    let flat = dir.join(name.replace('/', "_"));
    if flat.is_file() {
        flat
    } else {
        dir.join(name)
    }
}

pub fn read_text(dir: &Path) -> Result<WhisperText, SttError> {
    let read = |n: &str| {
        std::fs::read_to_string(model_file(dir, n))
            .map_err(|e| SttError::Model(format!("{n}: {e}")))
    };
    Ok(WhisperText {
        dims: Dims::from_config_json(&read("config.json")?)?,
        cfg: WhisperConfig::from_generation_json(&read("generation_config.json")?)?,
        vocab: Vocab::from_json(&read("vocab.json")?)?,
    })
}

/// What one recognition took, for the page's stats.
pub struct Timing {
    pub load_seconds: f64,
    pub speech_seconds: f64,
    pub threads: usize,
}

/// Recognises `audio` (16 kHz mono) with the model in `dir`; `progress` gets 0..1 per window and returns false to cancel. The result is
/// the pipeline's transcript JSON (`app_ai::stt::result_json`).
pub fn transcribe(
    dir: &Path,
    audio: &[f32],
    language: Option<String>,
    threads: usize,
    progress: impl FnMut(f64) -> bool,
) -> Result<(String, Timing), SttError> {
    let t0 = std::time::Instant::now();
    let text = read_text(dir)?;
    let graphs = ort_backend::OrtGraphs::load(dir, threads)?;
    let mut model = Whisper::new(graphs, text.dims, text.cfg.alignment_heads.clone());
    let opts = SttOptions {
        language,
        word_timestamps: true,
        n_mels: text.dims.mels,
    };
    let mut t = Transcriber::new(audio, text.cfg, text.vocab, opts)?;
    let load_seconds = t0.elapsed().as_secs_f64();
    let t1 = std::time::Instant::now();
    stt::run(&mut model, &mut t, progress)?;
    Ok((
        stt::result_json(&t),
        Timing {
            load_seconds,
            speech_seconds: t1.elapsed().as_secs_f64(),
            threads,
        },
    ))
}

/// Threads for one recognition: every logical core, at most 8 (more stops paying off for base and tiny).
pub fn default_threads() -> usize {
    std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .min(8)
}

/// Where ONNX Runtime is looked for, in order: `ORT_DYLIB_PATH`, then each of `dirs` (the app's bundled resources, beside the
/// executable, macOS's `Frameworks`, `<app data>/runtimes/onnxruntime/`).
pub fn runtime_candidates(dirs: &[PathBuf]) -> Vec<PathBuf> {
    let name = format!(
        "{}onnxruntime{}",
        std::env::consts::DLL_PREFIX,
        std::env::consts::DLL_SUFFIX
    );
    let mut out = Vec::new();
    if let Some(p) = std::env::var_os("ORT_DYLIB_PATH").filter(|p| !p.is_empty()) {
        out.push(PathBuf::from(p));
    }
    out.extend(dirs.iter().map(|d| d.join(&name)));
    out
}

pub use ort_backend::{load_runtime, OrtGraphs};

mod ort_backend {
    use super::{Graphs, Net};
    use app_ai::stt::SttError;
    use ort::environment::Environment;
    use ort::session::builder::GraphOptimizationLevel;
    use ort::session::Session;
    use ort::value::{DynValue, Tensor};
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::{Mutex, OnceLock};

    fn err(e: impl std::fmt::Display) -> SttError {
        SttError::Model(e.to_string())
    }

    /// The loaded runtime: its path and version, or why none could be loaded (the reason of the last candidate tried).
    static RUNTIME: OnceLock<Result<(PathBuf, String), String>> = OnceLock::new();
    static ENV: OnceLock<Environment> = OnceLock::new();
    static LOADING: Mutex<()> = Mutex::new(());

    /// Loads ONNX Runtime from the first candidate that works (once per process; later calls return the same answer).
    pub fn load_runtime(candidates: &[PathBuf]) -> Result<(PathBuf, String), String> {
        let _guard = LOADING.lock().unwrap_or_else(|p| p.into_inner());
        RUNTIME
            .get_or_init(|| {
                let mut why = String::from("no ONNX Runtime library was found");
                for path in candidates.iter().filter(|p| p.is_file()) {
                    match ort::init_from(path) {
                        Ok(builder) => {
                            match builder.with_name("overcut").with_telemetry(false).build() {
                                Ok(env) => {
                                    let _ = ENV.set(env);
                                    let version = version_of(path).unwrap_or_default();
                                    return Ok((path.clone(), version));
                                }
                                Err(e) => why = format!("{}: {e}", path.display()),
                            }
                        }
                        Err(e) => why = format!("{}: {e}", path.display()),
                    }
                }
                Err(why)
            })
            .clone()
    }

    /// The library's own version string (`OrtGetApiBase()->GetVersionString()`), read from a second handle to the loaded library.
    fn version_of(path: &Path) -> Option<String> {
        // SAFETY: the library was just loaded by ort from this path (so its initialisers already ran); `OrtGetApiBase` takes no
        // arguments and returns a static table whose `GetVersionString` returns a static NUL-terminated string.
        unsafe {
            let lib = libloading::Library::new(path).ok()?;
            let get: libloading::Symbol<unsafe extern "C" fn() -> *const ort::sys::OrtApiBase> =
                lib.get(b"OrtGetApiBase").ok()?;
            let base = get();
            if base.is_null() {
                return None;
            }
            let v = ((*base).GetVersionString)();
            (!v.is_null()).then(|| std::ffi::CStr::from_ptr(v).to_string_lossy().into_owned())
        }
    }

    pub struct OrtGraphs {
        encoder: Session,
        decoder: Session,
    }

    impl OrtGraphs {
        /// Opens the encoder and the merged decoder of the model in `dir`. The runtime must be loaded first ([`load_runtime`]).
        pub fn load(dir: &Path, threads: usize) -> Result<OrtGraphs, SttError> {
            let env = ENV
                .get()
                .ok_or_else(|| SttError::Model("ONNX Runtime is not loaded".into()))?;
            let open = |name: &str| -> Result<Session, SttError> {
                Session::builder(env)
                    .map_err(err)?
                    .with_optimization_level(GraphOptimizationLevel::Level3)
                    .map_err(err)?
                    .with_intra_threads(threads.max(1))
                    .map_err(err)?
                    .commit_from_file(super::model_file(dir, name))
                    .map_err(|e| SttError::Model(format!("{name}: {e}")))
            };
            Ok(OrtGraphs {
                encoder: open("onnx/encoder_model.onnx")?,
                decoder: open("onnx/decoder_model_merged.onnx")?,
            })
        }
    }

    fn dims(shape: &[usize]) -> Vec<i64> {
        shape.iter().map(|&d| d as i64).collect()
    }

    impl Graphs for OrtGraphs {
        type Value = DynValue;
        fn f32(&self, shape: &[usize], data: Vec<f32>) -> Result<DynValue, SttError> {
            Ok(Tensor::from_array((dims(shape), data))
                .map_err(err)?
                .into_dyn())
        }
        fn i64(&self, shape: &[usize], data: Vec<i64>) -> Result<DynValue, SttError> {
            Ok(Tensor::from_array((dims(shape), data))
                .map_err(err)?
                .into_dyn())
        }
        fn bool(&self, shape: &[usize], data: Vec<bool>) -> Result<DynValue, SttError> {
            Ok(Tensor::from_array((dims(shape), data))
                .map_err(err)?
                .into_dyn())
        }
        fn read<'a>(&self, v: &'a DynValue) -> Result<(Vec<usize>, &'a [f32]), SttError> {
            let (shape, data) = v.try_extract_tensor::<f32>().map_err(err)?;
            Ok((shape.iter().map(|&d| d.max(0) as usize).collect(), data))
        }
        fn run(
            &mut self,
            net: Net,
            inputs: &[(&str, &DynValue)],
        ) -> Result<HashMap<String, DynValue>, SttError> {
            let session = match net {
                Net::Encoder => &mut self.encoder,
                Net::Decoder => &mut self.decoder,
            };
            let feeds: Vec<(
                std::borrow::Cow<'_, str>,
                ort::session::SessionInputValue<'_>,
            )> = inputs.iter().map(|&(n, v)| (n.into(), v.into())).collect();
            let mut out = session.run(feeds).map_err(err)?;
            let names: Vec<String> = out.keys().map(str::to_string).collect();
            Ok(names
                .into_iter()
                .filter_map(|n| out.remove(&n).map(|v| (n, v)))
                .collect())
        }
    }
}

/// The Tauri commands: `speech_native_info`, `speech_transcribe` (raw body: the audio as little-endian f32), `speech_cancel`.
pub mod commands {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use tauri::ipc::{InvokeBody, Request};
    use tauri::{Emitter, Manager};

    /// Cancel flags of the recognitions that are running, by job id.
    #[derive(Default)]
    pub struct SpeechJobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

    fn failure(code: &str, message: &str) -> String {
        serde_json::json!({ "code": code, "message": message }).to_string()
    }

    fn runtime(app: &tauri::AppHandle) -> Result<(PathBuf, String), String> {
        let mut dirs = Vec::new();
        if let Ok(d) = app.path().resource_dir() {
            dirs.push(d);
        }
        if let Some(d) = std::env::current_exe()
            .ok()
            .and_then(|e| e.parent().map(Path::to_path_buf))
        {
            dirs.push(d.join("../Frameworks"));
            dirs.push(d);
        }
        if let Ok(d) = crate::desktop::app_data(app) {
            dirs.push(d.join("runtimes").join("onnxruntime"));
        }
        load_runtime(&runtime_candidates(&dirs))
    }

    /// `{"available": true, "version": "1.31.1", "threads": 8}`, or `{"available": false, "reason": ...}`. Loads the runtime (no network).
    #[tauri::command]
    pub async fn speech_native_info(app: tauri::AppHandle) -> String {
        match tauri::async_runtime::spawn_blocking(move || runtime(&app)).await {
            Ok(Ok((_, version))) => {
                serde_json::json!({ "available": true, "version": version, "threads": default_threads() }).to_string()
            }
            Ok(Err(why)) => serde_json::json!({ "available": false, "reason": why }).to_string(),
            Err(e) => serde_json::json!({ "available": false, "reason": e.to_string() }).to_string(),
        }
    }

    fn header(request: &Request<'_>, name: &str) -> Option<String> {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
    }

    /// Recognises 16 kHz mono audio (the raw body) with an installed model (`x-model`, `x-version`; `x-language` optional) off the main
    /// thread. Progress: `overcut://speech-progress` `[job, 0..1]`. Resolves to the transcript JSON plus `load_seconds`,
    /// `speech_seconds`, `threads`; rejects with `{"code": "model_missing" | "cancelled" | "failed", "message": ...}`.
    #[tauri::command]
    pub async fn speech_transcribe(
        app: tauri::AppHandle,
        state: tauri::State<'_, SpeechJobs>,
        request: Request<'_>,
    ) -> Result<String, String> {
        let bytes = match request.body() {
            InvokeBody::Raw(b) => b,
            InvokeBody::Json(_) => {
                return Err(failure("failed", "expected the audio as a binary body"))
            }
        };
        if bytes.len() % 4 != 0 {
            return Err(failure("failed", "the audio is not 32-bit samples"));
        }
        let audio: Vec<f32> = bytes
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
            .collect();
        let (Some(job), Some(id), Some(version)) = (
            header(&request, "x-job"),
            header(&request, "x-model"),
            header(&request, "x-version"),
        ) else {
            return Err(failure("failed", "missing x-job, x-model or x-version"));
        };
        let language = header(&request, "x-language").filter(|l| !l.is_empty());
        let root = crate::desktop::app_data(&app).map_err(|e| failure("failed", &e))?;
        let names: Vec<String> = MODEL_FILES.iter().map(|s| s.to_string()).collect();
        if crate::model_store::state(&root, &id, &version, &names).0 != "ready" {
            return Err(failure(
                "model_missing",
                &format!("The speech model ({id}) is not installed."),
            ));
        }
        let dir = crate::model_store::version_dir(&root, &id, &version);
        let cancel = Arc::new(AtomicBool::new(false));
        state
            .0
            .lock()
            .map_err(|e| failure("failed", &e.to_string()))?
            .insert(job.clone(), cancel.clone());
        let handle = app.clone();
        let key = job.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            runtime(&handle).map_err(|why| {
                SttError::Model(format!("ONNX Runtime could not be loaded: {why}"))
            })?;
            transcribe(&dir, &audio, language, default_threads(), |p| {
                let _ = handle.emit("overcut://speech-progress", (&job, p));
                !cancel.load(Ordering::SeqCst)
            })
        })
        .await;
        if let Ok(mut running) = state.0.lock() {
            running.remove(&key);
        }
        match result.map_err(|e| failure("failed", &e.to_string()))? {
            Ok((json, timing)) => {
                let mut v: serde_json::Value =
                    serde_json::from_str(&json).map_err(|e| failure("failed", &e.to_string()))?;
                v["load_seconds"] = timing.load_seconds.into();
                v["speech_seconds"] = timing.speech_seconds.into();
                v["threads"] = timing.threads.into();
                Ok(v.to_string())
            }
            Err(SttError::Cancelled) => Err(failure("cancelled", "Captions were cancelled.")),
            Err(e) => Err(failure("failed", &e.to_string())),
        }
    }

    /// Stops a running recognition at the end of the current window (it then rejects with `cancelled`).
    #[tauri::command]
    pub fn speech_cancel(state: tauri::State<'_, SpeechJobs>, job: String) {
        if let Ok(running) = state.0.lock() {
            if let Some(c) = running.get(&job) {
                c.store(true, Ordering::SeqCst);
            }
        }
    }
}

#[cfg(test)]
mod tests;
