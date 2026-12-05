//! # app-ai
//!
//! **Owns**: the model registry (id, version, size, checksum, licence, quality tier), the download/verify/cache contract, the `Runtime` abstraction
//! (WebGPU/ONNX on web, native runtimes in apps) and task pipelines (speech to text, matting, tracking, reframe, TTS, interpolation).
//!
//! **Rules**: everything runs on-device (ADR 0008); tasks return `app-timeline` ops so results are editable and undoable; a model's licence is reviewed
//! before it is added to the registry.
//!
//! Status: speech to text (`stt`, M3 T1-02): Whisper's long-form pipeline (log-mel, seek loop, timestamp rules, greedy decoding, word
//! timings by DTW, cues) over a `SpeechModel` trait; the runtimes are ONNX Runtime in the hosts (ADR 0008 "Results").

pub mod stt;
