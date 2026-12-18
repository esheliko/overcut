//! Finding the timeline in a CapCut project folder.
//!
//! Which file holds the timeline depends on the version (`docs/features/capcut-import.md`):
//! 1. CapCut 8.7 and later keep each timeline in `Timelines/<id>/` and name the open one in `Timelines/project.json` (`main_timeline_id`);
//!    the root files are then older copies.
//! 2. Otherwise the root `draft_info.json` (Mac, JianYing) or `draft_content.json` (Windows); `template-2.tmp` is a copy of the same.
//!
//! A file that is not plain JSON is encrypted (JianYing 6+, CapCut template projects).

use super::{ImportError, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MAX_ZIP_ENTRIES};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{Cursor, Read};

/// The timeline document chosen, and what the folder says about it.
pub(crate) struct Draft {
    pub doc: Value,
    /// The project's name from `draft_meta_info.json`, when there is one.
    pub name: Option<String>,
    /// The file read, relative to the project folder.
    pub file: String,
}

/// The file names read from a project folder (lower case). Everything else in a zip is skipped unread.
const WANTED: &[&str] = &[
    "draft_content.json",
    "draft_info.json",
    "template-2.tmp",
    "draft_meta_info.json",
    "project.json",
];

fn base(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn norm(path: &str) -> String {
    let p = path.replace('\\', "/");
    p.trim_start_matches("./")
        .trim_start_matches('/')
        .to_string()
}

/// The wanted JSON files of a zipped project folder, by path.
pub(crate) fn unzip(bytes: &[u8]) -> Result<BTreeMap<String, String>, ImportError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| ImportError::Corrupt(e.to_string()))?;
    if zip.len() > MAX_ZIP_ENTRIES {
        return Err(ImportError::Limits("too many files in the zip".into()));
    }
    let mut out = BTreeMap::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut f = zip
            .by_index(i)
            .map_err(|e| ImportError::Corrupt(e.to_string()))?;
        if f.is_dir() {
            continue;
        }
        let name = norm(f.name());
        if !WANTED.contains(&base(&name).to_ascii_lowercase().as_str()) {
            continue;
        }
        // Read at most one byte past the limit: declared sizes are not trusted.
        let mut buf = Vec::new();
        (&mut f)
            .take(MAX_FILE_BYTES + 1)
            .read_to_end(&mut buf)
            .map_err(|e| ImportError::Corrupt(e.to_string()))?;
        if buf.len() as u64 > MAX_FILE_BYTES {
            return Err(ImportError::Limits(format!("{name} is over 64 MB")));
        }
        total += buf.len() as u64;
        if total > MAX_TOTAL_BYTES {
            return Err(ImportError::Limits(
                "the project's files are over 256 MB".into(),
            ));
        }
        out.insert(name, String::from_utf8_lossy(&buf).into_owned());
    }
    Ok(out)
}

/// One picked file, or the bundle of a picked folder (`{"capcut_files": {...}}`).
pub(crate) fn from_text(input: &[u8]) -> Result<BTreeMap<String, String>, ImportError> {
    if input.len() as u64 > MAX_TOTAL_BYTES {
        return Err(ImportError::Limits("the file is over 256 MB".into()));
    }
    let text = String::from_utf8_lossy(input).into_owned();
    if let Ok(Value::Object(o)) = serde_json::from_str::<Value>(strip(&text)) {
        if let Some(Value::Object(files)) = o.get("capcut_files") {
            let mut out = BTreeMap::new();
            for (k, v) in files {
                if let Some(s) = v.as_str() {
                    if s.len() as u64 > MAX_FILE_BYTES {
                        return Err(ImportError::Limits(format!("{k} is over 64 MB")));
                    }
                    out.insert(k.clone(), s.to_string());
                }
            }
            return Ok(out);
        }
    }
    Ok(BTreeMap::from([("draft_content.json".to_string(), text)]))
}

/// Text without a byte-order mark or leading white space.
fn strip(s: &str) -> &str {
    s.trim_start_matches('\u{feff}').trim_start()
}

enum Parsed {
    Timeline(Value),
    /// Not plain JSON at all: encrypted.
    Cipher,
    /// JSON, but not a timeline (or damaged JSON).
    Other(String),
}

