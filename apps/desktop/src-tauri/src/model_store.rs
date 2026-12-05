//! Downloaded on-device AI models on the desktop (M3 T1-02, `docs/features/models.md`): `<app data>/models/<id>/<version>/<file>`.
//! Pure file and HTTP logic behind a `Fetch` trait, so it is tested without a network; the Tauri commands are in `models.rs`.
//!
//! A file is written as `<file>.part`, hashed (SHA-256) as it arrives, and renamed to `<file>` only when its checksum matches; a mismatch
//! deletes it. A `.part` left by a cancel or a lost connection is resumed from its length with `Range`. The `ready` marker (holding the
//! version) is written last, so a model counts as installed only when every file passed. A file the registry lists with `bytes: 0` and an
//! empty `sha256` (not pinned yet) is fetched whole and its size and checksum are not checked.

use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// One file of a model, as the registry gives it.
#[derive(Clone, Debug)]
pub struct ModelFile {
    pub name: String,
    pub url: String,
    pub sha256: String,
    pub bytes: u64,
}

/// Why a download stopped. `to_json` is what the page parses (same codes as the web: `apps/web/src/models/download.ts`).
#[derive(Debug, PartialEq)]
pub enum Failure {
    Offline,
    Http(String),
    Checksum(String),
    Quota,
    Cancelled,
    Io(String),
}

impl Failure {
    pub fn code(&self) -> &'static str {
        match self {
            Failure::Offline => "offline",
            Failure::Http(_) => "http",
            Failure::Checksum(_) => "checksum",
            Failure::Quota => "quota",
            Failure::Cancelled => "cancelled",
            Failure::Io(_) => "io",
        }
    }
    pub fn message(&self) -> String {
        match self {
            Failure::Offline => "no connection".into(),
            Failure::Http(m) | Failure::Checksum(m) | Failure::Io(m) => m.clone(),
            Failure::Quota => "not enough storage space".into(),
            Failure::Cancelled => "cancelled".into(),
        }
    }
    pub fn to_json(&self) -> String {
        format!(
            r#"{{"code":"{}","message":{}}}"#,
            self.code(),
            json_str(&self.message())
        )
    }
}

fn io_failure(e: std::io::Error) -> Failure {
    // ENOSPC (28 on Linux and macOS) / ERROR_DISK_FULL (112) and ERROR_HANDLE_DISK_FULL (39) on Windows.
    match e.raw_os_error() {
        Some(28) if !cfg!(windows) => Failure::Quota,
        Some(39 | 112) if cfg!(windows) => Failure::Quota,
        _ => Failure::Io(e.to_string()),
    }
}

/// A plain JSON string literal.
pub fn json_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// An HTTP answer: 200 (whole file) or 206 (`start` is where the body begins).
pub struct Answer {
    pub status: u16,
    pub start: u64,
    pub body: Box<dyn Read + Send>,
}

pub trait Fetch {
    /// GET `url`, from byte `from` (a `Range` request when `from > 0`).
    fn get(&self, url: &str, from: u64) -> Result<Answer, Failure>;
}

/// Blocking HTTPS through `ureq` (rustls): no cookies, a connect timeout and a stall timeout. Fetches whatever URL the registry gives.
pub struct HttpFetcher;

impl Fetch for HttpFetcher {
    fn get(&self, url: &str, from: u64) -> Result<Answer, Failure> {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(std::time::Duration::from_secs(20))
            .timeout_read(std::time::Duration::from_secs(60))
            .user_agent("OverCut")
            .build();
        let mut req = agent.get(url);
        if from > 0 {
            req = req.set("Range", &format!("bytes={from}-"));
        }
        let res = match req.call() {
            Ok(r) => r,
            Err(ureq::Error::Status(code, _)) => return Err(Failure::Http(format!("HTTP {code}"))),
            Err(ureq::Error::Transport(_)) => return Err(Failure::Offline),
        };
        let status = res.status();
        let start = res
            .header("content-range")
            .and_then(|v| v.strip_prefix("bytes "))
            .and_then(|v| v.split('-').next())
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);
        Ok(Answer {
            status,
            start,
            body: Box::new(res.into_reader()),
        })
    }
}

pub fn version_dir(root: &Path, id: &str, version: &str) -> PathBuf {
    root.join("models").join(safe(id)).join(safe(version))
}

/// Ids, versions and file names come from the registry; never let one leave the models folder.
fn safe(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim_start_matches('.')
        .to_string()
}

