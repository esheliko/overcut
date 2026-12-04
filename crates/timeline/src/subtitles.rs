//! Subtitle files (M3 T1-05 TX-04, T2-06 EX-07, `docs/features/subtitles.md`): SubRip (`.srt`) and WebVTT (`.vtt`) to cues and back.
//!
//! A cue is a time range in ticks and its words. Reading is forgiving where players are (a BOM, CRLF, missing SRT numbers, VTT cue ids,
//! settings, `NOTE`/`STYLE`/`REGION` blocks, `<i>`-style tags are dropped) and strict where a guess would put words at the wrong time: a
//! time line that does not parse, or ends before it starts, is an error that names its line. Files hold milliseconds; a tick time is
//! written rounded to the nearest millisecond, so a parsed file writes back exactly.

use app_model::{Time, TICKS_PER_SECOND};
use serde::{Deserialize, Serialize};

const TICKS_PER_MS: i64 = TICKS_PER_SECOND / 1000;
/// Longest subtitle file read (a feature film is ~100 KB).
pub const MAX_SUBTITLE_BYTES: usize = 8 * 1024 * 1024;
/// Most cues a file may hold.
pub const MAX_CUES: usize = 20_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubtitleFormat {
    Srt,
    Vtt,
}

impl SubtitleFormat {
    /// From a file name's extension (`.srt`, `.vtt`, any case).
    pub fn from_name(name: &str) -> Option<SubtitleFormat> {
        let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
        match ext.as_str() {
            "srt" => Some(SubtitleFormat::Srt),
            "vtt" => Some(SubtitleFormat::Vtt),
            _ => None,
        }
    }
}

/// One subtitle: shown from `start` until just before `end`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cue {
    pub start: Time,
    pub end: Time,
    /// The words; `\n` between lines.
    pub text: String,
}

/// Why a file could not be read. `line` is 1-based (0 = the file as a whole).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubtitleError {
    pub line: usize,
    pub message: String,
}

impl SubtitleError {
    fn at(line: usize, message: impl Into<String>) -> SubtitleError {
        SubtitleError {
            line,
            message: message.into(),
        }
    }
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
}

impl std::fmt::Display for SubtitleError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.line == 0 {
            write!(f, "{}", self.message)
        } else {
            write!(f, "line {}: {}", self.line, self.message)
        }
    }
}

/// `HH:MM:SS,mmm` (SRT) or `[HH:]MM:SS.mmm` (VTT; SRT files with `.` are read too) -> ticks.
fn parse_time(s: &str) -> Option<Time> {
    let (hms, ms) = s.split_once([',', '.'])?;
    if ms.len() != 3 || !ms.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let parts: Vec<&str> = hms.split(':').collect();
    let num = |p: &str, max: Option<i64>| -> Option<i64> {
        if p.is_empty() || p.len() > 6 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let v: i64 = p.parse().ok()?;
        max.is_none_or(|m| v <= m).then_some(v)
    };
    let (h, m, sec) = match parts.as_slice() {
        [h, m, s] => (num(h, None)?, num(m, Some(59))?, num(s, Some(59))?),
        [m, s] => (0, num(m, Some(59))?, num(s, Some(59))?),
        _ => return None,
    };
    let ms_total = ((h * 60 + m) * 60 + sec) * 1000 + num(ms, None)?;
    ms_total.checked_mul(TICKS_PER_MS).map(Time::from_ticks)
}

/// `start --> end [settings]`.
fn parse_timing(line: &str, n: usize) -> Result<(Time, Time), SubtitleError> {
    let bad = || {
        SubtitleError::at(
            n,
            format!(
                "expected a time range like 00:00:01,000 --> 00:00:02,500, found \"{}\"",
                line.trim()
            ),
        )
    };
    let (a, b) = line.split_once("-->").ok_or_else(bad)?;
    let end_str = b.split_whitespace().next().ok_or_else(bad)?;
    let start = parse_time(a.trim()).ok_or_else(bad)?;
    let end = parse_time(end_str).ok_or_else(bad)?;
    if end <= start {
        return Err(SubtitleError::at(n, "the cue ends before it starts"));
    }
    Ok((start, end))
}

