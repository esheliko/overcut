//! Image sequence as a ZIP of numbered files (`<stem>_00001.png`, ...). Entries are **stored** (PNG, JPEG and WebP are compressed already):
//! each entry is written as soon as its file arrives, the central directory at the end. No ZIP64: at most 65 535 files and 4 GB.

use super::crc::crc32;
use super::{EncodeError, Encoder, FrameInput, Patch};

pub struct ZipSequence {
    stem: String,
    ext: String,
    digits: usize,
    offset: u64,
    entries: Vec<(String, u32, u32, u32)>,
}

impl ZipSequence {
    /// `frames` only sets the width of the numbers (at least 5 digits).
    pub fn new(stem: &str, ext: &str, frames: u32) -> Result<Self, EncodeError> {
        let clean = |s: &str| {
            s.chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ' '))
                .collect::<String>()
        };
        let (stem, ext) = (clean(stem), clean(ext));
        if ext.is_empty() || frames > 65_535 {
            return Err(EncodeError::Invalid(
                "an image sequence holds 1 to 65535 files with an extension".into(),
            ));
        }
        Ok(Self {
            stem: if stem.is_empty() {
                "frame".into()
            } else {
                stem
            },
            ext,
            digits: frames.to_string().len().max(5),
            offset: 0,
            entries: Vec::new(),
        })
    }
}

/// 1980-01-01 00:00 in DOS time: entries carry no clock time, so the same export gives the same bytes.
const DOS_TIME: u16 = 0;
const DOS_DATE: u16 = 0x21;

impl Encoder for ZipSequence {
    fn input(&self) -> FrameInput {
        FrameInput::Encoded
    }

    fn push(&mut self, file: &[u8], out: &mut Vec<u8>) -> Result<(), EncodeError> {
        if self.entries.len() == 65_535 {
            return Err(EncodeError::BadFrame("more than 65535 files".into()));
        }
        let name = format!(
            "{}_{:0width$}.{}",
            self.stem,
            self.entries.len() + 1,
            self.ext,
            width = self.digits
        );
        let size = u32::try_from(file.len())
            .map_err(|_| EncodeError::BadFrame("file larger than 4 GB".into()))?;
        let at = u32::try_from(self.offset)
            .map_err(|_| EncodeError::Invalid("image sequence larger than 4 GB".into()))?;
        let crc = crc32(file);
        let start = out.len();
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        for v in [20u16, 0, 0, DOS_TIME, DOS_DATE] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for v in [crc, size, size] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out.extend_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(file);
        self.offset += (out.len() - start) as u64;
        self.entries.push((name, crc, size, at));
        Ok(())
    }

    fn finish(&mut self, out: &mut Vec<u8>) -> Result<Vec<Patch>, EncodeError> {
        if self.entries.is_empty() {
            return Err(EncodeError::BadFrame(
                "an image sequence needs at least one file".into(),
            ));
        }
        let cd_start = u32::try_from(self.offset)
            .map_err(|_| EncodeError::Invalid("image sequence larger than 4 GB".into()))?;
        let start = out.len();
        for (name, crc, size, at) in &self.entries {
            out.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            for v in [20u16, 20, 0, 0, DOS_TIME, DOS_DATE] {
                out.extend_from_slice(&v.to_le_bytes());
            }
            for v in [*crc, *size, *size] {
                out.extend_from_slice(&v.to_le_bytes());
            }
            for v in [name.len() as u16, 0, 0, 0, 0] {
                out.extend_from_slice(&v.to_le_bytes());
            }
            out.extend_from_slice(&0u32.to_le_bytes()); // external attributes
            out.extend_from_slice(&at.to_le_bytes());
            out.extend_from_slice(name.as_bytes());
        }
        let cd_len = (out.len() - start) as u32;
        let n = self.entries.len() as u16;
        out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        for v in [0u16, 0, n, n] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out.extend_from_slice(&cd_len.to_le_bytes());
        out.extend_from_slice(&cd_start.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn zip_lists_numbered_files_with_their_bytes() {
        let mut z = ZipSequence::new("My clip/../", "png", 12).unwrap();
        let mut out = Vec::new();
        let files: Vec<Vec<u8>> = (0..12u8).map(|i| vec![i; 100 + usize::from(i)]).collect();
        for f in &files {
            z.push(f, &mut out).unwrap();
        }
        z.finish(&mut out).unwrap();
        let mut a = zip::ZipArchive::new(std::io::Cursor::new(out)).unwrap();
        assert_eq!(a.len(), 12);
        for (i, f) in files.iter().enumerate() {
            let mut e = a.by_index(i).unwrap();
            assert_eq!(e.name(), format!("My clip_{:05}.png", i + 1));
            let mut got = Vec::new();
            e.read_to_end(&mut got).unwrap();
            assert_eq!(&got, f);
        }
    }

    #[test]
    fn empty_and_oversized_are_refused() {
        assert!(ZipSequence::new("a", "", 1).is_err());
        assert!(ZipSequence::new("a", "png", 70_000).is_err());
        assert!(ZipSequence::new("a", "png", 1)
            .unwrap()
            .finish(&mut Vec::new())
            .is_err());
    }
}