/// `missing` (nothing stored), `partial` (something stored, not every file verified) or `ready`, and the bytes stored for every version.
pub fn state(root: &Path, id: &str, version: &str, names: &[String]) -> (&'static str, u64) {
    let dir = version_dir(root, id, version);
    let bytes = dir_size(&root.join("models").join(safe(id)));
    let marker = fs::read_to_string(dir.join(".ready")).ok();
    let all = names.iter().all(|n| dir.join(safe(n)).is_file());
    if marker.as_deref() == Some(version) && all {
        ("ready", bytes)
    } else if bytes > 0 {
        ("partial", bytes)
    } else {
        ("missing", 0)
    }
}

fn dir_size(p: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(p) else { return 0 };
    rd.flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            _ => e.metadata().map(|m| m.len()).unwrap_or(0),
        })
        .sum()
}

/// Deletes every stored version of model `id`.
pub fn remove(root: &Path, id: &str) -> Result<(), Failure> {
    match fs::remove_dir_all(root.join("models").join(safe(id))) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(Failure::Io(e.to_string())),
        _ => Ok(()),
    }
}

/// Downloads the missing files of a model, resuming `.part` files. `progress(done, total)`; `request(url, bytes)` once per request, when it ends.
#[allow(clippy::too_many_arguments)]
pub fn download(
    root: &Path,
    id: &str,
    version: &str,
    files: &[ModelFile],
    fetch: &dyn Fetch,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u64, u64),
    request: &mut dyn FnMut(&str, u64),
) -> Result<(), Failure> {
    let dir = version_dir(root, id, version);
    fs::create_dir_all(&dir).map_err(io_failure)?;
    let _ = fs::remove_file(dir.join(".ready"));
    let total: u64 = files.iter().map(|f| f.bytes).sum();
    let mut base = 0;
    for f in files {
        if cancel.load(Ordering::SeqCst) {
            return Err(Failure::Cancelled);
        }
        let done = dir.join(safe(&f.name));
        if fs::metadata(&done)
            .map(|m| {
                if f.bytes > 0 {
                    m.len() == f.bytes
                } else {
                    m.len() > 0
                }
            })
            .unwrap_or(false)
        {
            base += f.bytes;
            progress(base, total);
            continue;
        }
        let _ = fs::remove_file(&done);
        let part = dir.join(format!("{}.part", safe(&f.name)));
        fetch_file(
            &part,
            f,
            fetch,
            cancel,
            &mut |n| progress(base + n, total),
            request,
        )?;
        fs::rename(&part, &done).map_err(io_failure)?;
        base += f.bytes;
    }
    fs::write(dir.join(".ready"), version).map_err(io_failure)
}

