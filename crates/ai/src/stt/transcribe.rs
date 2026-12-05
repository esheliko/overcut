//! The long-form loop (as openai-whisper's `transcribe`): 30 s windows from a seek position, greedy decoding with timestamps, segments
//! cut at timestamp pairs, the seek moved to the last complete segment, silent windows skipped, then word timings per window.
//!
//! It is a state machine so the same logic runs over a synchronous native model and an asynchronous one in a browser Worker: ask
//! [`Transcriber::request`] what the model must do, do it, hand the result back with [`Transcriber::encoded`] / [`Transcriber::decoded`].

use super::align::{align_words, merge_punctuation, split_words, WordTiming};
use super::filters::{apply_rules, argmax, log_softmax, Sampled};
use super::mel::{LogMel, N_FRAMES};
use super::vocab::{Vocab, WhisperConfig};
use super::SttError;
use serde::{Deserialize, Serialize};

/// Most tokens sampled in one window (half the decoder's 448-token context, as Whisper).
pub const SAMPLE_LEN: usize = 224;
const TIME_PRECISION: f64 = 0.02;
const NO_SPEECH_THRESHOLD: f64 = 0.6;
const LOGPROB_THRESHOLD: f64 = -1.0;
/// Languages written without spaces between words: words are single characters there.
pub const NO_SPACE_LANGUAGES: &[&str] = &["zh", "ja", "th", "lo", "my", "yue"];

#[derive(Clone, Debug, Deserialize)]
#[serde(default)]
pub struct SttOptions {
    /// Spoken language (`en`, `he`, ...), or `None` to detect it from the first window.
    pub language: Option<String>,
    pub word_timestamps: bool,
    pub n_mels: usize,
}

impl Default for SttOptions {
    fn default() -> Self {
        SttOptions {
            language: None,
            word_timestamps: true,
            n_mels: 80,
        }
    }
}

/// One word, seconds from the start of the audio.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Word {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

/// One recognised stretch of speech, seconds from the start of the audio.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    pub text: String,
    #[serde(skip)]
    pub tokens: Vec<u32>,
    pub words: Vec<Word>,
}

/// What the model has to do next.
#[derive(Debug, PartialEq)]
pub enum Request<'a> {
    /// Run the encoder on this window (`n_mels * 3000`, mel-major) and keep its output for the decode steps that follow.
    Encode {
        mel: &'a [f32],
    },
    /// Feed `tokens` to the decoder after the ones already fed since the last `fresh` (a fresh decode starts a new self-attention
    /// cache over the current encoder output) and return the logits of the last position; with `attention`, also the cross-attention
    /// of the alignment heads for every fed position (`heads * tokens.len() * 1500`).
    Decode {
        tokens: &'a [u32],
        fresh: bool,
        attention: bool,
    },
    Done,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Stage {
    Encode,
    Sot,
    Sample,
    Align,
    Done,
}

pub struct Transcriber {
    cfg: WhisperConfig,
    vocab: Vocab,
    opts: SttOptions,
    mel: LogMel,
    content: usize,
    seek: usize,
    /// Where the current window starts (frames) and how long it is.
    start: usize,
    size: usize,
    stage: Stage,
    window: Vec<f32>,
    feed: Vec<u32>,
    fresh: bool,
    language: Option<u32>,
    sampled: Vec<u32>,
    sum_logprob: f64,
    no_speech_prob: f64,
    draft: Vec<Segment>,
    single_ending: bool,
    segments: Vec<Segment>,
    last_speech: f64,
    /// Per 20 ms of audio: is someone (or something) sounding? Word edges that fall in a pause move out of it.
    voiced: Vec<bool>,
}

