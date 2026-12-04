//! Spike S6 (M3 T1-01): long-form Whisper transcription on candle, greedy decoding with OpenAI's timestamp rules.
//! Builds natively and for wasm32-wasip1 (run under Node's WASI) so one code path gives both numbers.
//! Usage: s6-candle <model_dir> <audio.f32 (16 kHz mono f32le)> <out.json>
//! model_dir holds model.safetensors, config.json and tokenizer.json from the Hugging Face openai/whisper-* repos.
//! Throw-away bench code: the product runtime is written fresh in crates/ai (docs/adr/0008-on-device-ai.md).

use anyhow::{anyhow, Context, Result};
use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::whisper::{self as w, model::Whisper, Config};
use rustfft::{num_complex::Complex, FftPlanner};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Instant;

const MAX_TOKENS_PER_WINDOW: usize = 224;
const MAX_INITIAL_TIMESTAMP: u32 = 50; // 1.0 s in 20 ms steps

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 4 {
        return Err(anyhow!("usage: s6-candle <model_dir> <audio.f32> <out.json>"));
    }
    let (dir, audio_path, out_path) = (&args[1], &args[2], &args[3]);
    let device = Device::Cpu;

    let t0 = Instant::now();
    let cfg: Config = serde_json::from_slice(&std::fs::read(format!("{dir}/config.json"))?)?;
    let tok = Tokens::load(&format!("{dir}/tokenizer.json"))?;
    let weights = std::fs::read(format!("{dir}/model.safetensors")).context("model.safetensors")?;
    let vb = VarBuilder::from_buffered_safetensors(weights, DType::F32, &device)?;
    let mut model = Whisper::load(&vb, cfg.clone())?;
    let load_s = t0.elapsed().as_secs_f64();

    let bytes = std::fs::read(audio_path)?;
    let mut pcm: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let audio_s = pcm.len() as f64 / w::SAMPLE_RATE as f64;
    let content_frames = pcm.len() / w::HOP_LENGTH;
    pcm.extend(std::iter::repeat_n(0.0, w::N_SAMPLES));

    let t1 = Instant::now();
    let n_mels = cfg.num_mel_bins;
    let mel = log_mel(&pcm, n_mels);
    let total_frames = mel.len() / n_mels;
    let mel_s = t1.elapsed().as_secs_f64();

    let mut suppress = vec![false; cfg.vocab_size];
    for &t in &cfg.suppress_tokens {
        if (t as usize) < suppress.len() {
            suppress[t as usize] = true;
        }
    }
    suppress[tok.no_timestamps as usize] = true;

    let (mut enc_s, mut dec_s, mut steps) = (0.0, 0.0, 0usize);
    let mut seek = 0usize;
    let mut segments: Vec<Value> = Vec::new();
    let mut text_all = String::new();
    while seek < content_frames {
        let seg_size = (content_frames - seek).min(w::N_FRAMES);
        let mut window = vec![0f32; n_mels * w::N_FRAMES];
        for m in 0..n_mels {
            let src = &mel[m * total_frames + seek..m * total_frames + seek + w::N_FRAMES];
            window[m * w::N_FRAMES..(m + 1) * w::N_FRAMES].copy_from_slice(src);
        }
        let input = Tensor::from_vec(window, (1, n_mels, w::N_FRAMES), &device)?;
        let te = Instant::now();
        let feats = model.encoder.forward(&input, true)?;
        enc_s += te.elapsed().as_secs_f64();

        let td = Instant::now();
        let mut tokens: Vec<u32> = vec![tok.sot, tok.en, tok.transcribe];
        let prefix = tokens.len();
        for i in 0..MAX_TOKENS_PER_WINDOW {
            let t = Tensor::new(tokens.as_slice(), &device)?.unsqueeze(0)?;
            let ys = model.decoder.forward(&t, &feats, i == 0)?;
            let last = ys.narrow(1, tokens.len() - 1, 1)?;
            let logits = model.decoder.final_linear(&last)?.squeeze(0)?.squeeze(0)?.to_dtype(DType::F32)?;
            let mut l: Vec<f32> = logits.to_vec1()?;
            apply_rules(&mut l, &tokens[prefix..], &suppress, &tok);
            let next = argmax(&l);
            steps += 1;
            if next == tok.eot {
                break;
            }
            tokens.push(next);
        }
        dec_s += td.elapsed().as_secs_f64();

        let sampled = &tokens[prefix..];
        collect_segments(sampled, seek, &tok, &mut segments, &mut text_all);
        seek += advance(sampled, seg_size, &tok);
    }
    let total_s = t0.elapsed().as_secs_f64();
    let out = json!({
        "runtime": if cfg!(target_arch = "wasm32") { "candle-wasm32-wasip1" } else { "candle-native" },
        "audio_s": audio_s, "load_s": load_s, "mel_s": mel_s, "encode_s": enc_s, "decode_s": dec_s,
        "decode_steps": steps, "total_s": total_s, "rtf": (total_s - load_s) / audio_s,
        "text": text_all.trim(), "segments": segments,
    });
    std::fs::write(out_path, serde_json::to_string_pretty(&out)?)?;
    println!("{}", json!({"audio_s": audio_s, "load_s": load_s, "encode_s": enc_s, "decode_s": dec_s, "total_s": total_s}));
    Ok(())
}

