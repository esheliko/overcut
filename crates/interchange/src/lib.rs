//! Other editors' projects, read into an OverCut [`app_model::Project`] (ADR 0024, `docs/features/capcut-import.md`).
//!
//! Pure: bytes in, a project and a report out. No I/O, no randomness (the host passes a seed for the new ids). Media is never read here: the
//! project refers to the other editor's files by name and path, and the host relinks them like any project whose files moved.

pub mod capcut;
