//! Auto captions (M3 T1-02): the speech pipeline of `app-ai` as a step machine for the engine Worker, which runs the two networks with
//! onnxruntime-web (`packages/engine-client/src/speech-web.ts`). Thin: every rule lives in `app_ai::stt`.

use app_ai::stt::{result_json, Request, SttOptions, Transcriber, Vocab, WhisperConfig};
use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
pub struct SpeechJob(Transcriber);

#[wasm_bindgen]
impl SpeechJob {
    /// `audio`: 16 kHz mono. `generation_config` / `vocab`: the model's JSON files. `options`: `{ language?, word_timestamps?, n_mels? }`.
    #[wasm_bindgen(constructor)]
    pub fn new(
        audio: &[f32],
        generation_config: &str,
        vocab: &str,
        options: &str,
    ) -> Result<SpeechJob, String> {
        let cfg =
            WhisperConfig::from_generation_json(generation_config).map_err(|e| e.to_string())?;
        let vocab = Vocab::from_json(vocab).map_err(|e| e.to_string())?;
        let opts: SttOptions =
            serde_json::from_str(options).map_err(|e| format!("speech options: {e}"))?;
        Transcriber::new(audio, cfg, vocab, opts)
            .map(SpeechJob)
            .map_err(|e| e.to_string())
    }

    /// The next request as JSON: `{"kind":"encode"}`, `{"kind":"decode","tokens":[..],"fresh":bool,"attention":bool}` or `{"kind":"done"}`.
    pub fn request(&self) -> String {
        match self.0.request() {
            Request::Encode { .. } => r#"{"kind":"encode"}"#.into(),
            Request::Decode { tokens, fresh, attention } => {
                serde_json::json!({ "kind": "decode", "tokens": tokens, "fresh": fresh, "attention": attention }).to_string()
            }
            Request::Done => r#"{"kind":"done"}"#.into(),
        }
    }

    /// The encoder input of the pending encode request (`n_mels * 3000`), else empty.
    pub fn mel(&self) -> Vec<f32> {
        match self.0.request() {
            Request::Encode { mel } => mel.to_vec(),
            _ => Vec::new(),
        }
    }

    pub fn encoded(&mut self) -> Result<(), String> {
        self.0.encoded().map_err(|e| e.to_string())
    }

    pub fn decoded(&mut self, logits: &[f32], attention: &[f32]) -> Result<(), String> {
        self.0.decoded(logits, attention).map_err(|e| e.to_string())
    }

    pub fn progress(&self) -> f64 {
        self.0.progress()
    }

    /// `{ language, segments, cues }` (cue and word times in ticks; see `docs/features/captions.md`).
    pub fn result(&self) -> String {
        result_json(&self.0)
    }
}
