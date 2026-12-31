//! Self-update of the screens in the Android app (docs/features/updates.md). The Kotlin side (`OverCutUpdates.kt`) downloads a newer web
//! build, checks its signature and every file's hash, and stages it under `<app data>/web-updates/b<build>/`, then points
//! `web-updates/current.json` at it. This module serves the app's pages from that folder instead of the copy built into the APK, at the
//! same address (`http://tauri.localhost`), so the browser storage that holds the projects never moves.
//!
//! When it switches: only at the first page load of a process, or at a page load right after the person tapped Reload (Kotlin leaves a
//! `switch` marker). Never in the middle of a page, so a running page never mixes files of two versions.
//! Fallback: a copy counts as good once the editor has loaded (Kotlin sets `good`). A copy that was started twice without becoming good is
//! dropped for the previous good copy (or the built-in one) and its build is skipped from then on. The built-in copy wins whenever it is
//! at least as new.

use std::path::{Component, Path, PathBuf};

/// What `current.json` says. Written by Kotlin (and by `choose` for the start count and a fallback), always whole through a rename.
#[derive(Debug, Clone, PartialEq)]
pub struct Pointer {
    pub build: u64,
    pub dir: String,
    pub good: bool,
    pub boots: u32,
    pub prev: Option<(u64, String)>,
    pub skip: Vec<u64>,
}

/// Starts without reaching the editor after which a copy is given up.
pub const MAX_BOOTS: u32 = 2;

fn valid_dir(d: &str) -> bool {
    !d.is_empty()
        && d.len() <= 40
        && d.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

impl Pointer {
    pub fn parse(text: &str) -> Option<Pointer> {
        let v: serde_json::Value = serde_json::from_str(text).ok()?;
        let dir = v.get("dir")?.as_str()?.to_string();
        if !valid_dir(&dir) {
            return None;
        }
        let prev = v.get("prev").and_then(|p| {
            let d = p.get("dir")?.as_str()?.to_string();
            valid_dir(&d).then_some((p.get("build")?.as_u64()?, d))
        });
        Some(Pointer {
            build: v.get("build")?.as_u64()?,
            dir,
            good: v.get("good").and_then(|g| g.as_bool()).unwrap_or(false),
            boots: v.get("boots").and_then(|b| b.as_u64()).unwrap_or(0) as u32,
            prev,
            skip: v
                .get("skip")
                .and_then(|s| s.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_u64()).collect())
                .unwrap_or_default(),
        })
    }

    pub fn to_json(&self) -> String {
        let prev = match &self.prev {
            Some((b, d)) => serde_json::json!({ "build": b, "dir": d }),
            None => serde_json::Value::Null,
        };
        serde_json::json!({ "build": self.build, "dir": self.dir, "good": self.good, "boots": self.boots, "prev": prev, "skip": self.skip })
            .to_string()
    }
}

/// The build number in a `files.json` (scripts/app-update-files.mjs), or 0.
pub fn build_of(files_json: &[u8]) -> u64 {
    serde_json::from_slice::<serde_json::Value>(files_json)
        .ok()
        .and_then(|v| v.get("build")?.as_u64())
        .unwrap_or(0)
}

