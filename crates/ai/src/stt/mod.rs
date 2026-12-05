//! Speech to text (M3 T1-02 auto captions, ADR 0008 "Results"): Whisper's pipeline in Rust over a [`SpeechModel`] that only runs the
//! networks. `docs/features/captions.md`.

pub mod align;
pub mod cues;
pub mod fft;
pub mod filters;
pub mod mel;
pub mod model;
pub mod transcribe;
pub mod vocab;

#[cfg(test)]
mod tests;

pub use cues::{build_cues, CaptionCue};
pub use model::{run, DecodeOut, SpeechModel};
pub use transcribe::{Request, Segment, SttOptions, Transcriber, Word};
pub use vocab::{Vocab, WhisperConfig};

#[derive(Debug, Clone, PartialEq)]
pub enum SttError {
    /// A model file is missing or malformed.
    Model(String),
    /// The language code is not one the model knows.
    Language(String),
    /// The caller broke the request/response order.
    Protocol(&'static str),
    Cancelled,
}

impl std::fmt::Display for SttError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SttError::Model(m) => write!(f, "the speech model could not be used: {m}"),
            SttError::Language(l) => {
                write!(f, "the speech model does not know the language \"{l}\"")
            }
            SttError::Protocol(m) => write!(f, "speech pipeline: {m}"),
            SttError::Cancelled => write!(f, "cancelled"),
        }
    }
}

impl std::error::Error for SttError {}

/// The transcript as JSON for the hosts: `{ "language": "en", "segments": [...], "cues": [...] }`.
pub fn result_json(t: &Transcriber) -> String {
    let cues = build_cues(t.segments(), t.language());
    serde_json::json!({ "language": t.language(), "segments": t.segments(), "cues": cues })
        .to_string()
}
