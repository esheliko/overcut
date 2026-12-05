//! The Whisper tokenizer, decode side only: byte-level BPE ids -> bytes -> UTF-8 (any script, Hebrew and Arabic included), and the
//! special-token ids read from the model's `generation_config.json`.

use super::SttError;
use serde::Deserialize;
use std::collections::HashMap;

/// Special tokens and decoding rules of one Whisper model (`generation_config.json`).
#[derive(Clone, Debug)]
pub struct WhisperConfig {
    pub sot: u32,
    pub eot: u32,
    pub transcribe: u32,
    pub translate: u32,
    pub no_timestamps: u32,
    /// First timestamp token (`<|0.00|>`); timestamps step 20 ms.
    pub timestamp_begin: u32,
    pub no_speech: u32,
    pub sot_prev: u32,
    pub sot_lm: u32,
    /// Language code (`en`, `he`, ...) -> token, in the model's order.
    pub languages: Vec<(String, u32)>,
    pub suppress: Vec<u32>,
    pub begin_suppress: Vec<u32>,
    /// `(decoder layer, head)` pairs whose cross-attention follows the speech (word timings).
    pub alignment_heads: Vec<(usize, usize)>,
    pub max_initial_timestamp_index: u32,
}

#[derive(Deserialize)]
struct RawGeneration {
    decoder_start_token_id: u32,
    eos_token_id: u32,
    no_timestamps_token_id: u32,
    #[serde(default)]
    lang_to_id: HashMap<String, u32>,
    #[serde(default)]
    task_to_id: HashMap<String, u32>,
    #[serde(default)]
    suppress_tokens: Vec<u32>,
    #[serde(default)]
    begin_suppress_tokens: Vec<u32>,
    #[serde(default)]
    alignment_heads: Vec<(usize, usize)>,
    #[serde(default)]
    max_initial_timestamp_index: Option<u32>,
}

impl WhisperConfig {
    pub fn from_generation_json(json: &str) -> Result<WhisperConfig, SttError> {
        let g: RawGeneration = serde_json::from_str(json)
            .map_err(|e| SttError::Model(format!("generation_config.json: {e}")))?;
        let nt = g.no_timestamps_token_id;
        let mut languages: Vec<(String, u32)> = g
            .lang_to_id
            .into_iter()
            .map(|(k, v)| {
                (
                    k.trim_start_matches("<|")
                        .trim_end_matches("|>")
                        .to_string(),
                    v,
                )
            })
            .collect();
        languages.sort_by_key(|l| l.1);
        let task = |name: &str, fallback: u32| g.task_to_id.get(name).copied().unwrap_or(fallback);
        Ok(WhisperConfig {
            sot: g.decoder_start_token_id,
            eot: g.eos_token_id,
            transcribe: task("transcribe", nt - 4),
            translate: task("translate", nt - 5),
            no_timestamps: nt,
            timestamp_begin: nt + 1,
            no_speech: nt - 1,
            sot_prev: nt - 2,
            sot_lm: nt - 3,
            languages,
            suppress: g.suppress_tokens,
            begin_suppress: g.begin_suppress_tokens,
            alignment_heads: g.alignment_heads,
            max_initial_timestamp_index: g.max_initial_timestamp_index.unwrap_or(50),
        })
    }

    pub fn language_token(&self, code: &str) -> Option<u32> {
        self.languages.iter().find(|l| l.0 == code).map(|l| l.1)
    }

    pub fn language_of(&self, token: u32) -> Option<&str> {
        self.languages
            .iter()
            .find(|l| l.1 == token)
            .map(|l| l.0.as_str())
    }
}

/// Token id -> the bytes it stands for (`vocab.json`, GPT-2 byte-to-unicode mapping undone). Ids past the table are special and decode
/// to nothing.
#[derive(Clone, Debug, Default)]
pub struct Vocab {
    bytes: Vec<Vec<u8>>,
}

/// GPT-2's printable stand-in for every byte, inverted: char -> byte.
fn unicode_to_byte() -> HashMap<char, u8> {
    let mut bs: Vec<u32> = (0x21..=0x7e)
        .chain(0xa1..=0xac)
        .chain(0xae..=0xff)
        .collect();
    let mut cs = bs.clone();
    let mut n = 0;
    for b in 0..256u32 {
        if !bs.contains(&b) {
            bs.push(b);
            cs.push(256 + n);
            n += 1;
        }
    }
    bs.into_iter()
        .zip(cs)
        .map(|(b, c)| (char::from_u32(c).expect("valid char"), b as u8))
        .collect()
}

impl Vocab {
    /// From `vocab.json` (token string -> id). Special tokens (`<|...|>`) are left out.
    pub fn from_json(json: &str) -> Result<Vocab, SttError> {
        let map: HashMap<String, u32> =
            serde_json::from_str(json).map_err(|e| SttError::Model(format!("vocab.json: {e}")))?;
        let back = unicode_to_byte();
        let mut bytes = vec![Vec::new(); map.values().map(|v| *v as usize + 1).max().unwrap_or(0)];
        for (tok, id) in map {
            if tok.starts_with("<|") && tok.ends_with("|>") {
                continue;
            }
            bytes[id as usize] = tok.chars().filter_map(|c| back.get(&c).copied()).collect();
        }
        Ok(Vocab { bytes })
    }

    /// A vocabulary from plain strings (tests): id = position.
    pub fn from_words(words: &[&str]) -> Vocab {
        Vocab {
            bytes: words.iter().map(|w| w.as_bytes().to_vec()).collect(),
        }
    }

    pub fn bytes_of(&self, tokens: &[u32]) -> Vec<u8> {
        tokens
            .iter()
            .flat_map(|t| {
                self.bytes
                    .get(*t as usize)
                    .map(|b| b.as_slice())
                    .unwrap_or(&[])
            })
            .copied()
            .collect()
    }

    pub fn decode(&self, tokens: &[u32]) -> String {
        String::from_utf8_lossy(&self.bytes_of(tokens)).into_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bytes_come_back_from_gpt2_stand_ins() {
        // "Ġ" is the space, "×©" + "×ľ" are the UTF-8 bytes of Hebrew "של".
        let v =
            Vocab::from_json(r#"{"Hello":0,"Ġworld":1,"Ġ×©":2,"×ľ":3,"<|endoftext|>":4,"×":5}"#)
                .unwrap();
        assert_eq!(v.decode(&[0, 1]), "Hello world");
        assert_eq!(v.decode(&[2, 3]), " של");
        assert_eq!(v.decode(&[4, 99]), "");
        assert_eq!(v.decode(&[5]), "\u{fffd}"); // half a character
    }

    #[test]
    fn generation_config_gives_the_special_tokens() {
        let c = WhisperConfig::from_generation_json(
            r#"{"decoder_start_token_id":50258,"eos_token_id":50257,"no_timestamps_token_id":50363,
               "lang_to_id":{"<|en|>":50259,"<|he|>":50279},"task_to_id":{"transcribe":50359,"translate":50358},
               "alignment_heads":[[2,2],[3,0]],"suppress_tokens":[1,2],"begin_suppress_tokens":[220,50257]}"#,
        )
        .unwrap();
        assert_eq!(
            (c.sot, c.eot, c.timestamp_begin, c.no_speech, c.sot_prev),
            (50258, 50257, 50364, 50362, 50361)
        );
        assert_eq!(c.language_token("he"), Some(50279));
        assert_eq!(c.language_of(50259), Some("en"));
        assert_eq!(c.alignment_heads, vec![(2, 2), (3, 0)]);
    }
}