/// 20 ms frames of the clip marked voiced when louder than the quiet floor by a third of the clip's dynamic range (10th..99th percentile
/// of frame energy). A clip with little range (steady music, noise) is all voiced, which leaves the word times as aligned.
pub fn voiced_frames(audio: &[f32]) -> Vec<bool> {
    let hop = 320;
    let db: Vec<f32> = audio
        .chunks(hop)
        .map(|c| 10.0 * (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32 + 1e-12).log10())
        .collect();
    if db.is_empty() {
        return Vec::new();
    }
    let mut sorted = db.clone();
    sorted.sort_by(f32::total_cmp);
    let floor = sorted[sorted.len() / 10];
    let peak = sorted[(sorted.len() * 99 / 100).min(sorted.len() - 1)];
    if peak - floor < 20.0 {
        return vec![true; db.len()];
    }
    let threshold = floor + (peak - floor) / 3.0;
    db.into_iter().map(|v| v > threshold).collect()
}

/// Moves a word's start past a pause it begins in, and its end back out of a pause it runs into (at least 100 ms of silence), keeping
/// at least 50 ms of word.
fn trim_to_voice(words: &mut [Word], voiced: &[bool]) {
    const MIN_RUN: usize = 5;
    // A pause may start after up to 80 ms of sound: the neighbouring word's tail, which the alignment often lets overlap (base on the
    // JFK fixture: 20-80 ms).
    const BLIP: usize = 4;
    let frame = |t: f64| ((t * 50.0).round().max(0.0) as usize).min(voiced.len());
    // Frames to skip at the start of `run`: a short blip of sound and the pause after it, or 0 when there is no such pause.
    let pause = |run: &mut dyn Iterator<Item = &bool>| -> usize {
        let mut it = run.peekable();
        let mut blip = 0;
        while blip <= BLIP && it.next_if(|v| **v).is_some() {
            blip += 1;
        }
        let quiet = it.take_while(|v| !**v).count();
        if blip <= BLIP && quiet >= MIN_RUN {
            blip + quiet
        } else {
            0
        }
    };
    for w in words {
        let (a, b) = (frame(w.start), frame(w.end));
        if b <= a || voiced.is_empty() || voiced[a..b].iter().all(|v| !*v) {
            continue; // nothing audible: leave it
        }
        let lead = pause(&mut voiced[a..b].iter());
        let trail = pause(&mut voiced[a..b].iter().rev());
        if lead > 0 {
            w.start = round2(((a + lead) as f64 / 50.0).min(w.end - 0.05));
        }
        if trail > 0 && a + lead < b - trail {
            w.end = round2(((b - trail) as f64 / 50.0).max(w.start + 0.05));
        }
    }
}

impl Transcriber {
    /// `audio`: 16 kHz mono samples.
    pub fn new(
        audio: &[f32],
        cfg: WhisperConfig,
        vocab: Vocab,
        opts: SttOptions,
    ) -> Result<Transcriber, SttError> {
        let language = match &opts.language {
            Some(code) => Some(
                cfg.language_token(code)
                    .ok_or_else(|| SttError::Language(code.clone()))?,
            ),
            None => None,
        };
        let mel = LogMel::new(audio, opts.n_mels);
        let content = mel.content_frames();
        let mut t = Transcriber {
            cfg,
            vocab,
            opts,
            mel,
            content,
            seek: 0,
            start: 0,
            size: 0,
            stage: Stage::Done,
            window: Vec::new(),
            feed: Vec::new(),
            fresh: false,
            language,
            sampled: Vec::new(),
            sum_logprob: 0.0,
            no_speech_prob: 0.0,
            draft: Vec::new(),
            single_ending: false,
            segments: Vec::new(),
            last_speech: 0.0,
            voiced: voiced_frames(audio),
        };
        t.next_window();
        Ok(t)
    }

