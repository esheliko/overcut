//! CapCut desktop drafts (Windows and Mac): the plain JSON timeline a project folder keeps (`draft_content.json`, `draft_info.json`, or
//! `Timelines/<id>/...` in CapCut 8.7 and later). Encrypted drafts (JianYing 6+, CapCut template projects) are recognised and refused with
//! `encrypted`; nothing here tries to decrypt them.
//!
//! Entry points: [`import_zip`] (the project folder zipped), [`import_files`] (the folder's small JSON files by path, or one draft file), and
//! [`import_json`], the one call the bindings make.

mod convert;
mod names;
mod source;
#[cfg(test)]
mod tests;

use app_model::{Id, IdSource, MediaId, Project};
use serde::Serialize;
use std::collections::BTreeMap;
use std::fmt;

/// Largest JSON file read (a long project's timeline is a few MB).
pub const MAX_FILE_BYTES: u64 = 64 << 20;
/// Largest total of the JSON files read from one project.
pub const MAX_TOTAL_BYTES: u64 = 256 << 20;
/// Most entries a zipped project may list (CapCut folders hold caches; only a handful of entries are read).
pub const MAX_ZIP_ENTRIES: usize = 100_000;

/// Why a project could not be read. `code` is stable (the UI words it); `message` is for logs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ImportError {
    /// The timeline file is not plain JSON: JianYing 6 and later, or a project made from a CapCut template.
    Encrypted,
    /// No CapCut timeline in what was given.
    NotCapcut(String),
    /// A damaged zip or JSON.
    Corrupt(String),
    /// Bigger than the limits above.
    Limits(String),
    /// A readable project with nothing OverCut can show (no clip, title or sound).
    Empty,
    /// The converted project failed OverCut's own checks (a bug here, never the user's file).
    BadProject(String),
}

impl ImportError {
    pub fn code(&self) -> &'static str {
        match self {
            ImportError::Encrypted => "encrypted",
            ImportError::NotCapcut(_) => "not_capcut",
            ImportError::Corrupt(_) => "corrupt",
            ImportError::Limits(_) => "limits",
            ImportError::Empty => "empty",
            ImportError::BadProject(_) => "bad_project",
        }
    }

    /// `{"code","message"}`, the error shape every project-file binding throws.
    pub fn to_json(&self) -> String {
        serde_json::json!({ "code": self.code(), "message": self.to_string() }).to_string()
    }
}

impl fmt::Display for ImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ImportError::Encrypted => write!(
                f,
                "the project's timeline is encrypted (JianYing 6 or later, or a CapCut template)"
            ),
            ImportError::NotCapcut(why) => write!(f, "not a CapCut project: {why}"),
            ImportError::Corrupt(why) => write!(f, "damaged file: {why}"),
            ImportError::Limits(why) => write!(f, "too large: {why}"),
            ImportError::Empty => write!(f, "the project has no clip, title or sound"),
            ImportError::BadProject(why) => write!(f, "converted project is invalid: {why}"),
        }
    }
}

impl std::error::Error for ImportError {}

/// A CapCut feature and how many times the project used it, in a report list.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Note {
    /// Stable code (the UI words it): see `docs/features/capcut-import.md`.
    pub what: &'static str,
    pub count: u32,
}

/// One media file the project needs: the host shows it as missing until the person picks it (or, in the desktop app, finds it at `path`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReportMedia {
    pub media: MediaId,
    pub name: String,
    /// Where CapCut had it (as written in the draft).
    pub path: String,
    /// The file lives in CapCut's own folders (library music, sound effects, voice-over, freeze frames, text to speech): only on the computer
    /// CapCut ran on.
    pub capcut_library: bool,
}

/// What came across, what came across as a close match, and what was left out.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Report {
    /// "CapCut 8.7.0" (or "JianYing 5.9.0"), empty when the draft does not say.
    pub app: String,
    /// The draft file that was read, relative to the project folder.
    pub file: String,
    /// Picture clips (videos and photos).
    pub clips: u32,
    pub titles: u32,
    /// Sound clips on their own tracks (a video's own sound is part of its clip).
    pub sounds: u32,
    pub transitions: u32,
    /// Effects and filters, each made an adjustment layer over its time.
    pub effects: u32,
    pub media: Vec<ReportMedia>,
    /// Brought over as a close match (named codes, with counts).
    pub close: Vec<Note>,
    /// Not brought over.
    pub left_out: Vec<Note>,
}

impl Report {
    fn add(list: &mut Vec<Note>, what: &'static str, n: u32) {
        if n == 0 {
            return;
        }
        match list.iter_mut().find(|x| x.what == what) {
            Some(x) => x.count += n,
            None => list.push(Note { what, count: n }),
        }
    }
    pub(crate) fn close(&mut self, what: &'static str) {
        Self::add(&mut self.close, what, 1);
    }
    pub(crate) fn left_out(&mut self, what: &'static str) {
        Self::add(&mut self.left_out, what, 1);
    }
    pub(crate) fn left_out_n(&mut self, what: &'static str, n: u32) {
        Self::add(&mut self.left_out, what, n);
    }
}

/// A converted project and its report.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Imported {
    pub project: Project,
    pub report: Report,
}

/// Fresh ids from a host seed: `seed + n * K` with an odd `K` is a bijection of `n`, so ids never repeat within one import, and a random
/// seed keeps them apart from every other project. Zero (`MediaId::NONE`) is skipped.
pub struct SeededIds {
    seed: u128,
    n: u128,
}

impl SeededIds {
    pub fn new(seed: u128) -> SeededIds {
        SeededIds { seed, n: 0 }
    }
}

impl IdSource for SeededIds {
    fn next_id(&mut self) -> Id {
        const K: u128 = 0x9e37_79b9_7f4a_7c15_f39c_c060_5ced_c835;
        loop {
            self.n += 1;
            let v = self.seed.wrapping_add(self.n.wrapping_mul(K));
            if v != 0 {
                return Id::from_u128(v);
            }
        }
    }
}

/// Reads a zipped project folder.
pub fn import_zip(bytes: &[u8], ids: &mut impl IdSource) -> Result<Imported, ImportError> {
    let files = source::unzip(bytes)?;
    import_files(&files, ids)
}

/// Reads a project from its files: path (relative to the project folder, `/` or `\` separated) to text. One entry with any name is read
/// as the draft itself.
pub fn import_files(
    files: &BTreeMap<String, String>,
    ids: &mut impl IdSource,
) -> Result<Imported, ImportError> {
    let draft = source::pick(files)?;
    convert::convert(&draft, ids)
}

/// The bindings' call. `input` is a zip (starts with `PK`), a bundle `{"capcut_files": {"<path>": "<text>", ...}}` (a folder the person
/// picked, its JSON files only), or one draft file. `seed` is 32 hex characters (the host's random id). Answers `{"project", "report"}`
/// JSON, or throws the `{"code","message"}` JSON of an [`ImportError`].
pub fn import_json(input: &[u8], seed: &str) -> Result<String, String> {
    let seed = Id::parse(seed)
        .map(Id::as_u128)
        .ok_or_else(|| ImportError::NotCapcut("bad id seed".into()).to_json())?;
    let mut ids = SeededIds::new(seed);
    let out = if input.starts_with(b"PK") {
        import_zip(input, &mut ids)
    } else {
        source::from_text(input).and_then(|files| import_files(&files, &mut ids))
    };
    let out = out.map_err(|e| e.to_json())?;
    serde_json::to_string(&out).map_err(|e| ImportError::BadProject(e.to_string()).to_json())
}
