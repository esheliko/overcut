//! Animated WebP **container** (RIFF `VP8X` + `ANIM` + one `ANMF` per frame). The frames themselves come from the host already encoded as
//! single WebP stills (the browser's own WebP encoder, `OffscreenCanvas.convertToBlob({ type: "image/webp" })`); this writer lifts their
//! `VP8 ` / `VP8L` (and `ALPH`) chunks into animation frames. Durations are milliseconds carried forward. The RIFF size and the alpha flag are
//! only known at the end: `finish` returns them as patches.

use super::{check_size, EncodeError, Encoder, FrameInput, FrameRate, Patch};

pub struct WebpAnimEncoder {
    width: u32,
    height: u32,
    rate: FrameRate,
    loops: u16,
    frame: u64,
    bytes: u64,
    alpha: bool,
}

/// WebP canvases are at most 2^24 pixels per side; the VP8 bitstream itself stops at 16383.
const MAX_SIDE: u32 = 16383;
const HEADER: usize = 44;

fn u24(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes()[..3]);
}

/// The image chunks of a single WebP file (`ALPH` + `VP8 `, or `VP8L`, padding included) and its size.
pub fn still_chunks(file: &[u8]) -> Result<(Vec<u8>, bool, u32, u32), EncodeError> {
    let bad = |m: &str| EncodeError::BadFrame(format!("not a WebP still: {m}"));
    if file.len() < 20 || &file[0..4] != b"RIFF" || &file[8..12] != b"WEBP" {
        return Err(bad("no RIFF/WEBP header"));
    }
    let mut at = 12;
    let mut chunks = Vec::new();
    let (mut alpha, mut size) = (false, None);
    while at + 8 <= file.len() {
        let kind = &file[at..at + 4];
        let len =
            u32::from_le_bytes([file[at + 4], file[at + 5], file[at + 6], file[at + 7]]) as usize;
        let end = at + 8 + len + (len & 1);
        if at + 8 + len > file.len() {
            return Err(bad("truncated chunk"));
        }
        let data = &file[at + 8..at + 8 + len];
        match kind {
            b"VP8 " if len >= 10 => {
                size = Some((
                    u32::from(u16::from_le_bytes([data[6], data[7]]) & 0x3FFF),
                    u32::from(u16::from_le_bytes([data[8], data[9]]) & 0x3FFF),
                ))
            }
            b"VP8L" if len >= 5 => {
                let b = u32::from_le_bytes([data[1], data[2], data[3], data[4]]);
                alpha |= b & (1 << 28) != 0;
                size = Some(((b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1));
            }
            b"ALPH" => alpha = true,
            _ => {}
        }
        if matches!(kind, b"VP8 " | b"VP8L" | b"ALPH") {
            chunks.extend_from_slice(&file[at..end.min(file.len())]);
            if len & 1 == 1 && end > file.len() {
                chunks.push(0);
            }
        }
        at = end;
    }
    let (w, h) = size.ok_or_else(|| bad("no VP8/VP8L image"))?;
    Ok((chunks, alpha, w, h))
}

impl WebpAnimEncoder {
    pub fn new(width: u32, height: u32, rate: FrameRate, loops: u16) -> Result<Self, EncodeError> {
        check_size(width, height, MAX_SIDE)?;
        Ok(Self {
            width,
            height,
            rate,
            loops,
            frame: 0,
            bytes: 0,
            alpha: false,
        })
    }
}

impl Encoder for WebpAnimEncoder {
    fn input(&self) -> FrameInput {
        FrameInput::Encoded
    }

    fn push(&mut self, frame: &[u8], out: &mut Vec<u8>) -> Result<(), EncodeError> {
        let (chunks, alpha, w, h) = still_chunks(frame)?;
        if (w, h) != (self.width, self.height) {
            return Err(EncodeError::BadFrame(format!(
                "frame is {w}x{h}, the animation {}x{}",
                self.width, self.height
            )));
        }
        let start = out.len();
        if self.frame == 0 {
            out.extend_from_slice(b"RIFF\0\0\0\0WEBPVP8X");
            out.extend_from_slice(&10u32.to_le_bytes());
            out.extend_from_slice(&[0x02, 0, 0, 0]); // animation (alpha patched at the end)
            u24(out, self.width - 1);
            u24(out, self.height - 1);
            out.extend_from_slice(b"ANIM");
            out.extend_from_slice(&6u32.to_le_bytes());
            out.extend_from_slice(&[0, 0, 0, 255]); // background: opaque black (BGRA)
            out.extend_from_slice(&self.loops.to_le_bytes());
            debug_assert_eq!(out.len() - start, HEADER);
        }
        let ms = self.rate.delay(self.frame, 1000).min(0xFF_FFFF) as u32;
        out.extend_from_slice(b"ANMF");
        out.extend_from_slice(&(16 + chunks.len() as u32).to_le_bytes());
        u24(out, 0);
        u24(out, 0);
        u24(out, self.width - 1);
        u24(out, self.height - 1);
        u24(out, ms);
        out.push(0b10); // do not blend, do not dispose
        out.extend_from_slice(&chunks);
        self.alpha |= alpha;
        self.bytes += (out.len() - start) as u64;
        self.frame += 1;
        Ok(())
    }

    fn finish(&mut self, _out: &mut Vec<u8>) -> Result<Vec<Patch>, EncodeError> {
        if self.frame == 0 {
            return Err(EncodeError::BadFrame(
                "an animated WebP needs at least one frame".into(),
            ));
        }
        let riff = self.bytes - 8;
        if riff > u64::from(u32::MAX) - 1 {
            return Err(EncodeError::Invalid(
                "animated WebP larger than 4 GB".into(),
            ));
        }
        let flags = 0x02 | if self.alpha { 0x10 } else { 0 };
        Ok(vec![
            Patch {
                offset: 4,
                bytes: (riff as u32).to_le_bytes().to_vec(),
            },
            Patch {
                offset: 20,
                bytes: vec![flags],
            },
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A lossless still from `image-webp` (stands in for the browser's encoder).
    fn still(w: u32, h: u32, t: u8) -> Vec<u8> {
        let px: Vec<u8> = (0..w * h)
            .flat_map(|i| [((i % w) * 9) as u8, t * 20, ((i / w) * 7) as u8])
            .collect();
        let mut out = Vec::new();
        image_webp::WebPEncoder::new(&mut out)
            .encode(&px, w, h, image_webp::ColorType::Rgb8)
            .unwrap();
        out
    }

    #[test]
    fn animation_decodes_with_frames_durations_and_loop() {
        let mut e = WebpAnimEncoder::new(16, 8, FrameRate::new(30000, 1001).unwrap(), 0).unwrap();
        let mut out = Vec::new();
        for t in 0..10 {
            e.push(&still(16, 8, t), &mut out).unwrap();
        }
        for p in e.finish(&mut out).unwrap() {
            out[p.offset as usize..p.offset as usize + p.bytes.len()].copy_from_slice(&p.bytes);
        }
        let mut d = image_webp::WebPDecoder::new(std::io::Cursor::new(&out)).unwrap();
        assert!(d.is_animated());
        assert_eq!(d.dimensions(), (16, 8));
        assert_eq!(d.num_frames(), 10);
        assert_eq!(d.loop_count(), image_webp::LoopCount::Forever);
        let mut buf = vec![0; d.output_buffer_size().unwrap()];
        let mut total = 0;
        for t in 0..10u8 {
            total += d.read_frame(&mut buf).unwrap();
            assert_eq!(buf[1], t * 20, "frame {t}");
        }
        assert_eq!(total, 334); // 10 frames at 29.97 fps = 333.67 ms
    }

    #[test]
    fn rejects_wrong_size_and_non_webp() {
        let mut e = WebpAnimEncoder::new(16, 8, FrameRate::new(10, 1).unwrap(), 2).unwrap();
        assert!(e.push(&still(8, 8, 0), &mut Vec::new()).is_err());
        assert!(e.push(b"RIFF0000WAVEfmt ", &mut Vec::new()).is_err());
        assert!(e.finish(&mut Vec::new()).is_err());
    }
}