fn parse(text: &str) -> Parsed {
    let t = strip(text);
    if !t.starts_with('{') {
        return Parsed::Cipher;
    }
    match serde_json::from_str::<Value>(t) {
        Ok(v)
            if v.get("tracks").is_some_and(Value::is_array)
                && v.get("materials").is_some_and(Value::is_object) =>
        {
            Parsed::Timeline(v)
        }
        Ok(_) => Parsed::Other("no tracks and materials".into()),
        Err(e) => Parsed::Other(e.to_string()),
    }
}

/// Chooses the timeline (see the module docs).
pub(crate) fn pick(files: &BTreeMap<String, String>) -> Result<Draft, ImportError> {
    let files: BTreeMap<String, &String> = files.iter().map(|(k, v)| (norm(k), v)).collect();
    let lower: BTreeMap<String, &str> = files
        .keys()
        .map(|k| (k.to_ascii_lowercase(), k.as_str()))
        .collect();
    let find = |p: &str| {
        lower
            .get(&p.to_ascii_lowercase())
            .map(|k| (k.to_string(), files[*k]))
    };
    let mut encrypted = false;
    let mut why = String::from("no draft_content.json or draft_info.json");

    // The project folder: where the shallowest wanted file is (a zip usually holds the folder itself).
    let root = files
        .keys()
        .filter(|k| {
            WANTED.contains(&base(k).to_ascii_lowercase().as_str())
                && !k.to_ascii_lowercase().contains("timelines/")
        })
        .min_by_key(|k| k.matches('/').count())
        .map(|k| k[..k.len() - base(k).len()].to_string())
        .or_else(|| {
            files.keys().find_map(|k| {
                k.to_ascii_lowercase()
                    .find("timelines/project.json")
                    .map(|i| k[..i].to_string())
            })
        })
        .unwrap_or_default();
    let name = find(&format!("{root}draft_meta_info.json"))
        .and_then(|(_, t)| serde_json::from_str::<Value>(strip(t)).ok())
        .and_then(|m| {
            m.get("draft_name")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .filter(|n| !n.trim().is_empty());

    let mut take = |path: String, text: &str| -> Option<Draft> {
        match parse(text) {
            Parsed::Timeline(doc) => Some(Draft {
                doc,
                name: name.clone(),
                file: path[root.len().min(path.len())..].to_string(),
            }),
            Parsed::Cipher => {
                encrypted = true;
                None
            }
            Parsed::Other(e) => {
                why = format!("{path}: {e}");
                None
            }
        }
    };

    // 1. The open timeline of a project with several (CapCut 8.7+).
    if let Some((_, t)) = find(&format!("{root}Timelines/project.json")) {
        let main = serde_json::from_str::<Value>(strip(t)).ok().and_then(|v| {
            v.get("main_timeline_id")
                .and_then(Value::as_str)
                .map(str::to_string)
        });
        if let Some(id) = main {
            for f in ["draft_info.json", "draft_content.json"] {
                if let Some((p, t)) = find(&format!("{root}Timelines/{id}/{f}")) {
                    if let Some(d) = take(p, t) {
                        return Ok(d);
                    }
                }
            }
        }
    }
    // 2. The root files: the most recently saved of the readable ones.
    let mut best: Option<(i64, Draft)> = None;
    for f in ["draft_info.json", "draft_content.json", "template-2.tmp"] {
        if let Some((p, t)) = find(&format!("{root}{f}")) {
            if let Some(d) = take(p, t) {
                let when = d
                    .doc
                    .get("update_time")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                if best.as_ref().is_none_or(|(w, _)| when > *w) {
                    best = Some((when, d));
                }
            }
        }
    }
    if let Some((_, d)) = best {
        return Ok(d);
    }
    // 3. A single file the person picked, whatever its name.
    if files.len() == 1 {
        if let Some((p, t)) = files.iter().next() {
            if let Some(d) = take(p.clone(), t) {
                return Ok(d);
            }
        }
    }
    if encrypted {
        Err(ImportError::Encrypted)
    } else {
        Err(ImportError::NotCapcut(why))
    }
}