    pub fn request(&self) -> Request<'_> {
        match self.stage {
            Stage::Encode => Request::Encode { mel: &self.window },
            Stage::Sot | Stage::Sample | Stage::Align => Request::Decode {
                tokens: &self.feed,
                fresh: self.fresh,
                attention: self.stage == Stage::Align,
            },
            Stage::Done => Request::Done,
        }
    }

    /// 0..1 through the audio.
    pub fn progress(&self) -> f64 {
        if self.stage == Stage::Done || self.content == 0 {
            1.0
        } else {
            self.seek as f64 / self.content as f64
        }
    }

    /// The language spoken (detected or given), once known.
    pub fn language(&self) -> Option<&str> {
        self.language.and_then(|t| self.cfg.language_of(t))
    }

    pub fn segments(&self) -> &[Segment] {
        &self.segments
    }

    pub fn alignment_heads(&self) -> usize {
        self.cfg.alignment_heads.len()
    }

    /// The encoder ran on the current window.
    pub fn encoded(&mut self) -> Result<(), SttError> {
        if self.stage != Stage::Encode {
            return Err(SttError::Protocol("encoded() without an encode request"));
        }
        self.stage = Stage::Sot;
        self.feed = vec![self.cfg.sot];
        self.fresh = true;
        Ok(())
    }

    /// The decoder ran on the requested tokens: `logits` of the last position, `attention` when it was asked for.
    pub fn decoded(&mut self, logits: &[f32], attention: &[f32]) -> Result<(), SttError> {
        match self.stage {
            Stage::Sot => {
                let lp = log_softmax(logits);
                self.no_speech_prob = lp
                    .get(self.cfg.no_speech as usize)
                    .map_or(0.0, |v| v.exp() as f64);
                if self.language.is_none() {
                    let best = self
                        .cfg
                        .languages
                        .iter()
                        .map(|l| l.1)
                        .max_by(|a, b| logit(logits, *a).total_cmp(&logit(logits, *b)))
                        .ok_or(SttError::Protocol("the model has no languages"))?;
                    self.language = Some(best);
                }
                self.feed = vec![self.language.unwrap_or(self.cfg.sot), self.cfg.transcribe];
                self.fresh = false;
                self.stage = Stage::Sample;
                Ok(())
            }
            Stage::Sample => {
                if logits.len() <= self.cfg.timestamp_begin as usize {
                    return Err(SttError::Model(format!(
                        "the decoder returned {} logits",
                        logits.len()
                    )));
                }
                let mut l = logits.to_vec();
                apply_rules(
                    &self.cfg,
                    &mut l,
                    &Sampled {
                        tokens: &self.sampled,
                    },
                );
                let tok = argmax(&l);
                let lp = log_softmax(&l);
                if tok != self.cfg.eot {
                    self.sum_logprob += lp[tok as usize] as f64;
                }
                if tok == self.cfg.eot || self.sampled.len() + 1 >= SAMPLE_LEN {
                    if tok != self.cfg.eot {
                        self.sampled.push(tok);
                    }
                    self.finish_sampling();
                } else {
                    self.sampled.push(tok);
                    self.feed = vec![tok];
                    self.fresh = false;
                }
                Ok(())
            }
            Stage::Align => {
                self.finish_alignment(attention);
                Ok(())
            }
            _ => Err(SttError::Protocol("decoded() without a decode request")),
        }
    }

    fn offset(&self) -> f64 {
        self.start as f64 * 0.01
    }

    fn next_window(&mut self) {
        if self.seek >= self.content {
            self.stage = Stage::Done;
            self.window = Vec::new();
            return;
        }
        self.start = self.seek;
        self.size = N_FRAMES.min(self.content - self.seek);
        self.mel.window(self.seek, self.size, &mut self.window);
        self.sampled.clear();
        self.sum_logprob = 0.0;
        self.draft.clear();
        self.stage = Stage::Encode;
    }

    fn finish_sampling(&mut self) {
        let avg = self.sum_logprob / (self.sampled.len() + 1) as f64;
        if self.no_speech_prob > NO_SPEECH_THRESHOLD && avg < LOGPROB_THRESHOLD {
            self.seek += self.size;
            return self.next_window();
        }
        let tb = self.cfg.timestamp_begin;
        let toks = &self.sampled;
        let is_ts: Vec<bool> = toks.iter().map(|t| *t >= tb).collect();
        let n = toks.len();
        self.single_ending = n >= 2 && !is_ts[n - 2] && is_ts[n - 1];
        let mut slices: Vec<usize> = (1..n).filter(|&i| is_ts[i - 1] && is_ts[i]).collect();
        let offset = self.offset();
        let time = |t: u32| offset + (t - tb) as f64 * TIME_PRECISION;
        let mut draft = Vec::new();
        if !slices.is_empty() {
            if self.single_ending {
                slices.push(n);
            }
            let mut last = 0;
            for &cur in &slices {
                let s = &toks[last..cur];
                if s.len() >= 2 && s[0] >= tb && s[s.len() - 1] >= tb {
                    draft.push(self.segment(time(s[0]), time(s[s.len() - 1]), s));
                }
                last = cur;
            }
            if self.single_ending {
                self.seek += self.size;
            } else {
                let last_ts = toks[last - 1] - tb;
                self.seek += last_ts as usize * 2;
            }
        } else {
            let mut duration = self.size as f64 * 0.01;
            if let Some(&t) = toks.iter().rev().find(|t| **t >= tb) {
                if t != tb {
                    duration = (t - tb) as f64 * TIME_PRECISION;
                }
            }
            draft.push(self.segment(offset, offset + duration, toks));
            self.seek += self.size;
        }
        draft.retain(|s| s.start != s.end && !s.text.trim().is_empty());
        self.draft = draft;
        let text: Vec<u32> = self
            .draft
            .iter()
            .flat_map(|s| s.tokens.iter().copied())
            .collect();
        if self.opts.word_timestamps && !text.is_empty() && !self.cfg.alignment_heads.is_empty() {
            let mut feed = vec![
                self.cfg.sot,
                self.language.unwrap_or(self.cfg.sot),
                self.cfg.transcribe,
                self.cfg.no_timestamps,
            ];
            feed.extend(&text);
            feed.push(self.cfg.eot);
            self.feed = feed;
            self.fresh = true;
            self.stage = Stage::Align;
        } else {
            self.segments.append(&mut self.draft);
            self.advance();
        }
    }

    fn segment(&self, start: f64, end: f64, tokens: &[u32]) -> Segment {
        let text: Vec<u32> = tokens
            .iter()
            .copied()
            .filter(|t| *t < self.cfg.eot)
            .collect();
        Segment {
            start,
            end,
            text: self.vocab.decode(&text),
            tokens: text,
            words: Vec::new(),
        }
    }

    fn finish_alignment(&mut self, attention: &[f32]) {
        let text: Vec<u32> = self
            .draft
            .iter()
            .flat_map(|s| s.tokens.iter().copied())
            .collect();
        let no_spaces = self
            .language()
            .is_some_and(|l| NO_SPACE_LANGUAGES.contains(&l));
        let words = split_words(&self.vocab, &text, self.cfg.eot, no_spaces);
        let heads = self.cfg.alignment_heads.len();
        let mut timing = align_words(
            attention,
            heads,
            self.feed.len(),
            3,
            self.size,
            &text,
            words,
        );
        let offset = self.offset();
        // Clip overlong words at sentence ends (as openai-whisper).
        let mut durations: Vec<f64> = timing
            .iter()
            .map(|w| w.end - w.start)
            .filter(|d| *d > 0.0)
            .collect();
        durations.sort_by(f64::total_cmp);
        let median = if durations.is_empty() {
            0.0
        } else {
            durations[durations.len() / 2].min(0.7)
        };
        let max_d = median * 2.0;
        if !durations.is_empty() {
            const ENDS: &[&str] = &[".", "\u{3002}", "!", "\u{ff01}", "?", "\u{ff1f}"];
            for i in 1..timing.len() {
                if timing[i].end - timing[i].start > max_d {
                    if ENDS.contains(&timing[i].word.as_str()) {
                        timing[i].end = timing[i].start + max_d;
                    } else if ENDS.contains(&timing[i - 1].word.as_str()) {
                        timing[i].start = timing[i].end - max_d;
                    }
                }
            }
        }
        merge_punctuation(&mut timing);
        let mut it = timing.into_iter().peekable();
        let mut draft = std::mem::take(&mut self.draft);
        for seg in &mut draft {
            let mut saved = 0;
            let mut words: Vec<Word> = Vec::new();
            while saved < seg.tokens.len() {
                let Some(WordTiming {
                    word,
                    tokens,
                    start,
                    end,
                }) = it.next()
                else {
                    break;
                };
                if !word.is_empty() {
                    words.push(Word {
                        text: word,
                        start: round2(offset + start),
                        end: round2(offset + end),
                    });
                }
                saved += tokens.len();
            }
            if let Some(first) = words.first() {
                let (f_end, f_dur) = (first.end, first.end - first.start);
                if f_end - self.last_speech > median * 4.0
                    && (f_dur > max_d
                        || (words.len() > 1 && words[1].end - words[0].start > max_d * 2.0))
                {
                    if words.len() > 1 && words[1].end - words[1].start > max_d {
                        let boundary = (words[1].end / 2.0).max(words[1].end - max_d);
                        words[0].end = boundary;
                        words[1].start = boundary;
                    }
                    words[0].start = (words[0].end - max_d).max(0.0);
                }
                if seg.start < words[0].end && seg.start - 0.5 > words[0].start {
                    words[0].start = (words[0].end - median).min(seg.start).max(0.0);
                } else {
                    seg.start = words[0].start;
                }
                let last = words.len() - 1;
                if seg.end > words[last].start && seg.end + 0.5 < words[last].end {
                    words[last].end = (words[last].start + median).max(seg.end);
                } else {
                    seg.end = words[last].end;
                }
                self.last_speech = seg.end;
                trim_to_voice(&mut words, &self.voiced);
                seg.start = words[0].start;
                seg.end = words[words.len() - 1].end;
            }
            seg.words = words;
        }
        if !self.single_ending {
            if let Some(end) = draft
                .iter()
                .rev()
                .find_map(|s| s.words.last().map(|w| w.end))
            {
                if end > offset {
                    self.seek = (end * 100.0).round() as usize;
                }
            }
        }
        self.segments.append(&mut draft);
        self.advance();
    }

    /// Next window; a window that would not move the seek forward (a degenerate decode) is passed over whole.
    fn advance(&mut self) {
        if self.seek <= self.start {
            self.seek = self.start + self.size;
        }
        self.next_window();
    }
}