fn fetch_file(
    part: &Path,
    f: &ModelFile,
    fetch: &dyn Fetch,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u64),
    request: &mut dyn FnMut(&str, u64),
) -> Result<(), Failure> {
    let mut have = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    if have > f.bytes {
        let _ = fs::remove_file(part);
        have = 0;
    }
    let mut hasher = Sha256::new();
    if have > 0 {
        let mut r = fs::File::open(part).map_err(io_failure)?;
        let mut buf = vec![0u8; 1 << 16];
        let mut left = have;
        while left > 0 {
            let n = r.read(&mut buf).map_err(io_failure)?;
            if n == 0 {
                break;
            }
            let take = (n as u64).min(left) as usize;
            hasher.update(&buf[..take]);
            left -= take as u64;
        }
        progress(have);
    }
    if have < f.bytes || f.bytes == 0 {
        let ans = match fetch.get(&f.url, have) {
            Ok(a) => a,
            Err(e) => {
                request(&f.url, 0);
                if matches!(e, Failure::Http(ref m) if m.contains("416")) {
                    let _ = fs::remove_file(part);
                }
                return Err(e);
            }
        };
        let at = match (ans.status, ans.start) {
            (206, s) if s == have => have,
            (206, _) => {
                request(&f.url, 0);
                let _ = fs::remove_file(part);
                return Err(Failure::Http(
                    "the server sent the wrong part of the file".into(),
                ));
            }
            (200, _) => {
                hasher = Sha256::new();
                progress(0);
                0
            }
            (s, _) => {
                request(&f.url, 0);
                return Err(Failure::Http(format!("HTTP {s}")));
            }
        };
        let mut out = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(part)
            .map_err(io_failure)?;
        out.set_len(at).map_err(io_failure)?;
        let mut out = std::io::BufWriter::with_capacity(1 << 20, {
            use std::io::Seek;
            out.seek(std::io::SeekFrom::Start(at)).map_err(io_failure)?;
            out
        });
        let mut body = ans.body;
        let mut buf = vec![0u8; 1 << 16];
        let mut received = 0u64;
        have = at;
        let result = (|| -> Result<(), Failure> {
            loop {
                if cancel.load(Ordering::SeqCst) {
                    return Err(Failure::Cancelled);
                }
                let n = match body.read(&mut buf) {
                    Ok(0) => return Ok(()),
                    Ok(n) => n,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => return Err(Failure::Offline),
                };
                received += n as u64;
                if f.bytes > 0 && have + n as u64 > f.bytes {
                    return Err(Failure::Checksum(format!(
                        "{} is larger than expected",
                        f.name
                    )));
                }
                out.write_all(&buf[..n]).map_err(io_failure)?;
                hasher.update(&buf[..n]);
                have += n as u64;
                progress(have);
            }
        })();
        let flushed = out.flush().map_err(io_failure);
        request(&f.url, received);
        if let Err(Failure::Checksum(m)) = result {
            drop(out);
            let _ = fs::remove_file(part);
            return Err(Failure::Checksum(m));
        }
        result?;
        flushed?;
    }
    if f.bytes > 0 && have != f.bytes {
        return Err(Failure::Offline);
    }
    let digest: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if !f.sha256.is_empty() && digest != f.sha256.to_ascii_lowercase() {
        let _ = fs::remove_file(part);
        return Err(Failure::Checksum(format!(
            "{} did not match its checksum",
            f.name
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct Fake {
        data: Vec<(String, Vec<u8>)>,
        cut_after: Option<usize>,
        ignore_range: bool,
        calls: Mutex<Vec<(String, u64)>>,
    }

    struct Cut {
        inner: std::io::Cursor<Vec<u8>>,
        left: Option<usize>,
    }
    impl Read for Cut {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let max = buf.len().min(10).min(self.left.unwrap_or(usize::MAX));
            if max == 0 && self.left == Some(0) {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::ConnectionReset,
                    "cut",
                ));
            }
            let n = self.inner.read(&mut buf[..max])?;
            if let Some(l) = self.left.as_mut() {
                *l -= n;
            }
            Ok(n)
        }
    }

    impl Fetch for Fake {
        fn get(&self, url: &str, from: u64) -> Result<Answer, Failure> {
            self.calls.lock().unwrap().push((url.into(), from));
            let body = self
                .data
                .iter()
                .find(|(u, _)| u == url)
                .map(|(_, b)| b.clone())
                .ok_or(Failure::Http("HTTP 404".into()))?;
            let start = if self.ignore_range { 0 } else { from };
            Ok(Answer {
                status: if start > 0 { 206 } else { 200 },
                start,
                body: Box::new(Cut {
                    inner: std::io::Cursor::new(body[start as usize..].to_vec()),
                    left: self.cut_after,
                }),
            })
        }
    }

    fn hex(b: &[u8]) -> String {
        Sha256::digest(b)
            .iter()
            .map(|x| format!("{x:02x}"))
            .collect()
    }

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("overcut-models-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        p
    }

    fn fixture() -> (Vec<ModelFile>, Vec<(String, Vec<u8>)>) {
        let a: Vec<u8> = (0..95u8).map(|i| i.wrapping_mul(7)).collect();
        let b: Vec<u8> = (0..40u8).map(|i| i.wrapping_mul(13)).collect();
        let files = vec![
            ModelFile {
                name: "a.bin".into(),
                url: "https://m.test/a".into(),
                sha256: hex(&a),
                bytes: 95,
            },
            ModelFile {
                name: "b.bin".into(),
                url: "https://m.test/b".into(),
                sha256: hex(&b),
                bytes: 40,
            },
        ];
        (
            files,
            vec![
                ("https://m.test/a".into(), a),
                ("https://m.test/b".into(), b),
            ],
        )
    }

    fn run(
        root: &Path,
        files: &[ModelFile],
        f: &Fake,
        cancel: &AtomicBool,
    ) -> (Result<(), Failure>, Vec<(String, u64)>) {
        let mut reqs = vec![];
        let r = download(
            root,
            "tiny",
            "1",
            files,
            f,
            cancel,
            &mut |_, _| {},
            &mut |u, n| reqs.push((u.to_string(), n)),
        );
        (r, reqs)
    }

    #[test]
    fn downloads_verifies_and_marks_ready() {
        let root = tmp("ok");
        let (files, data) = fixture();
        let names: Vec<String> = files.iter().map(|f| f.name.clone()).collect();
        assert_eq!(state(&root, "tiny", "1", &names).0, "missing");
        let fake = Fake {
            data,
            cut_after: None,
            ignore_range: false,
            calls: Mutex::new(vec![]),
        };
        let (r, reqs) = run(&root, &files, &fake, &AtomicBool::new(false));
        assert_eq!(r, Ok(()));
        assert_eq!(
            reqs,
            vec![
                ("https://m.test/a".to_string(), 95),
                ("https://m.test/b".to_string(), 40)
            ]
        );
        assert_eq!(state(&root, "tiny", "1", &names), ("ready", 135 + 1));
        remove(&root, "tiny").unwrap();
        assert_eq!(state(&root, "tiny", "1", &names).0, "missing");
    }

    #[test]
    fn resumes_from_the_part_file_with_range() {
        let root = tmp("resume");
        let (files, data) = fixture();
        let cut = Fake {
            data: data.clone(),
            cut_after: Some(30),
            ignore_range: false,
            calls: Mutex::new(vec![]),
        };
        assert_eq!(
            run(&root, &files, &cut, &AtomicBool::new(false)).0,
            Err(Failure::Offline)
        );
        let names: Vec<String> = files.iter().map(|f| f.name.clone()).collect();
        assert_eq!(state(&root, "tiny", "1", &names).0, "partial");
        let fake = Fake {
            data,
            cut_after: None,
            ignore_range: false,
            calls: Mutex::new(vec![]),
        };
        assert_eq!(run(&root, &files, &fake, &AtomicBool::new(false)).0, Ok(()));
        assert_eq!(
            fake.calls.lock().unwrap()[0],
            ("https://m.test/a".to_string(), 30)
        );
        assert_eq!(state(&root, "tiny", "1", &names).0, "ready");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_server_ignoring_range_starts_over() {
        let root = tmp("norange");
        let (files, data) = fixture();
        let cut = Fake {
            data: data.clone(),
            cut_after: Some(20),
            ignore_range: false,
            calls: Mutex::new(vec![]),
        };
        let _ = run(&root, &files, &cut, &AtomicBool::new(false));
        let fake = Fake {
            data,
            cut_after: None,
            ignore_range: true,
            calls: Mutex::new(vec![]),
        };
        assert_eq!(run(&root, &files, &fake, &AtomicBool::new(false)).0, Ok(()));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn checksum_mismatch_deletes_the_file() {
        let root = tmp("bad");
        let (mut files, data) = fixture();
        files[0].sha256 = "0".repeat(64);
        let fake = Fake {
            data,
            cut_after: None,
            ignore_range: false,
            calls: Mutex::new(vec![]),
        };
        assert!(matches!(
            run(&root, &files, &fake, &AtomicBool::new(false)).0,
            Err(Failure::Checksum(_))
        ));
        let dir = version_dir(&root, "tiny", "1");
        assert!(!dir.join("a.bin.part").exists() && !dir.join("a.bin").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cancel_stops_and_keeps_nothing_marked_ready() {
        let root = tmp("cancel");
        let (files, data) = fixture();
        let fake = Fake {
            data,
            cut_after: None,
            ignore_range: false,
            calls: Mutex::new(vec![]),
        };
        assert_eq!(
            run(&root, &files, &fake, &AtomicBool::new(true)).0,
            Err(Failure::Cancelled)
        );
        assert!(!version_dir(&root, "tiny", "1").join(".ready").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn an_unsized_unpinned_file_is_fetched_whole() {
        let root = tmp("unsized");
        let (mut files, data) = fixture();
        files[1].bytes = 0;
        files[1].sha256 = String::new();
        let fake = Fake {
            data,
            cut_after: None,
            ignore_range: false,
            calls: Mutex::new(vec![]),
        };
        assert_eq!(run(&root, &files, &fake, &AtomicBool::new(false)).0, Ok(()));
        assert_eq!(
            fs::read(version_dir(&root, "tiny", "1").join("b.bin"))
                .unwrap()
                .len(),
            40
        );
        let names: Vec<String> = files.iter().map(|f| f.name.clone()).collect();
        assert_eq!(state(&root, "tiny", "1", &names).0, "ready");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn names_cannot_escape_the_models_folder() {
        assert_eq!(safe("../../etc"), "_.._etc");
        assert_eq!(safe("whisper-base.v1"), "whisper-base.v1");
        assert_eq!(safe("onnx/encoder_model.onnx"), "onnx_encoder_model.onnx");
        assert_eq!(json_str("a\"b\n"), r#""a\"b\u000a""#);
    }
}
