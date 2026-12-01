//! Native proxy storage on disk (docs/features/proxies.md "Desktop: native proxies"): one folder per proxy under `<app data>/proxies`, `<n>.mp4` per
//! finished segment and `m.json` for the manifest (the job). Pure `std` file logic, no Tauri and no libav, so it is unit-tested on any machine;
//! the commands in `native.rs` are one-line forwards. Same rules as the web's `MediaCache`: a manifest is replaced atomically (`m.json.tmp`, then
//! rename), and the store is capped by evicting the least recently used proxies first (a folder's modification time moves with every segment
//! and manifest written into it).
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub const MANIFEST: &str = "m.json";

/// `<root>/<key with every character outside [A-Za-z0-9._-] replaced>`. Refuses a key that would name the root or a parent.
pub fn proxy_dir(root: &Path, key: &str) -> Result<PathBuf, String> {
    let safe: String = key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if safe.is_empty() || safe.chars().all(|c| c == '.') {
        return Err("invalid proxy key".into());
    }
    Ok(root.join(safe))
}

/// The stored manifest of `dir`, or "" when there is none (a new proxy, or one cut short before its first segment was listed).
pub fn read_manifest(dir: &Path) -> String {
    fs::read_to_string(dir.join(MANIFEST)).unwrap_or_default()
}

/// Writes the manifest whole or not at all: `m.json.tmp`, flushed, then renamed over `m.json`.
pub fn write_manifest(dir: &Path, manifest: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{MANIFEST}.tmp"));
    let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(manifest.as_bytes())
        .and_then(|_| f.sync_all())
        .map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&tmp, dir.join(MANIFEST)).map_err(|e| e.to_string())
}

/// Deletes the given segments' files (the resume rule's `drop`: unlisted or of another shape). Missing files are fine.
pub fn drop_segments(dir: &Path, segments: &[u32]) -> Result<(), String> {
    for s in segments {
        match fs::remove_file(dir.join(format!("{s}.mp4"))) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

fn dir_bytes(dir: &Path) -> u64 {
    fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| e.metadata().ok())
                .filter(|m| m.is_file())
                .map(|m| m.len())
                .sum()
        })
        .unwrap_or(0)
}

/// Keeps the whole store at or under `cap` bytes by deleting the least recently used proxy folders first, never `keep` (the one being built or
/// played). Returns the bytes left. A folder whose files cannot be deleted is skipped (best effort, like the web cache).
pub fn evict(root: &Path, cap: u64, keep: &Path) -> u64 {
    let mut dirs: Vec<(SystemTime, PathBuf, u64)> = fs::read_dir(root)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                .map(|e| {
                    let p = e.path();
                    let t = e
                        .metadata()
                        .and_then(|m| m.modified())
                        .unwrap_or(SystemTime::UNIX_EPOCH);
                    let b = dir_bytes(&p);
                    (t, p, b)
                })
                .collect()
        })
        .unwrap_or_default();
    let mut total: u64 = dirs.iter().map(|d| d.2).sum();
    dirs.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    for (_, p, b) in dirs {
        if total <= cap {
            break;
        }
        if p == keep {
            continue;
        }
        if fs::remove_dir_all(&p).is_ok() {
            total = total.saturating_sub(b);
        }
    }
    total
}

/// Total bytes of every proxy on this device (`evict` returns the same figure after evicting).
#[cfg(test)]
fn total_bytes(root: &Path) -> u64 {
    fs::read_dir(root)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                .map(|e| dir_bytes(&e.path()))
                .sum()
        })
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    fn scratch() -> PathBuf {
        static N: AtomicU32 = AtomicU32::new(0);
        let p = std::env::temp_dir().join(format!(
            "overcut-proxy-store-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn file(dir: &Path, name: &str, len: usize) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join(name), vec![7u8; len]).unwrap();
    }

    #[test]
    fn keys_are_made_safe_and_never_name_a_parent() {
        let root = Path::new("/r");
        assert_eq!(
            proxy_dir(root, "proxy/ab-12/v1-720p-g30-avc").unwrap(),
            root.join("proxy_ab-12_v1-720p-g30-avc")
        );
        assert!(proxy_dir(root, "").is_err());
        assert!(proxy_dir(root, "..").is_err());
        assert_eq!(proxy_dir(root, "../x").unwrap(), root.join(".._x"));
    }

    #[test]
    fn manifest_round_trip_and_atomic_replace() {
        let d = scratch().join("p");
        assert_eq!(read_manifest(&d), "");
        write_manifest(&d, r#"{"done":[0]}"#).unwrap();
        write_manifest(&d, r#"{"done":[0,1]}"#).unwrap();
        assert_eq!(read_manifest(&d), r#"{"done":[0,1]}"#);
        assert!(!d.join("m.json.tmp").exists());
    }

    #[test]
    fn drop_removes_only_the_named_segments() {
        let d = scratch().join("p");
        for s in 0..3 {
            file(&d, &format!("{s}.mp4"), 10);
        }
        drop_segments(&d, &[1, 7]).unwrap();
        assert!(d.join("0.mp4").exists() && !d.join("1.mp4").exists() && d.join("2.mp4").exists());
    }

    #[test]
    fn evict_deletes_least_recently_used_first_and_keeps_the_current_one() {
        let root = scratch();
        let (a, b, c) = (root.join("a"), root.join("b"), root.join("c"));
        file(&a, "0.mp4", 100);
        std::thread::sleep(std::time::Duration::from_millis(20));
        file(&b, "0.mp4", 100);
        std::thread::sleep(std::time::Duration::from_millis(20));
        file(&c, "0.mp4", 100);
        assert_eq!(total_bytes(&root), 300);
        // Over the cap: `a` is the oldest but is being built, so `b` goes.
        assert_eq!(evict(&root, 250, &a), 200);
        assert!(a.exists() && !b.exists() && c.exists());
        // Under the cap: nothing changes.
        assert_eq!(evict(&root, 1000, &a), 200);
        assert!(c.exists());
        // A missing root is empty, not an error.
        assert_eq!(evict(&root.join("none"), 0, &a), 0);
    }
}
