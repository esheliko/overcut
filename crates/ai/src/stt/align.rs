//! Word timings (as openai-whisper's `find_alignment`): the decoder's cross-attention on the alignment heads, normalised per head,
//! median-filtered over time, averaged, then a dynamic-time-warping path from tokens to 20 ms audio frames. Words are tokens grouped
//! at spaces (or per character for scripts without spaces), punctuation merged into its word.

use super::vocab::Vocab;

/// Attention frames per second (the encoder halves the 100 mel frames per second).
pub const FRAMES_PER_SECOND: f64 = 50.0;
const MEDFILT: usize = 7;

/// One aligned word, seconds from the window start.
#[derive(Clone, Debug, PartialEq)]
pub struct WordTiming {
    pub word: String,
    pub tokens: Vec<u32>,
    pub start: f64,
    pub end: f64,
}

/// Lowest-cost monotonic path through `x` (`rows * cols`, row-major): the (row, col) pairs in order.
pub fn dtw(x: &[f32], rows: usize, cols: usize) -> Vec<(usize, usize)> {
    let w = cols + 1;
    let mut cost = vec![f32::INFINITY; (rows + 1) * w];
    let mut trace = vec![0u8; (rows + 1) * w];
    cost[0] = 0.0;
    for j in 1..=cols {
        for i in 1..=rows {
            let c0 = cost[(i - 1) * w + j - 1];
            let c1 = cost[(i - 1) * w + j];
            let c2 = cost[i * w + j - 1];
            let (c, t) = if c0 < c1 && c0 < c2 {
                (c0, 0)
            } else if c1 < c0 && c1 < c2 {
                (c1, 1)
            } else {
                (c2, 2)
            };
            cost[i * w + j] = x[(i - 1) * cols + j - 1] + c;
            trace[i * w + j] = t;
        }
    }
    let (mut i, mut j) = (rows, cols);
    trace[..=cols].fill(2);
    for ii in 0..=rows {
        trace[ii * w] = 1;
    }
    let mut path = Vec::with_capacity(rows + cols);
    while i > 0 || j > 0 {
        path.push((i.saturating_sub(1), j.saturating_sub(1)));
        match trace[i * w + j] {
            0 => {
                i -= 1;
                j -= 1;
            }
            1 => i -= 1,
            _ => j -= 1,
        }
    }
    path.reverse();
    path
}

/// Median over a window of 7 along each row (reflect-padded at the ends).
pub fn median_filter(x: &mut [f32], rows: usize, cols: usize) {
    if cols <= MEDFILT / 2 {
        return;
    }
    let half = MEDFILT / 2;
    let mut row = vec![0f32; cols];
    let mut win = [0f32; MEDFILT];
    for r in 0..rows {
        row.copy_from_slice(&x[r * cols..(r + 1) * cols]);
        for c in 0..cols {
            for (k, v) in win.iter_mut().enumerate() {
                let p = c as isize + k as isize - half as isize;
                let p = if p < 0 {
                    -p
                } else if p >= cols as isize {
                    2 * (cols as isize - 1) - p
                } else {
                    p
                };
                *v = row[p.clamp(0, cols as isize - 1) as usize];
            }
            win.sort_by(f32::total_cmp);
            x[r * cols + c] = win[half];
        }
    }
}

/// Splits tokens into words: at a leading space, a punctuation token or a special token; per character run for `cjk` languages.
pub fn split_words(
    vocab: &Vocab,
    tokens: &[u32],
    eot: u32,
    no_spaces: bool,
) -> Vec<(String, Vec<u32>)> {
    // First group tokens into whole UTF-8 pieces (a character may span tokens).
    let mut pieces: Vec<(String, Vec<u32>)> = Vec::new();
    let mut cur: Vec<u32> = Vec::new();
    for &t in tokens {
        cur.push(t);
        let bytes = vocab.bytes_of(&cur);
        if t >= eot || std::str::from_utf8(&bytes).is_ok() {
            pieces.push((
                String::from_utf8_lossy(&bytes).into_owned(),
                std::mem::take(&mut cur),
            ));
        }
    }
    if !cur.is_empty() {
        pieces.push((vocab.decode(&cur), cur));
    }
    if no_spaces {
        return pieces;
    }
    let mut words: Vec<(String, Vec<u32>)> = Vec::new();
    for (piece, toks) in pieces {
        let special = toks[0] >= eot;
        let with_space = piece.starts_with(' ');
        let trimmed = piece.trim();
        let punct = !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_punctuation());
        match words.last_mut() {
            Some(last) if !(special || with_space || punct) => {
                last.0.push_str(&piece);
                last.1.extend(toks);
            }
            _ => words.push((piece, toks)),
        }
    }
    words
}