/// OpenAI's ApplyTimestampRules plus fixed suppression, on one row of logits.
fn apply_rules(l: &mut [f32], sampled: &[u32], suppress: &[bool], tok: &Tokens) {
    let tb = tok.timestamp_begin as usize;
    for (i, s) in suppress.iter().enumerate() {
        if *s {
            l[i] = f32::NEG_INFINITY;
        }
    }
    if sampled.is_empty() {
        for v in l[..tb].iter_mut() {
            *v = f32::NEG_INFINITY;
        }
        for v in l[tb + MAX_INITIAL_TIMESTAMP as usize + 1..].iter_mut() {
            *v = f32::NEG_INFINITY;
        }
        return;
    }
    let n = sampled.len();
    let last_ts = sampled[n - 1] >= tok.timestamp_begin;
    let penult_ts = n < 2 || sampled[n - 2] >= tok.timestamp_begin;
    if last_ts {
        if penult_ts {
            for v in l[tb..].iter_mut() {
                *v = f32::NEG_INFINITY;
            }
        } else {
            for v in l[..tok.eot as usize].iter_mut() {
                *v = f32::NEG_INFINITY;
            }
        }
    }
    if let Some(&max_ts) = sampled.iter().filter(|&&t| t >= tok.timestamp_begin).max() {
        let upto = if last_ts && !penult_ts { max_ts } else { max_ts + 1 } as usize;
        let upto = upto.min(l.len());
        for v in l[tb..upto].iter_mut() {
            *v = f32::NEG_INFINITY;
        }
    }
    // If the timestamps together are more likely than any text token, force a timestamp.
    let m = l.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
    let lse = m + l.iter().map(|v| (v - m).exp()).sum::<f32>().ln();
    let ts_m = l[tb..].iter().cloned().fold(f32::NEG_INFINITY, f32::max);
    let ts_lp = if ts_m.is_finite() { ts_m + l[tb..].iter().map(|v| (v - ts_m).exp()).sum::<f32>().ln() - lse } else { f32::NEG_INFINITY };
    let text_max = l[..tb].iter().cloned().fold(f32::NEG_INFINITY, f32::max) - lse;
    if ts_lp > text_max {
        for v in l[..tb].iter_mut() {
            *v = f32::NEG_INFINITY;
        }
    }
}

fn argmax(l: &[f32]) -> u32 {
    let mut best = 0;
    for (i, v) in l.iter().enumerate() {
        if *v > l[best] {
            best = i;
        }
    }
    best as u32
}

