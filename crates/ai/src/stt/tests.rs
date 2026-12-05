//! The pipeline over a scripted `SpeechModel` (no network): the seek loop, timestamp rules, language detection, silence skipping,
//! word timings and cues, Hebrew passing through untouched.

use super::filters::tests::{cfg, VOCAB};
use super::*;

const TS: u32 = 20;
const EOT: u32 = 10;

/// Emits a script per window: at the `sot` step the language (and maybe "no speech"), then one scripted token per step.
struct Mock {
    scripts: Vec<Vec<u32>>,
    silent: Vec<bool>,
    lang: u32,
    window: usize,
    encodes: Vec<f32>,
    aligned: usize,
}

impl Mock {
    fn new(scripts: Vec<Vec<u32>>) -> Mock {
        let n = scripts.len();
        Mock {
            scripts,
            silent: vec![false; n],
            lang: 12,
            window: 0,
            encodes: vec![],
            aligned: 0,
        }
    }
}

impl SpeechModel for Mock {
    type Features = usize;
    type Cache = usize;
    fn encode(&mut self, mel: &[f32]) -> Result<usize, SttError> {
        assert_eq!(mel.len(), 80 * 3000);
        self.encodes.push(mel[0]);
        self.window = self.encodes.len() - 1;
        Ok(self.window)
    }
    fn new_cache(&mut self) -> usize {
        0
    }
    fn decode_step(
        &mut self,
        tokens: &[u32],
        w: &usize,
        pos: &mut usize,
        attention: bool,
    ) -> Result<DecodeOut, SttError> {
        let mut logits = vec![0f32; VOCAB];
        if attention {
            self.aligned += 1;
            let n = tokens.len();
            let mut attn = vec![0f32; 2 * n * 1500];
            for h in 0..2 {
                for r in 3..n {
                    for c in (r - 3) * 25..(r - 2) * 25 {
                        attn[(h * n + r) * 1500 + c] = 1.0;
                    }
                }
            }
            return Ok(DecodeOut {
                logits,
                attention: attn,
            });
        }
        if tokens == [11] {
            logits[self.lang as usize] = 10.0;
            if self.silent[*w] {
                logits[18] = 20.0;
            }
            return Ok(DecodeOut {
                logits,
                attention: vec![],
            });
        }
        let script = &self.scripts[*w];
        let tok = script.get(*pos).copied().unwrap_or(EOT);
        logits[tok as usize] = if self.silent[*w] { 0.5 } else { 10.0 };
        *pos += 1;
        Ok(DecodeOut {
            logits,
            attention: vec![],
        })
    }
}

fn vocab() -> Vocab {
    Vocab::from_words(&[
        " And",
        " so",
        " my",
        " friends",
        " של",
        "ום",
        " עולם",
        ",",
        ".",
        "x",
    ])
}

fn opts(words: bool) -> SttOptions {
    SttOptions {
        language: Some("en".into()),
        word_timestamps: words,
        n_mels: 80,
    }
}

fn audio(seconds: usize) -> Vec<f32> {
    (0..seconds * 16_000)
        .map(|i| ((i % 97) as f32 / 97.0 - 0.5) * 0.1)
        .collect()
}

#[test]
fn the_seek_loop_follows_complete_segments_then_whole_windows() {
    // 40 s = 4000 frames. Window 1 ends on a timestamp pair at 5 s -> next window at frame 500. Window 2 ends on a single timestamp ->
    // the whole window. Window 3 (500 frames) says nothing.
    let mut m = Mock::new(vec![
        vec![TS, 0, TS + 100, TS + 100, 1, TS + 250, TS + 250, EOT],
        vec![TS, 2, TS + 50, EOT],
        vec![TS, EOT],
    ]);
    let mut t = Transcriber::new(&audio(40), cfg(), vocab(), opts(false)).unwrap();
    let mut seen = vec![];
    run(&mut m, &mut t, |p| {
        seen.push(p);
        true
    })
    .unwrap();
    assert_eq!(m.encodes.len(), 3);
    let s: Vec<(f64, f64, &str)> = t
        .segments()
        .iter()
        .map(|s| (s.start, s.end, s.text.as_str()))
        .collect();
    assert_eq!(
        s,
        vec![(0.0, 2.0, " And"), (2.0, 5.0, " so"), (5.0, 6.0, " my")]
    );
    assert_eq!(t.request(), Request::Done);
    assert!(seen.windows(2).all(|p| p[0] <= p[1]) && *seen.last().unwrap() == 1.0);
    assert_eq!(t.language(), Some("en"));
}