/// Drops `<...>` tags and `{\...}` overrides and decodes the entities WebVTT uses.
fn clean_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '<' => {
                // A tag runs to the next '>' on the line; a lone '<' is kept.
                let rest: String = chars.clone().collect();
                if let Some(end) = rest.find('>') {
                    for _ in 0..rest[..=end].chars().count() {
                        chars.next();
                    }
                } else {
                    out.push(ch);
                }
            }
            '{' if chars.peek() == Some(&'\\') => {
                let rest: String = chars.clone().collect();
                if let Some(end) = rest.find('}') {
                    for _ in 0..rest[..=end].chars().count() {
                        chars.next();
                    }
                } else {
                    out.push(ch);
                }
            }
            '&' => {
                let rest: String = chars.clone().take(8).collect();
                let entity = [
                    ("amp;", '&'),
                    ("lt;", '<'),
                    ("gt;", '>'),
                    ("nbsp;", '\u{a0}'),
                    ("lrm;", '\u{200e}'),
                    ("rlm;", '\u{200f}'),
                ]
                .into_iter()
                .find(|(name, _)| rest.starts_with(name));
                if let Some((name, c)) = entity {
                    for _ in 0..name.len() {
                        chars.next();
                    }
                    out.push(c);
                } else {
                    out.push(ch);
                }
            }
            _ => out.push(ch),
        }
    }
    out
}

/// Reads a subtitle file. `format` picks the dialect; a file that starts with `WEBVTT` is read as VTT whatever its name says.
pub fn parse(src: &str, format: SubtitleFormat) -> Result<Vec<Cue>, SubtitleError> {
    if src.len() > MAX_SUBTITLE_BYTES {
        return Err(SubtitleError::at(0, "the file is larger than 8 MB"));
    }
    let src = src.strip_prefix('\u{feff}').unwrap_or(src);
    let lines: Vec<&str> = src
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    let vtt = lines.first().is_some_and(|l| l.starts_with("WEBVTT"));
    if format == SubtitleFormat::Vtt && !vtt {
        return Err(SubtitleError::at(1, "a WebVTT file must start with WEBVTT"));
    }
    let mut cues = Vec::new();
    let mut i = 0;
    if vtt {
        // The header runs to the first blank line.
        while i < lines.len() && !lines[i].trim().is_empty() {
            i += 1;
        }
    }
    while i < lines.len() {
        if lines[i].trim().is_empty() {
            i += 1;
            continue;
        }
        // One block: lines up to the next blank line.
        let first = i;
        let mut end = i;
        while end < lines.len() && !lines[end].trim().is_empty() {
            end += 1;
        }
        let block = &lines[first..end];
        i = end;
        if vtt {
            let head = block[0].trim_start();
            if !block[0].contains("-->")
                && (head.starts_with("NOTE")
                    || head.starts_with("STYLE")
                    || head.starts_with("REGION"))
            {
                continue;
            }
        }
        // The time line is the first line with "-->" in the first two (an SRT number or a VTT cue id may come before it).
        let numbered = !vtt && block.len() > 1 && block[0].trim().parse::<u64>().is_ok();
        let found = block.iter().take(2).position(|l| l.contains("-->"));
        let Some(k) = found.or(numbered.then_some(1)) else {
            let what = if vtt {
                "expected a cue: an optional id, then a time range like 00:01.000 --> 00:02.500"
            } else {
                "expected a cue: a number, then a time range like 00:00:01,000 --> 00:00:02,500"
            };
            return Err(SubtitleError::at(
                first + 1,
                format!("{what}, found \"{}\"", block[0].trim()),
            ));
        };
        if !vtt && k == 1 && block[0].trim().parse::<u64>().is_err() {
            return Err(SubtitleError::at(
                first + 1,
                format!("expected a cue number, found \"{}\"", block[0].trim()),
            ));
        }
        let (start, stop) = parse_timing(block[k], first + k + 1)?;
        let text = block[k + 1..]
            .iter()
            .map(|l| clean_text(l))
            .collect::<Vec<_>>()
            .join("\n");
        if cues.len() >= MAX_CUES {
            return Err(SubtitleError::at(
                first + 1,
                "the file has more than 20000 cues",
            ));
        }
        cues.push(Cue {
            start,
            end: stop,
            text,
        });
    }
    if cues.is_empty() {
        return Err(SubtitleError::at(0, "the file has no subtitles"));
    }
    Ok(cues)
}

/// Ticks -> whole milliseconds, rounded to the nearest (ties away from zero); negative times are written as 0.
fn ms_of(t: Time) -> i64 {
    let v = t.ticks().max(0);
    (v + TICKS_PER_MS / 2) / TICKS_PER_MS
}

fn fmt_time(t: Time, sep: char) -> String {
    let ms = ms_of(t);
    let (h, rest) = (ms / 3_600_000, ms % 3_600_000);
    let (m, rest) = (rest / 60_000, rest % 60_000);
    let (s, ms) = (rest / 1000, rest % 1000);
    format!("{h:02}:{m:02}:{s:02}{sep}{ms:03}")
}