/// How far (in mel frames) to move after a window, as in OpenAI's transcribe().
fn advance(sampled: &[u32], seg_size: usize, tok: &Tokens) -> usize {
    let is_ts = |t: u32| t >= tok.timestamp_begin;
    let n = sampled.len();
    let single_end = n >= 2 && !is_ts(sampled[n - 2]) && is_ts(sampled[n - 1]);
    let has_pair = (1..n).any(|i| is_ts(sampled[i - 1]) && is_ts(sampled[i]));
    if has_pair && !single_end {
        let last_pair = (1..n).rev().find(|&i| is_ts(sampled[i - 1]) && is_ts(sampled[i])).unwrap_or(0);
        let pos = (sampled[last_pair - 1] - tok.timestamp_begin) as usize * 2;
        if pos > 0 {
            return pos.min(seg_size);
        }
    }
    seg_size
}

fn collect_segments(sampled: &[u32], seek: usize, tok: &Tokens, out: &mut Vec<Value>, all: &mut String) {
    let offset = seek as f64 * 0.01;
    let mut start: Option<f64> = None;
    let mut text: Vec<u32> = Vec::new();
    for &t in sampled {
        if t >= tok.timestamp_begin {
            let ts = offset + (t - tok.timestamp_begin) as f64 * 0.02;
            match start {
                None => start = Some(ts),
                Some(s) => {
                    if !text.is_empty() {
                        let s_text = tok.decode(&text);
                        all.push_str(&s_text);
                        out.push(json!({"start": s, "end": ts, "text": s_text.trim()}));
                        text.clear();
                    }
                    start = None;
                }
            }
        } else if t < tok.eot {
            text.push(t);
        }
    }
    if !text.is_empty() {
        let s_text = tok.decode(&text);
        all.push_str(&s_text);
        out.push(json!({"start": start.unwrap_or(offset), "end": Value::Null, "text": s_text.trim()}));
    }
}

/// Whisper's log-mel spectrogram (n_fft 400, hop 160, Hann, reflect-padded, Slaney mel), returned as [n_mels][frames].
fn log_mel(pcm: &[f32], n_mels: usize) -> Vec<f32> {
    let (n_fft, hop) = (w::N_FFT, w::HOP_LENGTH);
    let n_bins = n_fft / 2 + 1;
    let filters = mel_filters(n_mels, n_fft, w::SAMPLE_RATE as f64);
    let pad = n_fft / 2;
    let len = pcm.len();
    let sample = |i: isize| -> f32 {
        let j = if i < 0 { -i } else if i as usize >= len { 2 * (len as isize - 1) - i } else { i };
        pcm[j as usize]
    };
    let frames = len / hop; // torch.stft gives len/hop + 1 frames; Whisper drops the last one
    let window: Vec<f32> = (0..n_fft).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / n_fft as f32).cos()).collect();
    let fft = FftPlanner::<f32>::new().plan_fft_forward(n_fft);
    let mut buf = vec![Complex::new(0f32, 0f32); n_fft];
    let mut power = vec![0f32; n_bins];
    let mut mel = vec![0f32; n_mels * frames];
    for f in 0..frames {
        let base = (f * hop) as isize - pad as isize;
        for (i, b) in buf.iter_mut().enumerate() {
            *b = Complex::new(sample(base + i as isize) * window[i], 0.0);
        }
        fft.process(&mut buf);
        for (k, p) in power.iter_mut().enumerate() {
            *p = buf[k].norm_sqr();
        }
        for m in 0..n_mels {
            let row = &filters[m * n_bins..(m + 1) * n_bins];
            let v: f32 = row.iter().zip(&power).map(|(a, b)| a * b).sum();
            mel[m * frames + f] = v.max(1e-10).log10();
        }
    }
    let mx = mel.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
    for v in mel.iter_mut() {
        *v = (v.max(mx - 8.0) + 4.0) / 4.0;
    }
    mel
}