/// The decision for one page load: serve the folder (`Some`) or the built-in copy (`None`), and the pointer to write back, if it changed.
pub fn decide(
    p: Option<Pointer>,
    embedded_build: u64,
    has_index: impl Fn(&str) -> bool,
) -> (Option<String>, Option<Pointer>) {
    let Some(mut p) = p else { return (None, None) };
    if p.build <= embedded_build || p.skip.contains(&p.build) || !has_index(&p.dir) {
        // A newer APK was installed, or the copy is gone: the built-in copy. Kotlin tidies the folder at its next check.
        return (None, None);
    }
    if p.good {
        return (Some(p.dir.clone()), None);
    }
    if p.boots >= MAX_BOOTS {
        // Started twice without reaching the editor: give it up for the last good copy.
        let mut skip = p.skip.clone();
        skip.push(p.build);
        let back = match p.prev.clone() {
            Some((b, d)) if b > embedded_build && !skip.contains(&b) && has_index(&d) => Pointer {
                build: b,
                dir: d.clone(),
                good: true,
                boots: 0,
                prev: None,
                skip,
            },
            _ => Pointer {
                build: 0,
                dir: "builtin".into(),
                good: true,
                boots: 0,
                prev: None,
                skip,
            },
        };
        let serve = (back.build > embedded_build).then(|| back.dir.clone());
        return (serve, Some(back));
    }
    p.boots += 1;
    (Some(p.dir.clone()), Some(p))
}

/// `"/assets/a.js"` -> `<dir>/assets/a.js`; refuses anything that could leave the folder.
pub fn file_in(dir: &Path, key: &str) -> Option<PathBuf> {
    let rel = Path::new(key.trim_start_matches('/'));
    if key.contains('\\') || rel.as_os_str().is_empty() {
        return None;
    }
    let mut out = dir.to_path_buf();
    for c in rel.components() {
        match c {
            Component::Normal(s) => out.push(s),
            _ => return None,
        }
    }
    Some(out)
}

/// Reads the pointer, applies `decide`, writes the pointer back (through a rename) if it changed. Returns the folder to serve.
pub fn choose(root: &Path, embedded_build: u64) -> Option<PathBuf> {
    let p = std::fs::read_to_string(root.join("current.json"))
        .ok()
        .and_then(|t| Pointer::parse(&t));
    let (serve, write) = decide(p, embedded_build, |d| {
        root.join(d).join("index.html").is_file()
    });
    if let Some(w) = write {
        let tmp = root.join("current.json.tmp");
        if std::fs::write(&tmp, w.to_json()).is_ok() {
            let _ = std::fs::rename(&tmp, root.join("current.json"));
        }
    }
    serve.map(|d| root.join(d))
}

/// The Tauri side: an `Assets` that serves the staged copy and falls back to the built-in one (Android only; see `lib.rs`).
#[cfg(target_os = "android")]
pub mod serve {
    use super::*;
    use std::borrow::Cow;
    use std::sync::{Mutex, OnceLock};
    use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
    use tauri::{Assets, Manager, Runtime};

    pub struct UpdatedAssets<R: Runtime> {
        builtin: Box<dyn Assets<R>>,
        root: OnceLock<PathBuf>,
        /// `None` until the first page load decides; then `Some(None)` = built-in, `Some(Some(dir))` = the staged copy.
        active: Mutex<Option<Option<PathBuf>>>,
    }

