//! The ORT backend's side of the `SpeechModel` contract (crates/ai `stt::model`), over a fake runner that checks the merged
//! `_timestamped` decoder's inputs the way ONNX Runtime would see them: every past key/value present, empty on the first pass of a
//! sequence (`use_cache_branch` false), the self-attention cache growing by the fed tokens, the cross-attention cache fixed per window.

use super::*;

#[derive(Clone, Debug, PartialEq)]
enum V {
    F(Vec<usize>, Vec<f32>),
    I(Vec<usize>, Vec<i64>),
    B(Vec<usize>, Vec<bool>),
}

const VOCAB: usize = 7;
const DIMS: Dims = Dims {
    layers: 2,
    heads: 2,
    head_dim: 3,
    mels: 80,
};
/// More frames than the pipeline keeps, to check the cut at 1500.
const ATT_FRAMES: usize = 1504;

#[derive(Default)]
struct Fake {
    /// Tokens fed since the last fresh pass, as the fake decoder counts them.
    fed: usize,
    encodes: usize,
    /// Per decoder call: (tokens, use_cache_branch).
    calls: Vec<(Vec<i64>, bool)>,
    no_attention: bool,
}

fn shape(v: &V) -> &[usize] {
    match v {
        V::F(s, _) | V::I(s, _) | V::B(s, _) => s,
    }
}

impl Graphs for Fake {
    type Value = V;
    fn f32(&self, shape: &[usize], data: Vec<f32>) -> Result<V, SttError> {
        assert_eq!(shape.iter().product::<usize>(), data.len());
        Ok(V::F(shape.to_vec(), data))
    }
    fn i64(&self, shape: &[usize], data: Vec<i64>) -> Result<V, SttError> {
        Ok(V::I(shape.to_vec(), data))
    }
    fn bool(&self, shape: &[usize], data: Vec<bool>) -> Result<V, SttError> {
        Ok(V::B(shape.to_vec(), data))
    }
    fn read<'a>(&self, v: &'a V) -> Result<(Vec<usize>, &'a [f32]), SttError> {
        match v {
            V::F(s, d) => Ok((s.clone(), d)),
            _ => Err(SttError::Model("not a float tensor".into())),
        }
    }
    fn run(&mut self, net: Net, inputs: &[(&str, &V)]) -> Result<HashMap<String, V>, SttError> {
        let get = |n: &str| {
            inputs
                .iter()
                .find(|(k, _)| *k == n)
                .map(|(_, v)| *v)
                .unwrap_or_else(|| panic!("no input {n}"))
        };
        let f = |s: Vec<usize>| {
            let n = s.iter().product();
            V::F(s, vec![0.0; n])
        };
        let (h, hd) = (DIMS.heads, DIMS.head_dim);
        if net == Net::Encoder {
            assert_eq!(inputs.len(), 1);
            assert_eq!(shape(get("input_features")), [1, 80, 3000]);
            self.encodes += 1;
            // The window's number rides in the first value, so decode steps can check they got the right features.
            let mut out = f(vec![1, 1500, 6]);
            if let V::F(_, d) = &mut out {
                d[0] = self.encodes as f32;
            }
            return Ok(HashMap::from([("last_hidden_state".to_string(), out)]));
        }
        assert_eq!(
            inputs.len(),
            3 + DIMS.layers * 4,
            "input_ids, encoder_hidden_states, use_cache_branch and every past"
        );
        let V::I(ids_shape, ids) = get("input_ids") else {
            panic!("input_ids is int64")
        };
        let n = ids.len();
        assert_eq!(ids_shape, &[1, n]);
        let V::B(_, use_cache) = get("use_cache_branch") else {
            panic!("use_cache_branch is bool")
        };
        let use_cache = use_cache[0];
        let V::F(_, hidden) = get("encoder_hidden_states") else {
            panic!("hidden is float")
        };
        assert_eq!(
            hidden[0], self.encodes as f32,
            "the current window's features"
        );
        if !use_cache {
            self.fed = 0;
        }
        for l in 0..DIMS.layers {
            for kv in ["key", "value"] {
                let dec = shape(get(&format!("past_key_values.{l}.decoder.{kv}")));
                let enc = shape(get(&format!("past_key_values.{l}.encoder.{kv}")));
                if use_cache {
                    assert_eq!(
                        dec,
                        [1, h, self.fed, hd],
                        "the self-attention cache holds what was fed"
                    );
                    assert_eq!(
                        enc,
                        [1, h, 1500, hd],
                        "the cross-attention cache of this sequence"
                    );
                } else {
                    assert_eq!(
                        (dec, enc),
                        (&[1, h, 0, hd][..], &[1, h, 0, hd][..]),
                        "a fresh sequence starts empty"
                    );
                }
            }
        }
        self.calls.push((ids.clone(), use_cache));
        self.fed += n;
        let mut out = HashMap::new();
        // logits[r][k] = 10 * r + k, so the last position is recognisable.
        let logits = (0..n * VOCAB)
            .map(|i| (10 * (i / VOCAB) + i % VOCAB) as f32)
            .collect();
        out.insert("logits".into(), V::F(vec![1, n, VOCAB], logits));
        for l in 0..DIMS.layers {
            for kv in ["key", "value"] {
                out.insert(
                    format!("present.{l}.decoder.{kv}"),
                    f(vec![1, h, self.fed, hd]),
                );
                // On the cache branch the merged export passes an empty encoder present through.
                let enc = if use_cache { 0 } else { 1500 };
                out.insert(format!("present.{l}.encoder.{kv}"), f(vec![1, h, enc, hd]));
            }
            if !self.no_attention {
                // cross_attentions.l[head][row][col] = 100 * l + 10 * head + row (every column).
                let data = (0..h * n * ATT_FRAMES)
                    .map(|i| (100 * l + 10 * (i / (n * ATT_FRAMES)) + (i / ATT_FRAMES) % n) as f32)
                    .collect();
                out.insert(
                    format!("cross_attentions.{l}"),
                    V::F(vec![1, h, n, ATT_FRAMES], data),
                );
            }
        }
        Ok(out)
    }
}

