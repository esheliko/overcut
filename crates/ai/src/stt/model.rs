//! The inference boundary: everything above is logic in this crate; a `SpeechModel` only runs the two networks. Implemented by the
//! ONNX Runtime backends (onnxruntime-web in the engine Worker through `@app/engine-client`, the `ort` crate in the desktop shell) and by
//! scripted mocks in the tests.

use super::transcribe::{Request, Transcriber};
use super::SttError;

/// The decoder's answer to one step.
#[derive(Clone, Debug, Default)]
pub struct DecodeOut {
    /// Logits of the last fed position (vocabulary-sized).
    pub logits: Vec<f32>,
    /// Cross-attention of the alignment heads for every fed position, `heads * tokens * 1500`, when asked for (else empty).
    pub attention: Vec<f32>,
}

pub trait SpeechModel {
    /// The encoder's output for one 30 s window.
    type Features;
    /// The decoder's key/value cache for one token sequence.
    type Cache;
    /// Runs the encoder on `mel` (`n_mels * 3000`, mel-major).
    fn encode(&mut self, mel: &[f32]) -> Result<Self::Features, SttError>;
    /// An empty cache (a new token sequence).
    fn new_cache(&mut self) -> Self::Cache;
    /// Feeds `tokens` after the ones already in `cache`; returns the last position's logits (and the alignment heads' attention for
    /// every fed position when `attention`).
    fn decode_step(
        &mut self,
        tokens: &[u32],
        features: &Self::Features,
        cache: &mut Self::Cache,
        attention: bool,
    ) -> Result<DecodeOut, SttError>;
}

/// Runs `t` to the end over a synchronous model. `progress` gets 0..1 after every window and returns false to cancel.
pub fn run<M: SpeechModel>(
    model: &mut M,
    t: &mut Transcriber,
    mut progress: impl FnMut(f64) -> bool,
) -> Result<(), SttError> {
    let mut features: Option<M::Features> = None;
    let mut cache: Option<M::Cache> = None;
    loop {
        let out = match t.request() {
            Request::Done => return Ok(()),
            Request::Encode { mel } => {
                features = Some(model.encode(mel)?);
                None
            }
            Request::Decode {
                tokens,
                fresh,
                attention,
            } => {
                let f = features
                    .as_ref()
                    .ok_or(SttError::Protocol("decode before encode"))?;
                if fresh || cache.is_none() {
                    cache = Some(model.new_cache());
                }
                let c = cache.as_mut().ok_or(SttError::Protocol("no cache"))?;
                Some(model.decode_step(tokens, f, c, attention)?)
            }
        };
        match out {
            None => {
                t.encoded()?;
            }
            Some(o) => {
                let before = t.progress();
                t.decoded(&o.logits, &o.attention)?;
                if t.progress() != before && !progress(t.progress()) {
                    return Err(SttError::Cancelled);
                }
            }
        }
    }
}
