//! Auto captions on the native ONNX Runtime, end to end (M3 T1-02b, `docs/features/captions.md` "Desktop"): Whisper base and tiny on
//! `tests/fixtures/speech/jfk.wav` against the hand-labelled `jfk.json`: WER < 15 %, every matched word's start and end within 0.3 s
//! (the web smoke's bars).
//!
//! Needs what CI does not have, so each test skips with a note when it is missing:
//! - the models, as the captions smoke caches them: `$OVERCUT_MODEL_CACHE/<id>/` (default `~/.cache/overcut/models`);
//! - ONNX Runtime 1.17 or newer: `ORT_DYLIB_PATH`, or `$OVERCUT_RUNTIME_CACHE/libonnxruntime.so` (default `~/.cache/overcut/runtime`).
//!
//! Run: `cargo test --release --test speech_native -- --nocapture` (one model: add `base` or `tiny`). Prints load time, RTF and peak RSS.

use app_desktop_lib::speech;
use std::path::{Path, PathBuf};

const TICKS: f64 = 705_600_000.0;

fn home_cache(var: &str, sub: &str) -> PathBuf {
    std::env::var_os(var).map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
            .join(".cache/overcut")
            .join(sub)
    })
}

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../tests/fixtures/speech")
        .join(name)
}

/// 16-bit PCM WAV, mono, 16 kHz.
fn read_wav(path: &Path) -> Vec<f32> {
    let b = std::fs::read(path).expect("fixture");
    assert_eq!(&b[0..4], b"RIFF");
    let mut at = 12;
    while at + 8 <= b.len() {
        let id = &b[at..at + 4];
        let len = u32::from_le_bytes([b[at + 4], b[at + 5], b[at + 6], b[at + 7]]) as usize;
        if id == b"fmt " {
            let ch = u16::from_le_bytes([b[at + 10], b[at + 11]]);
            let rate = u32::from_le_bytes([b[at + 12], b[at + 13], b[at + 14], b[at + 15]]);
            assert_eq!((ch, rate), (1, 16_000), "the fixture is 16 kHz mono");
        }
        if id == b"data" {
            return b[at + 8..at + 8 + len]
                .chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
                .collect();
        }
        at += 8 + len + (len & 1);
    }
    panic!("no data chunk");
}

fn words_of(text: &str) -> Vec<String> {
    text.to_lowercase()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c.is_whitespace() || c == '\'' {
                c
            } else {
                ' '
            }
        })
        .filter(|&c| c != '\'')
        .collect::<String>()
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

fn wer(reference: &str, hypothesis: &str) -> f64 {
    let (r, h) = (words_of(reference), words_of(hypothesis));
    let mut prev: Vec<usize> = (0..=h.len()).collect();
    for i in 1..=r.len() {
        let mut cur = vec![i];
        for j in 1..=h.len() {
            cur.push(
                (prev[j] + 1)
                    .min(cur[j - 1] + 1)
                    .min(prev[j - 1] + usize::from(r[i - 1] != h[j - 1])),
            );
        }
        prev = cur;
    }
    prev[h.len()] as f64 / r.len().max(1) as f64
}

fn peak_rss_mb() -> f64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmHWM:"))
                .map(str::to_string)
        })
        .and_then(|l| {
            l.split_whitespace()
                .nth(1)
                .and_then(|k| k.parse::<f64>().ok())
        })
        .map_or(0.0, |kb| kb / 1024.0)
}