/// Writes cues as a file. Blank lines inside a cue are dropped (they would end it); VTT escapes `&`, `<` and `>`. Cues shorter than a
/// millisecond after rounding are skipped. Line ends are `\n`.
pub fn write(cues: &[Cue], format: SubtitleFormat) -> String {
    let mut out = String::new();
    if format == SubtitleFormat::Vtt {
        out.push_str("WEBVTT\n\n");
    }
    let mut n = 0;
    for c in cues {
        if ms_of(c.end) <= ms_of(c.start) {
            continue;
        }
        n += 1;
        let lines = c
            .text
            .split('\n')
            .map(|l| l.trim_end_matches('\r'))
            .filter(|l| !l.trim().is_empty());
        match format {
            SubtitleFormat::Srt => {
                out.push_str(&format!(
                    "{n}\n{} --> {}\n",
                    fmt_time(c.start, ','),
                    fmt_time(c.end, ',')
                ));
                for l in lines {
                    out.push_str(l);
                    out.push('\n');
                }
            }
            SubtitleFormat::Vtt => {
                out.push_str(&format!(
                    "{} --> {}\n",
                    fmt_time(c.start, '.'),
                    fmt_time(c.end, '.')
                ));
                for l in lines {
                    let esc = l
                        .replace('&', "&amp;")
                        .replace('<', "&lt;")
                        .replace('>', "&gt;");
                    out.push_str(&esc);
                    out.push('\n');
                }
            }
        }
        out.push('\n');
    }
    out
}

/// JSON entry for the bindings: `src` + file name -> `[Cue]` JSON, or the `SubtitleError` JSON.
pub fn parse_json(src: &str, name: &str) -> Result<String, String> {
    let format = SubtitleFormat::from_name(name).unwrap_or(SubtitleFormat::Srt);
    let cues = parse(src, format).map_err(|e| e.to_json())?;
    serde_json::to_string(&cues).map_err(|e| e.to_string())
}