/// librosa.filters.mel(sr, n_fft, n_mels, htk=False, norm="slaney"), row-major [n_mels][n_fft/2+1].
fn mel_filters(n_mels: usize, n_fft: usize, sr: f64) -> Vec<f32> {
    let hz_to_mel = |f: f64| if f < 1000.0 { f * 3.0 / 200.0 } else { 15.0 + (f / 1000.0).ln() / (6.4f64.ln() / 27.0) };
    let mel_to_hz = |m: f64| if m < 15.0 { m * 200.0 / 3.0 } else { 1000.0 * ((m - 15.0) * (6.4f64.ln() / 27.0)).exp() };
    let n_bins = n_fft / 2 + 1;
    let fft_f: Vec<f64> = (0..n_bins).map(|i| i as f64 * sr / n_fft as f64).collect();
    let (lo, hi) = (hz_to_mel(0.0), hz_to_mel(sr / 2.0));
    let mel_f: Vec<f64> = (0..n_mels + 2).map(|i| mel_to_hz(lo + (hi - lo) * i as f64 / (n_mels + 1) as f64)).collect();
    let mut out = vec![0f32; n_mels * n_bins];
    for m in 0..n_mels {
        let enorm = 2.0 / (mel_f[m + 2] - mel_f[m]);
        for (k, &f) in fft_f.iter().enumerate() {
            let lower = (f - mel_f[m]) / (mel_f[m + 1] - mel_f[m]);
            let upper = (mel_f[m + 2] - f) / (mel_f[m + 2] - mel_f[m + 1]);
            out[m * n_bins + k] = (lower.min(upper).max(0.0) * enorm) as f32;
        }
    }
    out
}

/// The few special ids we need plus a byte-level BPE decoder, read from tokenizer.json (no tokenizers crate, so it builds for WASI).
struct Tokens {
    sot: u32,
    en: u32,
    transcribe: u32,
    no_timestamps: u32,
    eot: u32,
    timestamp_begin: u32,
    id_to_str: HashMap<u32, String>,
    byte_of: HashMap<char, u8>,
}

impl Tokens {
    fn load(path: &str) -> Result<Self> {
        let v: Value = serde_json::from_slice(&std::fs::read(path)?)?;
        let mut id_to_str = HashMap::new();
        let mut by_name = HashMap::new();
        for (s, id) in v["model"]["vocab"].as_object().ok_or_else(|| anyhow!("vocab"))? {
            id_to_str.insert(id.as_u64().unwrap_or(0) as u32, s.clone());
        }
        for t in v["added_tokens"].as_array().ok_or_else(|| anyhow!("added_tokens"))? {
            let (id, s) = (t["id"].as_u64().unwrap_or(0) as u32, t["content"].as_str().unwrap_or("").to_string());
            by_name.insert(s.clone(), id);
            id_to_str.insert(id, s);
        }
        let get = |s: &str| by_name.get(s).copied().ok_or_else(|| anyhow!("missing token {s}"));
        let mut bs: Vec<u32> = (b'!' as u32..=b'~' as u32).chain(0xA1..=0xAC).chain(0xAE..=0xFF).collect();
        let mut cs = bs.clone();
        let mut n = 0;
        for b in 0..256u32 {
            if !bs.contains(&b) {
                bs.push(b);
                cs.push(256 + n);
                n += 1;
            }
        }
        let byte_of = bs.iter().zip(&cs).map(|(&b, &c)| (char::from_u32(c).unwrap_or('?'), b as u8)).collect();
        Ok(Self {
            sot: get(w::SOT_TOKEN)?,
            en: get("<|en|>")?,
            transcribe: get(w::TRANSCRIBE_TOKEN)?,
            no_timestamps: get(w::NO_TIMESTAMPS_TOKEN)?,
            eot: get(w::EOT_TOKEN)?,
            timestamp_begin: get("<|0.00|>")?,
            id_to_str,
            byte_of,
        })
    }

    fn decode(&self, ids: &[u32]) -> String {
        let mut bytes = Vec::new();
        for id in ids {
            if let Some(s) = self.id_to_str.get(id) {
                bytes.extend(s.chars().filter_map(|c| self.byte_of.get(&c)));
            }
        }
        String::from_utf8_lossy(&bytes).into_owned()
    }
}