    /// Placeholder while the built-in assets are moved into the wrapper.
    struct Nothing;
    impl<R: Runtime> Assets<R> for Nothing {
        fn get(&self, _: &AssetKey) -> Option<Cow<'_, [u8]>> {
            None
        }
        fn iter(&self) -> Box<AssetsIter<'_>> {
            Box::new(std::iter::empty())
        }
        fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
            Box::new(std::iter::empty())
        }
    }

    pub fn install<R: Runtime>(ctx: &mut tauri::Context<R>) {
        let builtin = ctx.set_assets(Box::new(Nothing));
        let root = OnceLock::new();
        // Known now, not only at `setup`: the WebView can ask for the first page before Tauri calls `Assets::setup` (seen on the
        // emulator: the staged copy was never served), and that first load decides the copy for the whole process.
        if let Some(r) = process_root() {
            let _ = root.set(r);
        }
        ctx.set_assets(Box::new(UpdatedAssets {
            builtin,
            root,
            active: Mutex::new(None),
        }));
    }

    /// `<dataDir>/<package>/web-updates`, the folder OverCutUpdates.kt writes (Tauri's `app_data_dir()` on Android is
    /// `dataDir/<identifier>`, and the identifier is the package name). dataDir is `/data/user/<user>/<package>`, the user being
    /// uid / 100000; the package is this process's name.
    fn process_root() -> Option<PathBuf> {
        let cmd = std::fs::read("/proc/self/cmdline").ok()?;
        let name = String::from_utf8_lossy(cmd.split(|b| *b == 0).next()?).into_owned();
        let pkg = name.split(':').next()?.to_string();
        let status = std::fs::read_to_string("/proc/self/status").ok()?;
        let uid: u32 = status
            .lines()
            .find(|l| l.starts_with("Uid:"))?
            .split_whitespace()
            .nth(1)?
            .parse()
            .ok()?;
        let data = PathBuf::from(format!("/data/user/{}/{pkg}", uid / 100_000));
        (!pkg.is_empty() && data.is_dir()).then(|| data.join(&pkg).join("web-updates"))
    }

    impl<R: Runtime> UpdatedAssets<R> {
        fn embedded_build(&self) -> u64 {
            self.builtin
                .get(&AssetKey::from("app-update/files.json"))
                .map(|b| build_of(&b))
                .unwrap_or(0)
        }
        fn current(&self, key: &str) -> Option<PathBuf> {
            let mut a = self.active.lock().unwrap_or_else(|e| e.into_inner());
            let Some(root) = self.root.get() else {
                // A page load before the folder is known: this process keeps the built-in copy, so one page never mixes two versions.
                if a.is_none() {
                    eprintln!(
                        "OverCut web copy: built-in (update folder not known yet, asked for {key})"
                    );
                }
                a.get_or_insert(None);
                return None;
            };
            let marker = root.join("switch");
            let reload_switch = key == "/index.html" && marker.exists();
            if a.is_none() || reload_switch {
                if reload_switch {
                    let _ = std::fs::remove_file(&marker);
                }
                *a = Some(choose(root, self.embedded_build()));
                // Shows in logcat as RustStdoutStderr; the CI smoke prints it when the switch fails.
                eprintln!(
                    "OverCut web copy for this page: {:?} (asked for {key})",
                    a.as_ref().and_then(|d| d.as_ref())
                );
            }
            a.clone().flatten()
        }
    }

    impl<R: Runtime> Assets<R> for UpdatedAssets<R> {
        fn setup(&self, app: &tauri::App<R>) {
            if let Ok(d) = app.path().app_data_dir() {
                let _ = self.root.set(d.join("web-updates"));
            }
        }
        fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
            match self.current(key.as_ref()) {
                // A file the staged copy lacks is a miss (Tauri then falls back to index.html), never the built-in file of another version.
                Some(dir) => file_in(&dir, key.as_ref())
                    .and_then(|f| std::fs::read(f).ok())
                    .map(Cow::Owned),
                None => self.builtin.get(key),
            }
        }
        fn iter(&self) -> Box<AssetsIter<'_>> {
            self.builtin.iter()
        }
        fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
            // `security.csp` is null in tauri.conf.json, so nothing is injected; a staged page has no build-time hashes anyway.
            self.builtin.csp_hashes(html_path)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(build: u64, good: bool, boots: u32, prev: Option<(u64, &str)>) -> Pointer {
        Pointer {
            build,
            dir: format!("b{build}"),
            good,
            boots,
            prev: prev.map(|(b, d)| (b, d.to_string())),
            skip: vec![],
        }
    }
    const ALL: fn(&str) -> bool = |_| true;

    #[test]
    fn no_pointer_or_older_copy_serves_the_builtin_copy() {
        assert_eq!(decide(None, 10, ALL), (None, None));
        assert_eq!(decide(Some(p(10, true, 0, None)), 10, ALL), (None, None));
        assert_eq!(decide(Some(p(9, true, 0, None)), 10, ALL), (None, None));
    }

    #[test]
    fn a_good_newer_copy_is_served_without_writing() {
        assert_eq!(
            decide(Some(p(20, true, 5, None)), 10, ALL),
            (Some("b20".into()), None)
        );
    }

    #[test]
    fn a_new_copy_counts_its_starts() {
        let (serve, w) = decide(Some(p(20, false, 0, None)), 10, ALL);
        assert_eq!(serve.as_deref(), Some("b20"));
        assert_eq!(w.unwrap().boots, 1);
    }

    #[test]
    fn a_copy_that_never_reached_the_editor_falls_back_and_is_skipped() {
        let (serve, w) = decide(Some(p(30, false, MAX_BOOTS, Some((20, "b20")))), 10, ALL);
        assert_eq!(serve.as_deref(), Some("b20"));
        let w = w.unwrap();
        assert_eq!((w.build, w.good, w.skip.clone()), (20, true, vec![30]));
        // No good copy to go back to: the built-in one, still remembering the skip.
        let (serve, w) = decide(Some(p(30, false, MAX_BOOTS, None)), 10, ALL);
        assert_eq!(serve, None);
        assert_eq!(w.unwrap().skip, vec![30]);
        // A previous copy older than the built-in one is not used.
        let (serve, _) = decide(Some(p(30, false, MAX_BOOTS, Some((5, "b5")))), 10, ALL);
        assert_eq!(serve, None);
    }

    #[test]
    fn skipped_or_missing_copies_are_not_served() {
        let mut s = p(20, true, 0, None);
        s.skip = vec![20];
        assert_eq!(decide(Some(s), 10, ALL).0, None);
        assert_eq!(decide(Some(p(20, true, 0, None)), 10, |_| false).0, None);
    }

    #[test]
    fn pointer_round_trips_and_refuses_odd_folders() {
        let mut a = p(42, false, 1, Some((40, "b40")));
        a.skip = vec![41];
        assert_eq!(Pointer::parse(&a.to_json()), Some(a));
        assert_eq!(Pointer::parse(r#"{"build":1,"dir":"../x"}"#), None);
        assert_eq!(
            Pointer::parse(r#"{"build":1,"dir":"b1","prev":{"build":0,"dir":"/etc"}}"#)
                .unwrap()
                .prev,
            None
        );
        assert_eq!(Pointer::parse("not json"), None);
    }

    #[test]
    fn files_stay_inside_the_copy() {
        let d = Path::new("/data/w/b1");
        assert_eq!(
            file_in(d, "/assets/a.js"),
            Some(d.join("assets").join("a.js"))
        );
        assert_eq!(file_in(d, "/index.html"), Some(d.join("index.html")));
        assert_eq!(file_in(d, "/../current.json"), None);
        assert_eq!(file_in(d, "/a/../../x"), None);
        assert_eq!(file_in(d, "/"), None);
        assert_eq!(file_in(d, "/a\\b"), None);
    }

    #[test]
    fn build_number_comes_from_files_json() {
        assert_eq!(
            build_of(br#"{"format":1,"build":1767168000,"files":{}}"#),
            1767168000
        );
        assert_eq!(build_of(b"nope"), 0);
    }

    #[test]
    fn choose_writes_the_start_count_back() {
        let root = std::env::temp_dir().join(format!("overcut-ota-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("b20")).unwrap();
        std::fs::write(root.join("b20/index.html"), "<p>new</p>").unwrap();
        std::fs::write(root.join("current.json"), p(20, false, 0, None).to_json()).unwrap();
        assert_eq!(choose(&root, 10), Some(root.join("b20")));
        assert_eq!(choose(&root, 10), Some(root.join("b20")));
        // Third start without the editor ever loading: back to the built-in copy.
        assert_eq!(choose(&root, 10), None);
        let left =
            Pointer::parse(&std::fs::read_to_string(root.join("current.json")).unwrap()).unwrap();
        assert_eq!(left.skip, vec![20]);
        let _ = std::fs::remove_dir_all(&root);
    }
}