fn check(id: &str) {
    let dir = home_cache("OVERCUT_MODEL_CACHE", "models").join(id);
    if !speech::MODEL_FILES
        .iter()
        .all(|f| speech::model_file(&dir, f).is_file())
    {
        eprintln!("skipped: {id} is not cached in {} (run the captions smoke once, or set OVERCUT_MODEL_CACHE)", dir.display());
        return;
    }
    let candidates = speech::runtime_candidates(&[home_cache("OVERCUT_RUNTIME_CACHE", "runtime")]);
    let (lib, version) = match speech::load_runtime(&candidates) {
        Ok(r) => r,
        Err(why) => {
            eprintln!("skipped: no ONNX Runtime ({why}); set ORT_DYLIB_PATH");
            return;
        }
    };
    let audio = read_wav(&fixture("jfk.wav"));
    let reference: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(fixture("jfk.json")).unwrap()).unwrap();
    let mut windows = 0;
    let (json, timing) = speech::transcribe(&dir, &audio, None, speech::default_threads(), |_| {
        windows += 1;
        true
    })
    .expect("recognition");
    let out: serde_json::Value = serde_json::from_str(&json).unwrap();
    if std::env::var_os("SPEECH_DEBUG").is_some() {
        eprintln!("{}", out["segments"]);
    }
    assert_eq!(out["language"], "en");
    let cues = out["cues"].as_array().expect("cues");
    let text: Vec<&str> = cues.iter().map(|c| c["text"].as_str().unwrap()).collect();
    let w = wer(reference["text"].as_str().unwrap(), &text.join(" "));

    // Word times: hypothesis words in order, matched to the reference by normalised text.
    let hyp: Vec<(String, f64, f64)> = cues
        .iter()
        .flat_map(|c| {
            let at = c["start"].as_f64().unwrap();
            c["words"].as_array().unwrap().iter().map(move |x| {
                (
                    words_of(x["text"].as_str().unwrap()).join(" "),
                    (at + x["start"].as_f64().unwrap()) / TICKS,
                    (at + x["end"].as_f64().unwrap()) / TICKS,
                )
            })
        })
        .collect();
    let (mut j, mut matched, mut max_start, mut max_end) = (0, 0, 0f64, 0f64);
    for r in reference["words"].as_array().unwrap() {
        let want = words_of(r[0].as_str().unwrap()).join(" ");
        if let Some(k) = (j..hyp.len()).find(|&k| hyp[k].0 == want) {
            max_start = max_start.max((hyp[k].1 - r[1].as_f64().unwrap()).abs());
            if std::env::var_os("SPEECH_DEBUG").is_some() {
                eprintln!(
                    "  {want}: {:.2}-{:.2} vs {}-{}",
                    hyp[k].1, hyp[k].2, r[1], r[2]
                );
            }
            max_end = max_end.max((hyp[k].2 - r[2].as_f64().unwrap()).abs());
            matched += 1;
            j = k + 1;
        }
    }
    let seconds = audio.len() as f64 / 16_000.0;
    eprintln!(
        "{id} on ONNX Runtime {version} ({}), {} threads: load {:.2} s, recognition {:.2} s for {seconds:.1} s of audio (RTF {:.3}), \
         peak RSS {:.0} MB; WER {:.1} %, {matched} words matched, start <= {max_start:.2} s, end <= {max_end:.2} s\n  {}",
        lib.display(),
        timing.threads,
        timing.load_seconds,
        timing.speech_seconds,
        timing.speech_seconds / seconds,
        peak_rss_mb(),
        w * 100.0,
        text.join(" | ")
    );
    assert!(windows >= 1, "progress was reported");
    assert!(w < 0.15, "WER {w}");
    assert!(matched >= 18, "only {matched} words matched");
    assert!(
        max_start <= 0.3 && max_end <= 0.3,
        "word times off by {max_start} / {max_end} s"
    );
    for c in cues {
        let joined: String = c["words"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x["text"].as_str().unwrap())
            .collect();
        assert_eq!(
            joined.trim(),
            c["text"].as_str().unwrap().trim(),
            "a cue's words spell it"
        );
    }
}

#[test]
fn base_on_native_onnx_runtime() {
    check("whisper-base_timestamped");
}

#[test]
fn tiny_on_native_onnx_runtime() {
    check("whisper-tiny_timestamped");
}

/// RTF and peak RSS on a longer clip: the JFK fixture repeated with 1 s pauses to `SPEECH_BENCH_MINUTES` (default 10).
/// `SPEECH_BENCH_MODEL=whisper-tiny_timestamped cargo test --release --test speech_native bench -- --ignored --nocapture`
#[test]
#[ignore]
fn bench_long_clip() {
    let id =
        std::env::var("SPEECH_BENCH_MODEL").unwrap_or_else(|_| "whisper-base_timestamped".into());
    let minutes: f64 = std::env::var("SPEECH_BENCH_MINUTES")
        .ok()
        .and_then(|m| m.parse().ok())
        .unwrap_or(10.0);
    let dir = home_cache("OVERCUT_MODEL_CACHE", "models").join(&id);
    let candidates = speech::runtime_candidates(&[home_cache("OVERCUT_RUNTIME_CACHE", "runtime")]);
    speech::load_runtime(&candidates).expect("ONNX Runtime");
    let one = read_wav(&fixture("jfk.wav"));
    let mut audio = Vec::new();
    while (audio.len() as f64) < minutes * 60.0 * 16_000.0 {
        audio.extend_from_slice(&one);
        audio.extend(std::iter::repeat_n(0.0, 16_000));
    }
    let (json, t) = speech::transcribe(
        &dir,
        &audio,
        Some("en".into()),
        speech::default_threads(),
        |_| true,
    )
    .expect("recognition");
    let cues = serde_json::from_str::<serde_json::Value>(&json).unwrap()["cues"]
        .as_array()
        .map_or(0, Vec::len);
    let seconds = audio.len() as f64 / 16_000.0;
    eprintln!(
        "{id}: {seconds:.0} s of audio, {} threads: load {:.2} s, recognition {:.1} s (RTF {:.3}), peak RSS {:.0} MB, {cues} cues",
        t.threads,
        t.load_seconds,
        t.speech_seconds,
        t.speech_seconds / seconds,
        peak_rss_mb()
    );
}
