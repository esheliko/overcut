//! Segments -> subtitle cues: short enough to read (at most two lines of 42 characters, 7 s), broken at word boundaries, preferring
//! sentence ends and pauses; never overlapping; times to the millisecond in ticks; each cue's words timed from the cue's start, and
//! spelling the cue's text exactly when joined (what the karaoke highlight checks).

use super::transcribe::{Segment, Word, NO_SPACE_LANGUAGES};
use app_model::time::TICKS_PER_SECOND;
use app_model::{Time, WordTime};
use serde::Serialize;

pub const MAX_CHARS: usize = 84;
pub const MAX_SECONDS: f64 = 7.0;
/// A pause at least this long starts a new cue.
pub const PAUSE_SECONDS: f64 = 0.6;
/// Shorter cues are held on screen up to this long (when the next one leaves room).
pub const MIN_SECONDS: f64 = 0.8;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CaptionCue {
    pub start: Time,
    pub end: Time,
    pub text: String,
    pub words: Vec<WordTime>,
}

fn ticks(seconds: f64) -> i64 {
    (seconds.max(0.0) * 1000.0).round() as i64 * (TICKS_PER_SECOND / 1000)
}

/// Builds the cues of a transcript. `language` decides whether words are joined by their own spaces or are characters.
pub fn build_cues(segments: &[Segment], language: Option<&str>) -> Vec<CaptionCue> {
    let max_chars = if language.is_some_and(|l| NO_SPACE_LANGUAGES.contains(&l)) {
        MAX_CHARS / 2
    } else {
        MAX_CHARS
    };
    let mut groups: Vec<Vec<Word>> = Vec::new();
    for seg in segments {
        let words = if seg.words.is_empty() {
            spread(seg)
        } else {
            seg.words.clone()
        };
        let mut cur: Vec<Word> = Vec::new();
        let mut chars = 0;
        for w in words {
            let n = w.text.chars().count();
            let full = !cur.is_empty()
                && (chars + n > max_chars
                    || w.end - cur[0].start > MAX_SECONDS
                    || w.start - cur.last().map_or(w.start, |p| p.end) >= PAUSE_SECONDS
                    || chars >= max_chars / 2
                        && ends_sentence(cur.last().map_or("", |p| p.text.as_str())));
            if full {
                groups.push(std::mem::take(&mut cur));
                chars = 0;
            }
            chars += n;
            cur.push(w);
        }
        if !cur.is_empty() {
            groups.push(cur);
        }
    }
    let mut cues: Vec<CaptionCue> = Vec::new();
    for (i, g) in groups.iter().enumerate() {
        let text: String = g.iter().map(|w| w.text.as_str()).collect();
        let lead = text.len() - text.trim_start().len();
        let text = text.trim().to_string();
        if text.is_empty() {
            continue;
        }
        let prev_end = cues.last().map_or(0, |c| c.end.ticks());
        let start = ticks(g[0].start).max(prev_end);
        let mut end = ticks(g[g.len() - 1].end).max(start + ticks(0.001));
        let room = groups.get(i + 1).map_or(i64::MAX, |n| ticks(n[0].start));
        if end - start < ticks(MIN_SECONDS) {
            end = (start + ticks(MIN_SECONDS)).min(room).max(end);
        }
        let duration = end - start;
        let mut words = Vec::with_capacity(g.len());
        let mut skip = lead;
        let mut prev = 0;
        for w in g {
            let mut t = w.text.as_str();
            if skip > 0 {
                let cut = t.len() - t.trim_start().len();
                t = &t[cut.min(skip)..];
                skip = skip.saturating_sub(cut);
            }
            let ws = (ticks(w.start) - start).clamp(prev, duration);
            let we = (ticks(w.end) - start).clamp(ws, duration);
            prev = ws;
            words.push(WordTime {
                text: t.to_string(),
                start: Time::from_ticks(ws),
                end: Time::from_ticks(we),
            });
        }
        // Trailing spaces were trimmed from the text: trim them from the last word too.
        if let Some(last) = words.last_mut() {
            last.text = last.text.trim_end().to_string();
        }
        words.retain(|w| !w.text.is_empty());
        cues.push(CaptionCue {
            start: Time::from_ticks(start),
            end: Time::from_ticks(end),
            text,
            words,
        });
    }
    cues
}

