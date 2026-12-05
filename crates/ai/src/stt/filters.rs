//! Greedy decoding with OpenAI's logit rules: suppressed tokens, no blank first token, and the timestamp rules (timestamps come in
//! pairs, never go backwards, the first one is at most 1 s in, and a timestamp wins when its total probability beats every text token).

use super::vocab::WhisperConfig;

/// What one window has sampled so far (the prompt excluded).
pub struct Sampled<'a> {
    pub tokens: &'a [u32],
}

/// Applies every rule to `logits` (vocabulary-sized) in place.
pub fn apply_rules(cfg: &WhisperConfig, logits: &mut [f32], s: &Sampled) {
    let neg = f32::NEG_INFINITY;
    let kill = |logits: &mut [f32], t: u32| {
        if let Some(v) = logits.get_mut(t as usize) {
            *v = neg;
        }
    };
    if s.tokens.is_empty() {
        for &t in &cfg.begin_suppress {
            kill(logits, t);
        }
    }
    for &t in cfg.suppress.iter().chain(&[
        cfg.transcribe,
        cfg.translate,
        cfg.sot,
        cfg.sot_prev,
        cfg.sot_lm,
        cfg.no_speech,
        cfg.no_timestamps,
    ]) {
        kill(logits, t);
    }
    let tb = cfg.timestamp_begin as usize;
    let eot = cfg.eot as usize;
    if logits.len() <= tb {
        return;
    }
    let seq = s.tokens;
    let is_ts = |t: u32| t as usize >= tb;
    let last_ts = seq.last().is_some_and(|t| is_ts(*t));
    let penultimate_ts = seq.len() < 2 || is_ts(seq[seq.len() - 2]);
    if last_ts {
        if penultimate_ts {
            logits[tb..].fill(neg);
        } else {
            logits[..eot].fill(neg);
        }
    }
    if let Some(&last) = seq.iter().rev().find(|t| is_ts(**t)) {
        let floor = if last_ts && !penultimate_ts {
            last
        } else {
            last + 1
        } as usize;
        let top = floor.min(logits.len());
        logits[tb..top].fill(neg);
    }
    if seq.is_empty() {
        logits[..tb].fill(neg);
        let last_allowed = tb + cfg.max_initial_timestamp_index as usize;
        if last_allowed + 1 < logits.len() {
            logits[last_allowed + 1..].fill(neg);
        }
    }
    let lp = log_softmax(logits);
    let ts_lp = log_sum_exp(&lp[tb..]);
    let text_max = lp[..tb].iter().copied().fold(f32::NEG_INFINITY, f32::max);
    if ts_lp > text_max {
        logits[..tb].fill(neg);
    }
}

pub fn log_softmax(x: &[f32]) -> Vec<f32> {
    let lse = log_sum_exp(x);
    x.iter().map(|v| v - lse).collect()
}

pub fn log_sum_exp(x: &[f32]) -> f32 {
    let m = x.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    if m == f32::NEG_INFINITY {
        return m;
    }
    m + x.iter().map(|v| (v - m).exp()).sum::<f32>().ln()
}

/// The highest logit's token (the first on a tie).
pub fn argmax(x: &[f32]) -> u32 {
    let mut best = 0;
    for (i, v) in x.iter().enumerate() {
        if *v > x[best] {
            best = i;
        }
    }
    best as u32
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A small vocabulary: text tokens 0..10, eot 10, sot 11, langs 12/13, translate 14, transcribe 15, sot_lm 16, sot_prev 17,
    /// no_speech 18, no_timestamps 19, timestamps from 20 (`<|0.00|>`) to 20 + 1500.
    pub fn cfg() -> WhisperConfig {
        WhisperConfig {
            sot: 11,
            eot: 10,
            transcribe: 15,
            translate: 14,
            no_timestamps: 19,
            timestamp_begin: 20,
            no_speech: 18,
            sot_prev: 17,
            sot_lm: 16,
            languages: vec![("en".into(), 12), ("he".into(), 13)],
            suppress: vec![9],
            begin_suppress: vec![0, 10],
            alignment_heads: vec![(0, 0), (0, 1)],
            max_initial_timestamp_index: 50,
        }
    }
    pub const VOCAB: usize = 20 + 1501;

    fn flat() -> Vec<f32> {
        vec![0.0; VOCAB]
    }

    #[test]
    fn the_first_token_is_a_timestamp_within_a_second() {
        let c = cfg();
        let mut l = flat();
        l[3] = 50.0;
        l[20 + 400] = 60.0;
        apply_rules(&c, &mut l, &Sampled { tokens: &[] });
        assert!(l[..20].iter().all(|v| v.is_infinite()));
        assert!(l[20 + 51].is_infinite() && l[20 + 50].is_finite());
        assert!(argmax(&l) >= 20 && argmax(&l) <= 70);
    }

    #[test]
    fn timestamps_pair_up_and_never_go_back() {
        let c = cfg();
        // after <|0.00|> hello: a timestamp may close, but not before 0.00 + ...; text still possible
        let mut l = flat();
        l[20 + 10] = 1.0;
        apply_rules(
            &c,
            &mut l,
            &Sampled {
                tokens: &[20 + 5, 3],
            },
        );
        assert!(l[20 + 4].is_infinite() && l[20 + 5].is_infinite() && l[20 + 6].is_finite());
        // after "text <|1.0|>": must be another timestamp or eot, not text (here the timestamps' mass also beats eot)
        let mut l = flat();
        apply_rules(
            &c,
            &mut l,
            &Sampled {
                tokens: &[20, 3, 70],
            },
        );
        assert!(l[..10].iter().all(|v| v.is_infinite()));
        assert!(l[70].is_finite() && l[69].is_infinite());
        // after a pair: text only (no timestamp)
        let mut l = flat();
        apply_rules(
            &c,
            &mut l,
            &Sampled {
                tokens: &[20, 3, 70, 70],
            },
        );
        assert!(l[20..].iter().all(|v| v.is_infinite()) && l[3].is_finite());
        // suppressed and special tokens never come out
        assert!(l[9].is_infinite() && l[11].is_infinite() && l[19].is_infinite());
    }

    #[test]
    fn timestamps_win_when_their_mass_beats_every_word() {
        let c = cfg();
        let mut l = flat();
        l[3] = 5.0;
        for v in &mut l[20..] {
            *v = 1.0; // 1501 timestamps at e^1 each outweigh e^5
        }
        apply_rules(&c, &mut l, &Sampled { tokens: &[20, 4] });
        assert!(l[3].is_infinite());
    }
}
