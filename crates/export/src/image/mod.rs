//! Image output formats (M2-032, EX-05): animated GIF, APNG, animated WebP, a still PNG and an image sequence in a ZIP, all behind one
//! [`Encoder`] trait so the hosts (the web export worker through `crates/wasm`, later the desktop shell) drive them the same way.
//!
//! Every encoder streams: `push` returns the bytes of one frame as soon as it is encoded and `finish` the tail, so a long export never holds the
//! file in memory. Formats whose header carries a total that is only known at the end (the WebP RIFF size) return [`Patch`]es to write over the
//! start of the file. Frame times are exact fractions of the frame rate (ADR 0010: no float time); per-frame delays in coarse units (GIF
//! centiseconds, WebP milliseconds) carry their rounding forward so the total length is exact.
//!
//! Licences (ADR 0004, "Image export encoders"): all code here is ours (MIT/Apache-2.0 workspace licence); DEFLATE comes from `miniz_oxide`
//! (MIT/Zlib/Apache-2.0). The GIF LZW patents expired in 2003/2004; WebP and PNG are royalty-free.

pub mod apng;
pub mod crc;
pub mod gif;
pub mod quantize;
pub mod webp;
pub mod zip;

use std::fmt;

/// What `Encoder::push` takes for each frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameInput {
    /// `width * height * 4` bytes of 8-bit RGBA (alpha is ignored: exported frames are opaque).
    Rgba,
    /// A complete encoded still (a WebP file for [`webp::WebpAnimEncoder`], any file for [`zip::ZipSequence`]).
    Encoded,
}

/// Bytes to write at `offset` once the file is complete (a size or a flag in the header).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Patch {
    pub offset: u64,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EncodeError {
    /// The settings cannot be encoded in this format (size, frame count, frame rate).
    Invalid(String),
    /// A pushed frame is not what the encoder expects (wrong length, not a WebP, too many frames).
    BadFrame(String),
}

impl fmt::Display for EncodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            EncodeError::Invalid(m) => write!(f, "invalid settings: {m}"),
            EncodeError::BadFrame(m) => write!(f, "bad frame: {m}"),
        }
    }
}

impl std::error::Error for EncodeError {}

/// One output file built frame by frame. The host writes `push`'s bytes in order, then `finish`'s, then applies the patches.
pub trait Encoder {
    fn input(&self) -> FrameInput;
    /// Encodes the next frame and appends its bytes (and, on the first call, the file header) to `out`.
    fn push(&mut self, frame: &[u8], out: &mut Vec<u8>) -> Result<(), EncodeError>;
    /// Appends the end of the file to `out` and returns the header patches, if any.
    fn finish(&mut self, out: &mut Vec<u8>) -> Result<Vec<Patch>, EncodeError>;
}

/// An exact frame rate `num / den` frames per second.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FrameRate {
    pub num: u32,
    pub den: u32,
}

impl FrameRate {
    pub fn new(num: u32, den: u32) -> Result<Self, EncodeError> {
        if num == 0 || den == 0 {
            return Err(EncodeError::Invalid("frame rate must be positive".into()));
        }
        Ok(Self { num, den })
    }

    /// Start of frame `i` in `units` per second, rounded to nearest (exact integer maths).
    pub fn start(self, i: u64, units: u64) -> u64 {
        let n = u128::from(i) * u128::from(self.den) * u128::from(units) * 2 + u128::from(self.num);
        (n / (u128::from(self.num) * 2)) as u64
    }

    /// How long frame `i` is shown, in `units` per second: the difference of consecutive starts, so the delays add up to the exact length.
    pub fn delay(self, i: u64, units: u64) -> u64 {
        self.start(i + 1, units) - self.start(i, units)
    }
}

pub(crate) fn check_size(width: u32, height: u32, max: u32) -> Result<(), EncodeError> {
    if width == 0 || height == 0 || width > max || height > max {
        return Err(EncodeError::Invalid(format!(
            "size {width}x{height} must be 1..={max} pixels per side"
        )));
    }
    Ok(())
}

pub(crate) fn check_rgba(frame: &[u8], width: u32, height: u32) -> Result<(), EncodeError> {
    let want = width as usize * height as usize * 4;
    if frame.len() != want {
        return Err(EncodeError::BadFrame(format!(
            "expected {want} RGBA bytes, got {}",
            frame.len()
        )));
    }
    Ok(())
}

/// Builds the encoder the export settings name: `gif`, `apng`, `png` (one still), `webp` (animated, frames encoded by the host) or `zip` (an
/// image sequence of host-encoded files named `<stem>_00001.<ext>`).
pub struct ImageSpec<'a> {
    pub kind: &'a str,
    pub width: u32,
    pub height: u32,
    pub rate: FrameRate,
    pub frames: u32,
    /// 0 = loop forever.
    pub loops: u16,
    pub dither: bool,
    /// File name pattern of sequence entries.
    pub stem: &'a str,
    pub ext: &'a str,
}

pub fn encoder_for(spec: &ImageSpec<'_>) -> Result<Box<dyn Encoder>, EncodeError> {
    Ok(match spec.kind {
        "gif" => Box::new(gif::GifEncoder::new(
            spec.width,
            spec.height,
            spec.rate,
            spec.loops,
            spec.dither,
        )?),
        "apng" => Box::new(apng::PngEncoder::animated(
            spec.width,
            spec.height,
            spec.rate,
            spec.frames,
            spec.loops,
        )?),
        "png" => Box::new(apng::PngEncoder::still(spec.width, spec.height)?),
        "webp" => Box::new(webp::WebpAnimEncoder::new(
            spec.width,
            spec.height,
            spec.rate,
            spec.loops,
        )?),
        "zip" => Box::new(zip::ZipSequence::new(spec.stem, spec.ext, spec.frames)?),
        other => {
            return Err(EncodeError::Invalid(format!(
                "unknown image format {other:?}"
            )))
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delays_tile_exactly() {
        let r = FrameRate::new(30000, 1001).unwrap();
        let total: u64 = (0..300).map(|i| r.delay(i, 100)).sum();
        assert_eq!(total, r.start(300, 100));
        assert_eq!(total, 1001); // 300 frames at 29.97 fps = 10.01 s
        let r = FrameRate::new(15, 1).unwrap();
        assert_eq!(
            (0..30)
                .map(|i| r.delay(i, 100))
                .collect::<Vec<_>>()
                .iter()
                .sum::<u64>(),
            200
        );
        assert!((0..30).all(|i| (6..=7).contains(&r.delay(i, 100))));
    }

    #[test]
    fn factory_rejects_unknown_and_bad_sizes() {
        let rate = FrameRate::new(10, 1).unwrap();
        let spec = |kind| ImageSpec {
            kind,
            width: 4,
            height: 4,
            rate,
            frames: 1,
            loops: 0,
            dither: true,
            stem: "f",
            ext: "png",
        };
        assert!(encoder_for(&spec("bmp")).is_err());
        assert!(encoder_for(&ImageSpec {
            width: 0,
            ..spec("gif")
        })
        .is_err());
        for k in ["gif", "apng", "png", "webp", "zip"] {
            assert!(encoder_for(&spec(k)).is_ok(), "{k}");
        }
    }
}