/// JSON entry for the bindings: `[Cue]` JSON + `"srt"` / `"vtt"` -> the file text.
pub fn write_json(cues_json: &str, format: &str) -> Result<String, String> {
    let cues: Vec<Cue> = serde_json::from_str(cues_json).map_err(|e| e.to_string())?;
    let format: SubtitleFormat =
        serde_json::from_value(serde_json::Value::from(format)).map_err(|e| e.to_string())?;
    Ok(write(&cues, format))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(v: i64) -> Time {
        Time::from_ticks(v * TICKS_PER_MS)
    }

    const SRT: &str = "\u{feff}1\r\n00:00:01,000 --> 00:00:02,500\r\nHello <i>world</i>\r\nsecond line\r\n\r\n2\r\n00:00:03,250 --> 01:02:03,004\r\nשלום עולם\r\n\r\n3\r\n00:00:04,000 --> 00:00:05,000\r\nمرحبا بالعالم\r\n";

    #[test]
    fn srt_reads_times_exactly_in_ticks_and_keeps_hebrew_and_arabic() {
        let cues = parse(SRT, SubtitleFormat::Srt).unwrap();
        assert_eq!(cues.len(), 3);
        assert_eq!((cues[0].start, cues[0].end), (ms(1000), ms(2500)));
        assert_eq!(cues[0].text, "Hello world\nsecond line");
        assert_eq!(cues[1].end, ms(((60 + 2) * 60 + 3) * 1000 + 4));
        assert_eq!(cues[1].text, "שלום עולם");
        assert_eq!(cues[2].text, "مرحبا بالعالم");
    }

    #[test]
    fn srt_and_vtt_round_trip_parse_write_parse() {
        let cues = parse(SRT, SubtitleFormat::Srt).unwrap();
        for f in [SubtitleFormat::Srt, SubtitleFormat::Vtt] {
            let text = write(&cues, f);
            assert_eq!(parse(&text, f).unwrap(), cues, "{f:?}");
            // Written twice = the same bytes.
            assert_eq!(write(&parse(&text, f).unwrap(), f), text);
        }
        let srt = write(&cues, SubtitleFormat::Srt);
        assert!(
            srt.starts_with("1\n00:00:01,000 --> 00:00:02,500\nHello world\nsecond line\n\n2\n")
        );
        let vtt = write(&cues, SubtitleFormat::Vtt);
        assert!(vtt.starts_with("WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n"));
    }

    #[test]
    fn vtt_skips_header_notes_styles_ids_settings_and_decodes_entities() {
        let src = "WEBVTT - a film\nKind: captions\n\nNOTE written by hand\nover two lines\n\nSTYLE\n::cue { color: red }\n\nintro\n00:01.000 --> 00:02.000 align:start line:90%\n<v Dana>Fish &amp; chips &lt;3</v>\n\n00:00:02.500 --> 00:00:03.000\nכן\n";
        let cues = parse(src, SubtitleFormat::Vtt).unwrap();
        assert_eq!(cues.len(), 2);
        assert_eq!((cues[0].start, cues[0].end), (ms(1000), ms(2000)));
        assert_eq!(cues[0].text, "Fish & chips <3");
        let back = write(&cues, SubtitleFormat::Vtt);
        assert!(back.contains("Fish &amp; chips &lt;3"));
        assert_eq!(parse(&back, SubtitleFormat::Vtt).unwrap(), cues);
        // A .srt name holding WebVTT is read as WebVTT.
        assert_eq!(parse(src, SubtitleFormat::Srt).unwrap(), cues);
    }

    #[test]
    fn srt_without_numbers_and_with_dot_milliseconds_is_read() {
        let cues = parse(
            "00:00:01.000 --> 00:00:02.000\nA\n\n00:00:03,000 --> 00:00:04,000 X1:0\nB\n",
            SubtitleFormat::Srt,
        )
        .unwrap();
        assert_eq!(
            cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(),
            ["A", "B"]
        );
    }

    #[test]
    fn malformed_input_names_the_line() {
        let e = parse(
            "1\n00:00:01,000 --> 00:00:02,000\nok\n\n2\n00:00:03 --> 00:00:04,000\nbad\n",
            SubtitleFormat::Srt,
        )
        .unwrap_err();
        assert_eq!(e.line, 6);
        assert!(e.message.contains("00:00:03 --> 00:00:04,000"), "{e}");
        assert!(e.to_string().starts_with("line 6: expected a time range"));
        let e = parse(
            "1\n00:00:05,000 --> 00:00:04,000\nback\n",
            SubtitleFormat::Srt,
        )
        .unwrap_err();
        assert_eq!(
            (e.line, e.message.as_str()),
            (2, "the cue ends before it starts")
        );
        let e = parse(
            "1\n00:00:01,000 --> 00:00:02,000\nok\n\njust words\n",
            SubtitleFormat::Srt,
        )
        .unwrap_err();
        assert_eq!(e.line, 5);
        let e = parse(
            "x\n00:00:01,000 --> 00:00:02,000\nok\n",
            SubtitleFormat::Srt,
        )
        .unwrap_err();
        assert_eq!(e.line, 1);
        let e = parse("00:00:01.000 --> 00:00:02.000\nok\n", SubtitleFormat::Vtt).unwrap_err();
        assert_eq!(
            (e.line, e.message.as_str()),
            (1, "a WebVTT file must start with WEBVTT")
        );
        let e = parse("00:00:01,000 --> 00:61:02,000\nx\n", SubtitleFormat::Srt).unwrap_err();
        assert_eq!(e.line, 1);
        assert_eq!(parse("\n\n", SubtitleFormat::Srt).unwrap_err().line, 0);
        assert!(parse_json("1\nnope\n", "a.srt")
            .unwrap_err()
            .contains("\"line\":2"));
    }

    #[test]
    fn writing_rounds_ticks_to_the_nearest_millisecond_and_drops_blank_lines() {
        // A 30 fps frame is 33.333.. ms: written 00:00:00,033 and 00:00:00,067.
        let frame = TICKS_PER_SECOND / 30;
        let cues = vec![
            Cue {
                start: Time::from_ticks(frame),
                end: Time::from_ticks(2 * frame),
                text: "a\n\nb".into(),
            },
            Cue {
                start: Time::from_ticks(10),
                end: Time::from_ticks(20),
                text: "too short".into(),
            },
        ];
        let s = write(&cues, SubtitleFormat::Srt);
        assert_eq!(s, "1\n00:00:00,033 --> 00:00:00,067\na\nb\n\n");
        assert_eq!(
            write_json(&serde_json::to_string(&cues).unwrap(), "srt").unwrap(),
            s
        );
        assert!(write_json("[]", "ass").is_err());
        assert_eq!(
            SubtitleFormat::from_name("Film.SRT"),
            Some(SubtitleFormat::Srt)
        );
        assert_eq!(
            SubtitleFormat::from_name("x.vtt"),
            Some(SubtitleFormat::Vtt)
        );
        assert_eq!(SubtitleFormat::from_name("x.mp4"), None);
    }
}
