//! Finds the built-in pack: every folder under `effects/` with a `manifest.json` and an `effect.wgsl` is compiled in, in name order. A new effect is
//! a new folder, nothing else to edit, so lanes adding effects never touch the same file (ADR 0022).
use std::fmt::Write;

fn main() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("effects");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut names: Vec<String> = std::fs::read_dir(&root)
        .map(|d| {
            d.filter_map(Result::ok)
                .filter(|e| {
                    e.path().join("manifest.json").is_file()
                        && e.path().join("effect.wgsl").is_file()
                })
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    let mut out = String::from("&[\n");
    for n in &names {
        let dir = root.join(n);
        println!("cargo:rerun-if-changed={}", dir.display());
        let _ = writeln!(
            out,
            "    ({n:?}, include_str!({:?}), include_str!({:?})),",
            dir.join("manifest.json").display().to_string(),
            dir.join("effect.wgsl").display().to_string()
        );
    }
    out.push(']');
    let dest = std::path::Path::new(&std::env::var("OUT_DIR").expect("OUT_DIR")).join("builtin.rs");
    std::fs::write(dest, out).expect("write builtin.rs");
}
