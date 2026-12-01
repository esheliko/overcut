//! # app-export
//!
//! **Owns**: export jobs (queue, progress, cancel, resume), the `Encoder` trait and host backends, muxers (MP4, WebM, MOV, GIF/WebP/APNG), presets and
//! size-targeted bitrate, A/V sync guarantees.
//!
//! **Rules**: export is deterministic and not tied to real time; sync tests use the click-track fixture; codec policy follows ADR 0004.
//!
//! Status: `timing` (ADR 0017: integer-tick frame and sample starts, the E4 export check). `image` (M2-032: the `Encoder` trait with GIF, PNG/APNG, the animated WebP container and a ZIP image sequence). Video encoding and muxing live in the hosts for now.

pub mod image;
pub mod timing;