fn whisper(heads: Vec<(usize, usize)>) -> Whisper<Fake> {
    Whisper::new(Fake::default(), DIMS, heads)
}

#[test]
fn the_decoder_gets_empty_pasts_then_its_own_caches() {
    let mut w = whisper(vec![]);
    let mel = vec![0f32; 80 * 3000];
    let features = w.encode(&mel).unwrap();
    let mut cache = w.new_cache();
    let a = w
        .decode_step(&[50258, 50259, 50360], &features, &mut cache, false)
        .unwrap();
    assert_eq!(
        a.logits,
        (20..27).map(|v| v as f32).collect::<Vec<_>>(),
        "the last fed position's logits"
    );
    assert!(a.attention.is_empty());
    let b = w.decode_step(&[1], &features, &mut cache, false).unwrap();
    assert_eq!(b.logits, (0..7).map(|v| v as f32).collect::<Vec<_>>());
    w.decode_step(&[2, 3], &features, &mut cache, false)
        .unwrap();
    // A fresh sequence on the same window: empty pasts again.
    let mut fresh = w.new_cache();
    w.decode_step(&[50258], &features, &mut fresh, false)
        .unwrap();
    // The next window.
    let features = w.encode(&mel).unwrap();
    let mut cache = w.new_cache();
    w.decode_step(&[50258], &features, &mut cache, false)
        .unwrap();
    let calls: Vec<bool> = w.graphs.calls.iter().map(|c| c.1).collect();
    assert_eq!(calls, [false, true, true, false, false]);
    assert_eq!(w.graphs.calls[2].0, [2, 3]);
}

#[test]
fn attention_holds_the_alignment_heads_in_order_cut_to_1500_frames() {
    let heads = vec![(1, 0), (0, 1), (1, 1)];
    let mut w = whisper(heads.clone());
    let features = w.encode(&vec![0f32; 80 * 3000]).unwrap();
    let mut cache = w.new_cache();
    let n = 4;
    let out = w
        .decode_step(&[1, 2, 3, 4], &features, &mut cache, true)
        .unwrap();
    assert_eq!(
        out.attention.len(),
        heads.len() * n * FRAMES,
        "heads * tokens * 1500"
    );
    for (i, &(l, h)) in heads.iter().enumerate() {
        for r in 0..n {
            let row = &out.attention[(i * n + r) * FRAMES..(i * n + r + 1) * FRAMES];
            assert!(
                row.iter().all(|&v| v == (100 * l + 10 * h + r) as f32),
                "head {i} row {r}"
            );
        }
    }
}

#[test]
fn a_model_without_cross_attentions_is_refused_by_name() {
    let mut w = whisper(vec![(0, 0)]);
    w.graphs.no_attention = true;
    let features = w.encode(&vec![0f32; 80 * 3000]).unwrap();
    let mut cache = w.new_cache();
    assert!(
        w.decode_step(&[1], &features, &mut cache, false).is_ok(),
        "only word timings need them"
    );
    let e = w
        .decode_step(&[1], &features, &mut cache, true)
        .unwrap_err();
    assert!(e.to_string().contains("_timestamped"), "{e}");
}

#[test]
fn dims_come_from_config_json() {
    let base = r#"{"d_model": 512, "decoder_attention_heads": 8, "decoder_layers": 6, "num_mel_bins": 80}"#;
    assert_eq!(
        Dims::from_config_json(base).unwrap(),
        Dims {
            layers: 6,
            heads: 8,
            head_dim: 64,
            mels: 80
        }
    );
    assert!(Dims::from_config_json(r#"{"d_model": 512}"#).is_err());
    assert!(Dims::from_config_json("not json").is_err());
}

#[test]
fn model_files_are_found_flattened_or_nested() {
    let dir = std::env::temp_dir().join(format!("overcut-speech-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("onnx")).unwrap();
    std::fs::write(dir.join("onnx/encoder_model.onnx"), b"x").unwrap();
    std::fs::write(dir.join("onnx_decoder_model_merged.onnx"), b"x").unwrap();
    assert_eq!(
        model_file(&dir, "onnx/encoder_model.onnx"),
        dir.join("onnx/encoder_model.onnx")
    );
    assert_eq!(
        model_file(&dir, "onnx/decoder_model_merged.onnx"),
        dir.join("onnx_decoder_model_merged.onnx")
    );
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_runtime_is_looked_for_in_order_and_a_missing_one_is_an_error_not_a_crash() {
    let dirs = [PathBuf::from("/nowhere/a"), PathBuf::from("/nowhere/b")];
    let c = runtime_candidates(&dirs);
    let name = format!(
        "{}onnxruntime{}",
        std::env::consts::DLL_PREFIX,
        std::env::consts::DLL_SUFFIX
    );
    assert!(c.ends_with(&[dirs[0].join(&name), dirs[1].join(&name)]));
    if std::env::var_os("ORT_DYLIB_PATH").is_none() {
        assert!(load_runtime(&c).is_err());
        assert!(
            OrtGraphs::load(Path::new("/nowhere"), 1).is_err(),
            "no session without a runtime"
        );
    }
}