const PREPENDED: &str = "\"'\u{201c}\u{bf}([{-";
const APPENDED: &str = "\"'.\u{3002},\u{ff0c}!\u{ff01}?\u{ff1f}:\u{ff1a}\u{201d})]}\u{3001}";

/// Opening punctuation joins the next word, closing punctuation the previous one (their times are kept, the merged-away entry is
/// emptied).
pub fn merge_punctuation(words: &mut [WordTiming]) {
    if words.len() < 2 {
        return;
    }
    let (mut i, mut j) = (words.len() as isize - 2, words.len() - 1);
    while i >= 0 {
        let iu = i as usize;
        if words[iu].word.starts_with(' ') && PREPENDED.contains(words[iu].word.trim()) {
            let prev = std::mem::take(&mut words[iu].word);
            let ptoks = std::mem::take(&mut words[iu].tokens);
            words[j].word = prev + &words[j].word;
            let mut t = ptoks;
            t.extend(&words[j].tokens);
            words[j].tokens = t;
        } else {
            j = iu;
        }
        i -= 1;
    }
    let (mut i, mut j) = (0, 1);
    while j < words.len() {
        if !words[i].word.ends_with(' ') && APPENDED.contains(words[j].word.as_str()) {
            let w = std::mem::take(&mut words[j].word);
            let t = std::mem::take(&mut words[j].tokens);
            words[i].word.push_str(&w);
            words[i].tokens.extend(t);
        } else {
            i = j;
        }
        j += 1;
    }
}