#[test]
fn the_language_is_detected_once_and_an_unknown_one_is_refused() {
    let mut m = Mock::new(vec![vec![TS, 4, 5, TS + 50, EOT]]);
    m.lang = 13;
    let mut o = opts(false);
    o.language = None;
    let mut t = Transcriber::new(&audio(3), cfg(), vocab(), o).unwrap();
    run(&mut m, &mut t, |_| true).unwrap();
    assert_eq!(t.language(), Some("he"));
    assert_eq!(t.segments()[0].text, " שלום");
    let mut bad = opts(false);
    bad.language = Some("xx".into());
    assert!(matches!(
        Transcriber::new(&audio(1), cfg(), vocab(), bad),
        Err(SttError::Language(_))
    ));
}

#[test]
fn a_silent_window_is_skipped() {
    let mut m = Mock::new(vec![vec![TS, 0, TS + 50, EOT], vec![TS, 1, TS + 50, EOT]]);
    m.silent[0] = true;
    let mut t = Transcriber::new(&audio(35), cfg(), vocab(), opts(false)).unwrap();
    run(&mut m, &mut t, |_| true).unwrap();
    assert_eq!(m.encodes.len(), 2);
    assert_eq!(t.segments().len(), 1);
    assert_eq!(t.segments()[0].start, 30.0);
}

#[test]
fn words_are_timed_from_the_attention_and_hebrew_passes_through() {
    // " של" "ום" " עולם" "." -> words " שלום", " עולם." over 0.5 s per token.
    let mut m = Mock::new(vec![vec![TS, 4, 5, 6, 8, TS + 150, EOT]]);
    let mut t = Transcriber::new(&audio(4), cfg(), vocab(), opts(true)).unwrap();
    run(&mut m, &mut t, |_| true).unwrap();
    assert_eq!(m.aligned, 1);
    let seg = &t.segments()[0];
    assert_eq!(seg.text, " שלום עולם.");
    let words: Vec<&str> = seg.words.iter().map(|w| w.text.as_str()).collect();
    assert_eq!(words, vec![" שלום", " עולם."]);
    assert!(seg.words[0].end <= seg.words[1].start + 1e-9 && seg.words[1].end > seg.words[1].start);
    assert!((seg.words[1].start - 1.0).abs() < 0.05, "{:?}", seg.words);
    let cues = build_cues(t.segments(), t.language());
    assert_eq!(cues.len(), 1);
    assert_eq!(cues[0].text, "שלום עולם.");
    assert_eq!(
        cues[0]
            .words
            .iter()
            .map(|w| w.text.as_str())
            .collect::<String>(),
        cues[0].text
    );
    let json: serde_json::Value = serde_json::from_str(&result_json(&t)).unwrap();
    assert_eq!(json["cues"][0]["text"], "שלום עולם.");
    assert_eq!(json["language"], "en");
}

#[test]
fn cancelling_stops_after_a_window() {
    let mut m = Mock::new(vec![vec![TS, 0, TS + 50, EOT]; 3]);
    let mut t = Transcriber::new(&audio(70), cfg(), vocab(), opts(false)).unwrap();
    assert_eq!(run(&mut m, &mut t, |_| false), Err(SttError::Cancelled));
    assert_eq!(m.encodes.len(), 1);
}

#[test]
fn the_order_of_calls_is_checked() {
    let mut t = Transcriber::new(&audio(1), cfg(), vocab(), opts(false)).unwrap();
    assert!(matches!(t.request(), Request::Encode { .. }));
    assert!(t.decoded(&[], &[]).is_err());
    t.encoded().unwrap();
    assert!(t.encoded().is_err());
    let empty = Transcriber::new(&[], cfg(), vocab(), opts(false)).unwrap();
    assert_eq!(empty.request(), Request::Done);
}