fn ends_sentence(w: &str) -> bool {
    w.trim_end()
        .ends_with(['.', '!', '?', '\u{3002}', '\u{ff01}', '\u{ff1f}'])
}

/// A segment without word timings: its words share its time in proportion to their length.
fn spread(seg: &Segment) -> Vec<Word> {
    let parts: Vec<String> = seg.text.split_inclusive(' ').map(str::to_string).collect();
    let total: usize = parts
        .iter()
        .map(|p| p.chars().count())
        .sum::<usize>()
        .max(1);
    let span = (seg.end - seg.start).max(0.0);
    let mut at = seg.start;
    parts
        .into_iter()
        .map(|p| {
            let d = span * p.chars().count() as f64 / total as f64;
            let w = Word {
                text: p,
                start: at,
                end: at + d,
            };
            at += d;
            w
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(text: &str, start: f64, end: f64) -> Word {
        Word {
            text: text.into(),
            start,
            end,
        }
    }
    fn seg(words: Vec<Word>) -> Segment {
        Segment {
            start: words[0].start,
            end: words[words.len() - 1].end,
            text: words.iter().map(|w| w.text.as_str()).collect(),
            tokens: vec![],
            words,
        }
    }

    #[test]
    fn words_spell_the_cue_and_are_timed_from_its_start() {
        let cues = build_cues(
            &[seg(vec![
                w(" And", 0.3, 0.5),
                w(" so,", 0.5, 0.9),
                w(" שלום.", 1.0, 1.6),
            ])],
            Some("en"),
        );
        assert_eq!(cues.len(), 1);
        let c = &cues[0];
        assert_eq!(c.text, "And so, שלום.");
        assert_eq!(
            c.words.iter().map(|w| w.text.as_str()).collect::<String>(),
            c.text
        );
        assert_eq!(c.start.ticks(), 300 * 705_600);
        assert_eq!(c.words[0].start.ticks(), 0);
        assert_eq!(c.words[2].start.ticks(), 700 * 705_600);
        assert_eq!(c.end.ticks(), 1600 * 705_600);
    }

    #[test]
    fn long_speech_breaks_at_limits_pauses_and_sentences() {
        let mut words = Vec::new();
        for i in 0..40 {
            words.push(w(" word", i as f64 * 0.3, i as f64 * 0.3 + 0.25));
        }
        let cues = build_cues(&[seg(words)], Some("en"));
        assert!(cues.len() >= 3);
        assert!(cues.iter().all(|c| c.text.chars().count() <= MAX_CHARS));
        assert!(cues.iter().all(|c| (c.end.ticks() - c.start.ticks()) as f64
            / TICKS_PER_SECOND as f64
            <= MAX_SECONDS + 0.01));
        assert!(cues.windows(2).all(|p| p[0].end <= p[1].start));
        let paused = build_cues(
            &[seg(vec![w(" a", 0.0, 0.5), w(" b", 2.0, 2.5)])],
            Some("en"),
        );
        assert_eq!(paused.len(), 2);
        let sentences = build_cues(
            &[seg(vec![
                w(" This is a long first sentence that ends here.", 0.0, 2.0),
                w(" Next", 2.1, 2.4),
            ])],
            Some("en"),
        );
        assert_eq!(sentences.len(), 2);
    }

    #[test]
    fn short_cues_hold_without_overlapping_and_segments_without_words_spread() {
        let cues = build_cues(
            &[
                seg(vec![w(" Hi", 0.0, 0.1)]),
                seg(vec![w(" there", 0.5, 0.9)]),
            ],
            Some("en"),
        );
        assert_eq!(cues[0].end, cues[1].start);
        let plain = Segment {
            start: 1.0,
            end: 3.0,
            text: " שלום עולם".into(),
            tokens: vec![],
            words: vec![],
        };
        let c = build_cues(&[plain], Some("he"));
        assert_eq!(c[0].text, "שלום עולם");
        assert_eq!(c[0].words.len(), 2);
        assert_eq!(
            c[0].words
                .iter()
                .map(|w| w.text.as_str())
                .collect::<String>(),
            c[0].text
        );
    }
}