/// Word times for `text_tokens` from the alignment-head attention of the pass over `[sot.., no_timestamps, text.., eot]`.
/// `attn` is `heads * n_tokens * 1500`; `prompt` = tokens before no_timestamps; `frames` = mel frames in the window (<= 3000).
pub fn align_words(
    attn: &[f32],
    heads: usize,
    n_tokens: usize,
    prompt: usize,
    frames: usize,
    text_tokens: &[u32],
    words: Vec<(String, Vec<u32>)>,
) -> Vec<WordTiming> {
    let full = attn.len().checked_div(heads * n_tokens).unwrap_or(0);
    let cols = (frames / 2).min(full);
    if text_tokens.is_empty() || cols == 0 || words.is_empty() {
        return Vec::new();
    }
    // Normalise each head over tokens (per frame), filter over time, average the heads.
    let mut mean = vec![0f32; n_tokens * cols];
    let mut w = vec![0f32; n_tokens * cols];
    for h in 0..heads {
        for t in 0..n_tokens {
            let src = &attn[(h * n_tokens + t) * full..(h * n_tokens + t) * full + cols];
            w[t * cols..(t + 1) * cols].copy_from_slice(src);
        }
        for c in 0..cols {
            let m = (0..n_tokens).map(|t| w[t * cols + c]).sum::<f32>() / n_tokens as f32;
            let var = (0..n_tokens)
                .map(|t| (w[t * cols + c] - m).powi(2))
                .sum::<f32>()
                / n_tokens as f32;
            let sd = var.sqrt().max(1e-8);
            for t in 0..n_tokens {
                w[t * cols + c] = (w[t * cols + c] - m) / sd;
            }
        }
        median_filter(&mut w, n_tokens, cols);
        for (a, b) in mean.iter_mut().zip(&w) {
            *a += b / heads as f32;
        }
    }
    // Rows: no_timestamps + text tokens (sot sequence and eot dropped).
    let rows = text_tokens.len() + 1;
    let start = prompt;
    let matrix: Vec<f32> = mean[start * cols..(start + rows) * cols]
        .iter()
        .map(|v| -v)
        .collect();
    let path = dtw(&matrix, rows, cols);
    let mut jump_times = Vec::with_capacity(rows);
    let mut last_row = usize::MAX;
    for (r, c) in path {
        if r != last_row {
            jump_times.push(c as f64 / FRAMES_PER_SECOND);
            last_row = r;
        }
    }
    let mut out = Vec::new();
    let mut boundary = 0usize;
    for (word, toks) in words {
        let end_b = boundary + toks.len();
        let (Some(&s), Some(&e)) = (
            jump_times.get(boundary),
            jump_times.get(end_b.min(jump_times.len() - 1)),
        ) else {
            break;
        };
        out.push(WordTiming {
            word,
            tokens: toks,
            start: s,
            end: e.max(s),
        });
        boundary = end_b;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dtw_follows_the_cheap_diagonal() {
        // 3 rows x 6 cols, cheap cells along a staircase: row 0 cols 0-1, row 1 cols 2-3, row 2 cols 4-5.
        let mut x = vec![1.0f32; 18];
        for (r, c) in [(0, 0), (0, 1), (1, 2), (1, 3), (2, 4), (2, 5)] {
            x[r * 6 + c] = -1.0;
        }
        let p = dtw(&x, 3, 6);
        assert_eq!(p, vec![(0, 0), (0, 1), (1, 2), (1, 3), (2, 4), (2, 5)]);
    }

    #[test]
    fn median_drops_a_spike() {
        let mut x = vec![0.0, 0.0, 0.0, 9.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0];
        median_filter(&mut x, 1, 10);
        assert_eq!(&x[..6], &[0.0; 6]);
    }

    #[test]
    fn words_split_at_spaces_and_keep_hebrew_whole() {
        let v = Vocab::from_words(&[" Hello", ",", " wor", "ld", " של", "ום", "!", "eot"]);
        let w = split_words(&v, &[0, 1, 2, 3, 4, 5, 6, 7], 7, false);
        let words: Vec<&str> = w.iter().map(|x| x.0.as_str()).collect();
        assert_eq!(words, vec![" Hello", ",", " world", " שלום", "!", "eot"]);
        let mut t: Vec<WordTiming> = w
            .into_iter()
            .take(5)
            .enumerate()
            .map(|(i, (word, tokens))| WordTiming {
                word,
                tokens,
                start: i as f64,
                end: i as f64 + 1.0,
            })
            .collect();
        merge_punctuation(&mut t);
        let merged: Vec<&str> = t
            .iter()
            .map(|x| x.word.as_str())
            .filter(|w| !w.is_empty())
            .collect();
        assert_eq!(merged, vec![" Hello,", " world", " שלום!"]);
        assert_eq!(t[0].tokens, vec![0, 1]);
    }

    #[test]
    fn a_character_split_across_tokens_stays_one_piece() {
        // "ש" is D7 A9: one token per byte.
        let v = Vocab::from_json(r#"{"×":0,"©":1,"Ġx":2}"#).unwrap();
        let w = split_words(&v, &[0, 1, 2], 99, true);
        assert_eq!(
            w.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(),
            vec!["ש", " x"]
        );
    }

    #[test]
    fn alignment_on_a_fixture_attention_matrix() {
        // 2 heads; tokens: sot, lang, task, no_ts, w1a, w1b, w2, eot (8). 3000 mel frames -> 1500 cols, but only the first 60 matter.
        let n = 8;
        let full = 1500;
        let mut attn = vec![0f32; 2 * n * full];
        // A row predicts the next token: no_ts -> "one" at frames 10-19, "one" -> "s" 20-29, "s" -> " two" 30-49, " two" -> eot 50-59.
        let spans = [(3, 10, 20), (4, 20, 30), (5, 30, 50), (6, 50, 60)];
        for h in 0..2 {
            for &(t, a, b) in &spans {
                for c in a..b {
                    attn[(h * n + t) * full + c] = 1.0;
                }
            }
        }
        let v = Vocab::from_words(&[" one", "s", " two"]);
        let text = [0, 1, 2];
        let words = split_words(&v, &text, 99, false);
        let out = align_words(&attn, 2, n, 3, 240, &text, words);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].word, " ones");
        // The path starts at the window start (the transcriber's heuristics move a long first word later).
        assert_eq!(out[0].start, 0.0);
        assert!((out[0].end - 0.6).abs() < 0.05, "{:?}", out[0]);
        assert!(
            (out[1].start - 0.6).abs() < 0.05 && (out[1].end - 1.0).abs() < 0.05,
            "{:?}",
            out[1]
        );
    }
}