fn logit(l: &[f32], t: u32) -> f32 {
    l.get(t as usize).copied().unwrap_or(f32::NEG_INFINITY)
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

#[cfg(test)]
mod voice_tests {
    use super::{trim_to_voice, Word};

    fn word(start: f64, end: f64) -> Word {
        Word {
            text: "w".into(),
            start,
            end,
        }
    }

    /// `#` voiced, `.` quiet; 20 ms per character.
    fn frames(s: &str) -> Vec<bool> {
        s.chars().map(|c| c == '#').collect()
    }

    #[test]
    fn word_edges_leave_pauses_even_after_a_neighbours_tail() {
        // 0.0-0.2 previous word's tail, 0.2-0.6 pause, 0.6-0.8 the word, 0.8-1.0 pause.
        let voiced = frames("##########....................##########..........");
        let mut w = vec![word(0.12, 1.0)];
        trim_to_voice(&mut w, &voiced);
        assert_eq!(
            (w[0].start, w[0].end),
            (0.6, 0.8),
            "an 80 ms tail before the pause is skipped"
        );
        let mut w = vec![word(0.1, 1.0)];
        trim_to_voice(&mut w, &voiced);
        assert_eq!(
            w[0].start, 0.1,
            "100 ms of sound is part of the word, not a tail"
        );
        let mut w = vec![word(0.62, 0.78)];
        trim_to_voice(&mut w, &voiced);
        assert_eq!(
            (w[0].start, w[0].end),
            (0.62, 0.78),
            "a word inside speech is left alone"
        );
    }
}
